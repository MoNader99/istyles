import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AssetsService } from '../assets/assets.service.js';
import { JobsService, PermanentJobError } from '../jobs/jobs.service.js';
import { dressRules } from '../profile/dress-rules.js';
import { ConsentService } from '../consent/consent.service.js';
import { TRYON_PROVIDER, FIT_DISCLAIMER, MOCK_DISCLAIMER, type AiProvider } from '../ai/provider.js';
import { decryptJson } from '../common/crypto.js';
import { sanitizeImage } from '../assets/image-sanitizer.js';
import { env } from '../config/env.js';
import type { Prisma } from '../../generated/prisma/client.js';


/** Which pieces a try-on renders first when an outfit holds more than the renderer takes. */
const WEAR_ORDER = ['dresses', 'modestwear', 'tops', 'bottoms', 'outerwear', 'activewear', 'sleepwear', 'shoes', 'bags', 'accessories'];

@Injectable()
export class TryOnService implements OnModuleInit {
  constructor(
    private readonly db: PrismaService,
    private readonly assets: AssetsService,
    private readonly jobs: JobsService,
    private readonly consent: ConsentService,
    @Inject(TRYON_PROVIDER) private readonly ai: AiProvider,
  ) {}

  onModuleInit() {
    this.jobs.register('TRYON', (job, signal) => this.run(job.userId, (job.payload as { requestId: string }).requestId, signal));
    this.jobs.onFailure.set('TRYON', async (tx, job) => {
      await tx.tryOnRequest.updateMany({ where: { jobId: job.id }, data: { status: 'FAILED' } });
    });
  }

  async request(userId: string, b: { personAssetId: string; garmentItemIds: string[]; outfitId?: string; useMeasurements?: boolean; idempotencyKey: string }) {
    const max = this.ai.meta.maxGarments ?? 1;
    if (!b.garmentItemIds.length || (max === 1 && b.garmentItemIds.length > 1)) throw new BadRequestException(`This try-on takes 1 to ${max} piece(s)`);
    const person = await this.assets.getOwned(userId, b.personAssetId);
    if (person.kind !== 'BODY_PHOTO_TRYON') throw new BadRequestException('personAssetId must be a BODY_PHOTO_TRYON upload');
    const found = await this.db.wardrobeItem.findMany({ where: { userId, id: { in: b.garmentItemIds } }, include: { category: true } });
    if (found.length !== new Set(b.garmentItemIds).size) throw new BadRequestException('One or more garments not found');
    // A whole outfit may hold more than the renderer takes (accessories, bags, perfume…): the pieces that shape the
    // look are rendered, the rest are listed in notShown, never a failed request.
    const supported = this.ai.meta.tryOnCategories;
    const rank = (slug?: string) => { const i = WEAR_ORDER.indexOf(slug ?? ''); return i < 0 ? WEAR_ORDER.length : i; };
    const order = new Map(b.garmentItemIds.map((id, i) => [id, i]));
    const wearable = found.filter((i) => !supported || supported.includes(i.category?.slug ?? ''))
      .sort((x, y) => rank(x.category?.slug) - rank(y.category?.slug) || order.get(x.id)! - order.get(y.id)!);
    if (!wearable.length) throw new BadRequestException({ message: 'Try-on does not support this garment category yet', supportedCategories: supported });
    const items = wearable.slice(0, max);
    const shown = new Set(items.map((i) => i.id));
    const notShown = found.filter((i) => !shown.has(i.id)).map((i) => ({ id: i.id, name: i.name,
      reason: supported && !supported.includes(i.category?.slug ?? '') ? 'not supported by try-on yet' : `try-on shows up to ${max} pieces` }));
    const garmentItemIds = b.garmentItemIds.filter((id) => shown.has(id));
    if (b.outfitId && !(await this.db.outfit.findFirst({ where: { id: b.outfitId, userId } }))) throw new NotFoundException('Outfit not found');

    const consentType = this.ai.meta.external ? 'BODY_PHOTO_EXTERNAL_AI' : 'BODY_PHOTO_PROCESSING_LOCAL';
    if (!(await this.consent.has(userId, consentType)))
      throw new ForbiddenException({ message: 'Consent required before processing body photos', consentType });

    const { job, created } = await this.jobs.enqueue({
      userId, type: 'TRYON', idempotencyKey: `tryon:${b.idempotencyKey}`, credit: 'TRYON', timeoutSec: this.ai.meta.tryOnTimeoutSec ?? 300, maxAttempts: 1,
      payload: { requestId: 'pending' },
      within: async (tx, j) => {
        const req = await tx.tryOnRequest.create({
          data: {
            userId, personAssetId: person.id, garmentItemIds, outfitId: b.outfitId,
            useMeasurements: !!b.useMeasurements, provider: this.ai.meta.name, jobId: j.id,
          },
        });
        await tx.aiJob.update({ where: { id: j.id }, data: { payload: { requestId: req.id } } });
      },
    });
    const req = await this.db.tryOnRequest.findUniqueOrThrow({ where: { jobId: job.id } });
    return { requestId: req.id, jobId: job.id, deduplicated: !created, notShown };
  }

  private async run(userId: string, requestId: string, signal: AbortSignal) {
    const req = await this.db.tryOnRequest.findFirst({ where: { id: requestId, userId } });
    if (!req) throw new PermanentJobError('request missing');
    const person = await this.assets.readOwned(userId, req.personAssetId).catch(() => { throw new PermanentJobError('person photo deleted'); });
    const items = await this.db.wardrobeItem.findMany({ where: { userId, id: { in: req.garmentItemIds } }, include: { category: true } });
    const garments = await Promise.all(items.map(async (i) => {
      const id = i.processedAssetId ?? i.originalAssetId;
      if (!id) throw new PermanentJobError('garment image missing');
      const labels = (i.aiLabels ?? {}) as { attributes?: { details?: unknown } };
      const details = typeof labels.attributes?.details === 'string' ? labels.attributes.details : undefined;
      return { data: (await this.assets.readOwned(userId, id)).data, category: i.category?.slug, name: i.name, colors: i.colors, details };
    }));
    const rules = await dressRules(this.db, userId);
    let measurements: Record<string, number> | undefined;
    if (req.useMeasurements) {
      const m = await this.db.bodyMeasurement.findFirst({ where: { userId, isCurrent: true } });
      measurements = m ? decryptJson<Record<string, number>>(m.payloadEnc) : undefined;
    }
    const t0 = Date.now();
    const images = await this.ai.tryOn({ person: person.data, garments, measurements, rules }, signal);
    const isMock = this.ai.meta.isMock;
    const results = [];
    for (const img of images.slice(0, 3)) {
      // provider output is untrusted bytes: re-encode it (validates format, strips metadata, true MIME type)
      const clean = await sanitizeImage(img, env().MAX_UPLOAD_BYTES).catch(() => { throw new PermanentJobError('provider returned an invalid image'); });
      const a = await this.assets.storeSanitized(userId, 'TRYON_RESULT', clean.data, clean.mimeType, clean.width, clean.height, isMock);
      results.push(await this.db.tryOnResult.create({
        data: { requestId: req.id, assetId: a.id, provider: this.ai.meta.name, model: this.ai.meta.model, isMock, disclaimer: isMock ? `${MOCK_DISCLAIMER} ${FIT_DISCLAIMER}` : FIT_DISCLAIMER },
      }));
    }
    await this.db.tryOnRequest.update({ where: { id: req.id }, data: { status: 'COMPLETED' } });
    await this.db.aiUsage.create({ data: { userId, operation: 'tryon', provider: this.ai.meta.name, model: this.ai.meta.model, outputUnits: results.length, durationMs: Date.now() - t0 } });
    return { requestId: req.id, resultIds: results.map((r) => r.id), isMock } as Prisma.InputJsonValue;
  }

  async get(userId: string, id: string) {
    const r = await this.db.tryOnRequest.findFirst({ where: { id, userId }, include: { results: true } });
    if (!r) throw new NotFoundException('Try-on not found');
    return r;
  }
  /** History, newest first. Each entry carries its pieces (catalogue images) so the app can show what was worn. */
  async list(userId: string, archived = false) {
    const rows = await this.db.tryOnRequest.findMany({ where: { userId, archivedAt: archived ? { not: null } : null }, include: { results: true, outfit: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 60 });
    const ids = [...new Set(rows.flatMap((r) => r.garmentItemIds))];
    const items = await this.db.wardrobeItem.findMany({
      where: { userId, id: { in: ids } },
      select: { id: true, name: true, processedAssetId: true, originalAssetId: true, category: { select: { slug: true, name: true } } },
    });
    const byId = new Map(items.map((i) => [i.id, i]));
    return rows.map(({ outfit, ...r }) => ({ ...r, outfitName: outfit?.name ?? null, pieces: r.garmentItemIds.map((id) => byId.get(id)).filter(Boolean) }));
  }

  /** Archive hides a try-on from history (images kept); unarchive brings it back. */
  async setArchived(userId: string, id: string, archived: boolean) {
    const r = await this.db.tryOnRequest.findFirst({ where: { id, userId }, select: { id: true, status: true } });
    if (!r) throw new NotFoundException('Try-on not found');
    if (r.status === 'PENDING') throw new BadRequestException('This try-on is still running');
    return this.db.tryOnRequest.update({ where: { id: r.id }, data: { archivedAt: archived ? new Date() : null }, select: { id: true, archivedAt: true } });
  }

  /** Removes a try-on and its result images for good (saved looks that point at it go with it). */
  async remove(userId: string, id: string) {
    const r = await this.db.tryOnRequest.findFirst({ where: { id, userId }, include: { results: true } });
    if (!r) throw new NotFoundException('Try-on not found');
    if (r.status === 'PENDING') throw new BadRequestException('This try-on is still running');
    for (const x of r.results) await this.assets.deleteOwned(userId, x.assetId).catch(() => undefined);
    await this.db.tryOnRequest.delete({ where: { id: r.id } });
  }
}
