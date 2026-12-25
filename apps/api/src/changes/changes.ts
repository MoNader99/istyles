import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpException, HttpStatus, Injectable, NotFoundException,
         OnModuleInit, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentUser, type AuthUser } from '../auth/decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AssetsService } from '../assets/assets.service.js';
import { JobsService, PermanentJobError } from '../jobs/jobs.service.js';
import { ConsentService } from '../consent/consent.service.js';
import { sanitizeImage } from '../assets/image-sanitizer.js';
import { dressRules, rulesJson } from '../profile/dress-rules.js';
import { currentMeasurements } from '../profile/measurements.js';
import { env } from '../config/env.js';
import type { Prisma } from '../../generated/prisma/client.js';

/** Changes per picture, by plan code (founder = private testing, counted as pro). Unknown plans get the free amount. */
export const CHANGE_LIMITS: Record<string, number> = { free: 2, plus: 5, pro: 10, founder: 10 };
/** From this many changes on one picture, the user is told a new photo works better (they may still continue). */
export const TIP_AFTER = 3;
export const NEW_PHOTO_TIP = "It's easier and better to take a new photo with a better starting picture than to keep changing this one.";

const ChangeReq = z.object({ instruction: z.string().trim().min(3).max(200) }).strict();
type Kind = 'item' | 'photo' | 'result';
type Target = { kind: 'item'; itemId: string; key: string } | { kind: 'photo'; assetId: string; rootId: string; key: string }
  | { kind: 'result'; resultId: string; requestId: string; key: string };
interface EditPayload { target: string; kind: Kind; itemId?: string; assetId?: string; rootId?: string; resultId?: string; requestId?: string;
                        instruction: string; external: boolean }

/**
 * Picture changes: a generated picture (a closet piece's product photo, an AI studio photo) is made with one request
 * and never regenerated on its own. The user may ask for a change in their own words; each change is one request
 * (local AI service POST /render/edit) and replaces the picture. Changes per picture are limited by plan; failed
 * changes do not count (their credit is refunded by the job queue).
 * A try-on result is the exception: its change is ADDED to the same try-on (editOfId + instruction), the original stays,
 * so the outfit's history shows both. Changes are counted per try-on.
 */
@Injectable()
export class ChangesService implements OnModuleInit {
  constructor(private readonly db: PrismaService, private readonly assets: AssetsService, private readonly jobs: JobsService,
              private readonly consent: ConsentService) {}

  onModuleInit() {
    this.jobs.register('IMAGE_EDIT', (job, signal) => this.run(job.userId, job.payload as unknown as EditPayload, signal));
  }

  async limit(userId: string, tx: Prisma.TransactionClient = this.db) {
    const now = new Date();
    const e = await tx.userEntitlement.findFirst({
      where: { userId, startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
      orderBy: { startsAt: 'desc' }, select: { plan: { select: { code: true } } },
    });
    return CHANGE_LIMITS[e?.plan.code ?? 'free'] ?? CHANGE_LIMITS.free;
  }

  /** Changes made or under way for one picture (failed ones do not count). */
  private used(userId: string, key: string, tx: Prisma.TransactionClient = this.db) {
    return tx.aiJob.count({ where: { userId, type: 'IMAGE_EDIT', status: { in: ['QUEUED', 'RUNNING', 'SUCCEEDED'] },
                                     payload: { path: ['target'], equals: key } } });
  }

  private summary(used: number, limit: number) {
    return { used, limit, remaining: Math.max(0, limit - used), tip: used >= TIP_AFTER ? NEW_PHOTO_TIP : null };
  }

  async target(userId: string, kind: Kind, id: string): Promise<Target> {
    if (kind === 'result') {
      const r = await this.db.tryOnResult.findFirst({ where: { id, request: { userId } }, select: { id: true, requestId: true, isMock: true } });
      if (!r) throw new NotFoundException('Try-on result not found');
      if (r.isMock) throw new BadRequestException('A preview made without the AI model cannot be changed');
      if (!(await this.consent.has(userId, 'BODY_PHOTO_PROCESSING_LOCAL')))
        throw new ForbiddenException({ message: 'Consent required before processing body photos', consentType: 'BODY_PHOTO_PROCESSING_LOCAL' });
      return { kind, resultId: r.id, requestId: r.requestId, key: `tryon:${r.requestId}` };
    }
    if (kind === 'item') {
      const item = await this.db.wardrobeItem.findFirst({ where: { id, userId }, select: { id: true, processedAssetId: true } });
      if (!item) throw new NotFoundException('Item not found');
      if (!item.processedAssetId) throw new BadRequestException('This piece has no product photo to change yet');
      return { kind, itemId: item.id, key: `item:${item.id}` };
    }
    const a = await this.assets.getOwned(userId, id);
    if (a.kind !== 'BODY_PHOTO_TRYON' || !a.sourceAssetId)
      throw new BadRequestException('Only an AI studio photo can be changed; take a new photo instead');
    if (!(await this.consent.has(userId, 'BODY_PHOTO_PROCESSING_LOCAL')))
      throw new ForbiddenException({ message: 'Consent required before processing body photos', consentType: 'BODY_PHOTO_PROCESSING_LOCAL' });
    return { kind, assetId: a.id, rootId: a.sourceAssetId, key: `photo:${a.sourceAssetId}` };
  }

  async status(userId: string, kind: Kind, id: string) {
    const t = await this.target(userId, kind, id);
    return this.summary(await this.used(userId, t.key), await this.limit(userId));
  }

  async request(userId: string, kind: Kind, id: string, instruction: string) {
    const t = await this.target(userId, kind, id);
    const active = await this.db.aiJob.findFirst({
      where: { userId, type: 'IMAGE_EDIT', status: { in: ['QUEUED', 'RUNNING'] }, payload: { path: ['target'], equals: t.key } },
      select: { id: true },
    });
    const limit = await this.limit(userId);
    if (active) return { jobId: active.id, deduplicated: true, ...this.summary(await this.used(userId, t.key), limit) };
    const before = await this.used(userId, t.key);
    const full = () => new HttpException({ message: `You've used all ${limit} changes for this picture on your plan. Take a new photo for a fresh start.`,
                                           used: before, limit }, HttpStatus.PAYMENT_REQUIRED);
    if (before >= limit) throw full();
    const attempt = await this.db.aiJob.count({ where: { userId, type: 'IMAGE_EDIT', payload: { path: ['target'], equals: t.key } } });
    const external = t.kind !== 'item' && (await this.consent.has(userId, 'BODY_PHOTO_EXTERNAL_AI'));
    const payload: EditPayload = { target: t.key, kind: t.kind, instruction, external,
      ...(t.kind === 'item' ? { itemId: t.itemId } : t.kind === 'photo' ? { assetId: t.assetId, rootId: t.rootId }
        : { resultId: t.resultId, requestId: t.requestId }) };
    const { job, created } = await this.jobs.enqueue({
      userId, type: 'IMAGE_EDIT', payload: payload as unknown as Prisma.InputJsonValue,
      idempotencyKey: `change:${t.key}:${attempt}`, credit: 'AI_REQUEST', timeoutSec: 600, maxAttempts: 1,
      // the count again under the queue's per-user lock: two taps can't both pass the limit
      within: async (tx, j) => { if ((await this.used(userId, t.key, tx)) - 1 >= limit && j) throw full(); },
    });
    return { jobId: job.id, deduplicated: !created, ...this.summary(before + (created ? 1 : 0), limit) };
  }

  private async run(userId: string, p: EditPayload, signal: AbortSignal) {
    const limit = await this.limit(userId);
    let current: Buffer; let reference: Buffer | undefined; let oldAssetId: string;
    if (p.kind === 'item') {
      const item = await this.db.wardrobeItem.findFirst({ where: { id: p.itemId, userId } });
      if (!item?.processedAssetId) throw new PermanentJobError('This piece was removed.');
      oldAssetId = item.processedAssetId;
      current = (await this.assets.readOwned(userId, oldAssetId)).data;
      if (item.originalAssetId) reference = (await this.assets.readOwned(userId, item.originalAssetId).catch(() => undefined))?.data;
    } else if (p.kind === 'result') {
      const res = await this.db.tryOnResult.findFirst({ where: { id: p.resultId, request: { userId } } });
      if (!res) throw new PermanentJobError('This try-on picture was removed.');
      oldAssetId = res.assetId;
      current = (await this.assets.readOwned(userId, res.assetId)).data;
    } else {
      const a = await this.db.asset.findFirst({ where: { id: p.assetId, userId, kind: 'BODY_PHOTO_TRYON', status: 'ACTIVE' } });
      if (!a) throw new PermanentJobError('This photo was removed or already changed.');
      oldAssetId = a.id;
      current = (await this.assets.readOwned(userId, a.id)).data;
    }
    const fd = new FormData();
    fd.append('image', new Blob([new Uint8Array(current)]), 'image');
    if (reference) fd.append('reference', new Blob([new Uint8Array(reference)]), 'reference');
    fd.append('kind', p.kind === 'item' ? 'product' : 'person');
    fd.append('instruction', p.instruction);
    if (p.kind !== 'item') {
      const r = await dressRules(this.db, userId);
      fd.append('rules', rulesJson(r));
      const m = await currentMeasurements(this.db, userId);
      if (m) fd.append('body', JSON.stringify(m));
    }
    fd.append('external_consent', p.external ? 'true' : 'false');
    fd.append('image_format', 'png');
    const t0 = Date.now();
    const r = await fetch(`${env().LOCAL_AI_URL}/render/edit`, { method: 'POST', body: fd, signal: AbortSignal.any([signal, AbortSignal.timeout(540_000)]) });
    if (r.status === 422) {
      const d = ((await r.json().catch(() => ({}))) as { detail?: { message?: string } | string }).detail;
      throw new PermanentJobError(typeof d === 'object' && d?.message ? d.message : 'This change could not be made.');
    }
    if (!r.ok) throw new PermanentJobError('The picture could not be changed right now. Try again later.');
    const j = (await r.json()) as { image_b64?: string; provider?: string; model?: string };
    const clean = j.image_b64 ? await sanitizeImage(Buffer.from(j.image_b64, 'base64'), env().MAX_UPLOAD_BYTES).catch(() => null) : null;
    if (!clean) throw new PermanentJobError('The changed picture was not usable.');
    await this.db.aiUsage.create({ data: { userId, operation: 'image_edit', provider: j.provider ?? 'local', model: (j.model ?? 'local').slice(0, 60),
                                           outputUnits: 1, durationMs: Date.now() - t0 } });
    // storage dedupes identical bytes: a result equal to a picture that already exists is no change at all
    const fresh = (made: { id: string; createdAt: Date }) => {
      if (made.id === oldAssetId || made.createdAt.getTime() < t0) throw new PermanentJobError('The change made no difference to the picture.');
    };
    let assetId: string;
    let resultId: string | null = null;
    if (p.kind === 'result') {
      const src = await this.db.tryOnResult.findFirst({ where: { id: p.resultId, request: { userId } } });
      if (!src) throw new PermanentJobError('This try-on picture was removed.');
      const made = await this.assets.storeSanitized(userId, 'TRYON_RESULT', clean.data, clean.mimeType, clean.width, clean.height);
      fresh(made);
      const row = await this.db.tryOnResult.create({ data: {
        requestId: src.requestId, assetId: made.id, provider: (j.provider ?? 'local').slice(0, 40), model: (j.model ?? null)?.slice(0, 120) ?? null,
        isMock: false, disclaimer: src.disclaimer, editOfId: src.id, instruction: p.instruction } });
      assetId = made.id; resultId = row.id;
    } else if (p.kind === 'item') {
      const made = await this.assets.storeSanitized(userId, 'GARMENT_PROCESSED', clean.data, clean.mimeType, clean.width, clean.height);
      fresh(made);
      const front = (await this.db.wardrobeItem.findFirst({ where: { id: p.itemId, userId }, select: { frontAssetId: true } }))?.frontAssetId;
      // the front view was drawn from the old picture: the mannequin wears the changed cut-out until a new front is made
      const moved = await this.db.wardrobeItem.updateMany({ where: { id: p.itemId, userId, processedAssetId: oldAssetId }, data: { processedAssetId: made.id, frontAssetId: null } });
      if (!moved.count) { await this.assets.deleteOwned(userId, made.id); throw new PermanentJobError('This piece changed while the picture was being made.'); }
      await this.assets.deleteOwned(userId, oldAssetId).catch(() => undefined);
      if (front) await this.assets.deleteOwned(userId, front).catch(() => undefined);
      assetId = made.id;
    } else {
      const still = await this.db.asset.findFirst({ where: { id: oldAssetId, userId, status: 'ACTIVE' } });
      if (!still) throw new PermanentJobError('This photo was removed or already changed.');
      const made = await this.assets.storeSanitized(userId, 'BODY_PHOTO_TRYON', clean.data, clean.mimeType, clean.width, clean.height);
      fresh(made);
      await this.db.asset.update({ where: { id: made.id }, data: { sourceAssetId: p.rootId } });
      await this.assets.deleteOwned(userId, oldAssetId, { keepSource: true });
      assetId = made.id;
    }
    const used = await this.used(userId, p.target);
    return { assetId, replacedAssetId: p.kind === 'result' ? null : oldAssetId, editedAssetId: oldAssetId, itemId: p.itemId ?? null,
             resultId, requestId: p.requestId ?? null, instruction: p.instruction,
             label: 'AI-edited picture', ...this.summary(used, limit) } as unknown as Prisma.InputJsonValue;
  }
}

@ApiTags('changes')
@ApiBearerAuth()
@Controller('changes')
export class ChangesController {
  constructor(private readonly s: ChangesService) {}

  @Get('item/:itemId')
  itemStatus(@CurrentUser() u: AuthUser, @Param('itemId', ParseUUIDPipe) id: string) { return this.s.status(u.id, 'item', id); }

  @Post('item/:itemId')
  changeItem(@CurrentUser() u: AuthUser, @Param('itemId', ParseUUIDPipe) id: string, @Body(new ZodPipe(ChangeReq)) b: z.infer<typeof ChangeReq>) {
    return this.s.request(u.id, 'item', id, b.instruction);
  }

  @Get('tryon/:resultId')
  resultStatus(@CurrentUser() u: AuthUser, @Param('resultId', ParseUUIDPipe) id: string) { return this.s.status(u.id, 'result', id); }

  @Post('tryon/:resultId')
  changeResult(@CurrentUser() u: AuthUser, @Param('resultId', ParseUUIDPipe) id: string, @Body(new ZodPipe(ChangeReq)) b: z.infer<typeof ChangeReq>) {
    return this.s.request(u.id, 'result', id, b.instruction);
  }

  @Get('photo/:assetId')
  photoStatus(@CurrentUser() u: AuthUser, @Param('assetId', ParseUUIDPipe) id: string) { return this.s.status(u.id, 'photo', id); }

  @Post('photo/:assetId')
  changePhoto(@CurrentUser() u: AuthUser, @Param('assetId', ParseUUIDPipe) id: string, @Body(new ZodPipe(ChangeReq)) b: z.infer<typeof ChangeReq>) {
    return this.s.request(u.id, 'photo', id, b.instruction);
  }
}
