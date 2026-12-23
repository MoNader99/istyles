import { BadRequestException, Body, Controller, ForbiddenException, HttpCode, Injectable, OnModuleInit, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentUser, type AuthUser } from '../auth/decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AssetsService } from '../assets/assets.service.js';
import { JobsService, PermanentJobError } from '../jobs/jobs.service.js';
import { ConsentService } from '../consent/consent.service.js';
import { sanitizeImage } from '../assets/image-sanitizer.js';
import { env } from '../config/env.js';
import type { Prisma } from '../../generated/prisma/client.js';

export const POSE_IDS = ['front_relaxed', 'three_quarter', 'hands_in_pockets', 'hands_on_hips', 'walking'] as const;

const Req = z.object({
  personAssetId: z.string().uuid(),
  /** Which poses to try; omitted = four the photo does not already show. */
  poses: z.array(z.enum(POSE_IDS)).min(1).max(5).optional(),
  idempotencyKey: z.string().min(8).max(100).optional(),
}).strict();
type Req = z.infer<typeof Req>;

interface AiPose { id: string; label: string; image_b64?: string; provider?: string; model?: string; check?: { identity?: { score?: number } } }

const AI_TIMEOUT_MS = 540_000;      // 4-5 poses on the home GPU (~70 s measured) with room for a cold model load
const KEEP_UNSAVED_MS = 24 * 3600_000;

/**
 * Pose suggestions: after the body photo is processed, the same person and clothes in other poses. The user keeps
 * any of them as try-on photos (BODY_PHOTO_TRYON) and discards the rest (DELETE /assets/:id). Suggestions not kept
 * are removed after a day. Generation: local AI service POST /render/poses; the photo leaves this machine only when
 * the user also consented to external AI (BODY_PHOTO_EXTERNAL_AI).
 */
@Injectable()
export class PosesService implements OnModuleInit {
  constructor(private readonly db: PrismaService, private readonly assets: AssetsService, private readonly jobs: JobsService,
              private readonly consent: ConsentService) {}

  onModuleInit() {
    this.jobs.register('POSE_SUGGEST', (job, signal) => this.run(job.userId, job.payload as unknown as Req & { external: boolean }, signal));
  }

  async request(userId: string, b: Req) {
    const person = await this.assets.getOwned(userId, b.personAssetId);
    if (person.kind !== 'BODY_PHOTO_TRYON') throw new BadRequestException('personAssetId must be a BODY_PHOTO_TRYON photo');
    if (!(await this.consent.has(userId, 'BODY_PHOTO_PROCESSING_LOCAL')))
      throw new ForbiddenException({ message: 'Consent required before processing body photos', consentType: 'BODY_PHOTO_PROCESSING_LOCAL' });
    const external = await this.consent.has(userId, 'BODY_PHOTO_EXTERNAL_AI');
    const key = b.idempotencyKey ?? createHash('sha256').update(JSON.stringify([b.personAssetId, b.poses, Math.floor(Date.now() / 60_000)])).digest('hex').slice(0, 40);
    const { job, created } = await this.jobs.enqueue({
      userId, type: 'POSE_SUGGEST', payload: { personAssetId: b.personAssetId, poses: b.poses ?? null, external } as Prisma.InputJsonValue,
      idempotencyKey: `pose:${key}`, credit: 'AI_REQUEST', timeoutSec: 600, maxAttempts: 1,
    });
    return { jobId: job.id, deduplicated: !created };
  }

  private async run(userId: string, p: { personAssetId: string; poses?: string[] | null; external: boolean }, signal: AbortSignal) {
    const person = await this.assets.readOwned(userId, p.personAssetId).catch(() => { throw new PermanentJobError('person photo deleted'); });
    await this.dropStale(userId);
    const fd = new FormData();
    fd.append('person', new Blob([new Uint8Array(person.data)]), 'person.jpg');
    if (p.poses?.length) fd.append('poses', p.poses.join(','));
    fd.append('external_consent', p.external ? 'true' : 'false');
    fd.append('image_format', 'webp');
    fd.append('max_side', '1536');
    const t = AbortSignal.timeout(AI_TIMEOUT_MS);
    const t0 = Date.now();
    const r = await fetch(`${env().LOCAL_AI_URL}/render/poses`, { method: 'POST', body: fd, signal: AbortSignal.any([signal, t]) });
    if (!r.ok) {
      const msg = (await r.text()).slice(0, 200);
      if (r.status === 422) throw new PermanentJobError(`pose suggestions: ${msg}`);
      throw new Error(`pose suggestions failed: ${r.status} ${msg}`);
    }
    const j = (await r.json()) as { poses?: AiPose[]; rejected?: { id?: string; label?: string }[]; photo_pose?: unknown };
    const suggestions = [];
    for (const s of (j.poses ?? []).slice(0, 5)) {
      if (!s.image_b64 || !POSE_IDS.includes(s.id as (typeof POSE_IDS)[number])) continue;
      // the AI service's output is untrusted bytes: re-encode it (validates format, strips metadata, true MIME type)
      const clean = await sanitizeImage(Buffer.from(s.image_b64, 'base64'), env().MAX_UPLOAD_BYTES).catch(() => null);
      if (!clean) continue;
      const a = await this.assets.storeSanitized(userId, 'BODY_POSE_SUGGESTION', clean.data, clean.mimeType, clean.width, clean.height);
      suggestions.push({ assetId: a.id, pose: s.id, label: String(s.label ?? s.id).slice(0, 40), provider: s.provider ?? null,
                         identityScore: typeof s.check?.identity?.score === 'number' ? s.check.identity.score : null });
    }
    const model = [...new Set((j.poses ?? []).map((s) => s.model ?? s.provider ?? 'unknown'))].join(',').slice(0, 60) || 'none';
    await this.db.aiUsage.create({ data: { userId, operation: 'pose_suggest', provider: p.external ? 'local+external' : 'local', model, outputUnits: suggestions.length, durationMs: Date.now() - t0 } });
    return {
      suggestions,
      notPossible: (j.rejected ?? []).map((x) => ({ pose: String(x.id ?? ''), label: String(x.label ?? '') })).slice(0, 5),
      disclaimer: 'AI-generated poses of your photo. Not a fit or size preview.',
    } as unknown as Prisma.InputJsonValue;
  }

  /** Keep a suggestion: it becomes one of the user's try-on photos. */
  async keep(userId: string, assetId: string) {
    const a = await this.assets.getOwned(userId, assetId);
    if (a.kind !== 'BODY_POSE_SUGGESTION') throw new BadRequestException('Only pose suggestions can be kept');
    const dup = await this.db.asset.findFirst({ where: { userId, sha256: a.sha256, kind: 'BODY_PHOTO_TRYON', status: 'ACTIVE' } });
    if (dup) {
      await this.assets.deleteOwned(userId, a.id);
      return { id: dup.id, kind: dup.kind };
    }
    const kept = await this.db.asset.update({ where: { id: a.id }, data: { kind: 'BODY_PHOTO_TRYON' }, select: { id: true, kind: true } });
    return kept;
  }

  /** Suggestions the user never kept are removed (shredded) after a day. */
  private async dropStale(userId: string) {
    const old = await this.db.asset.findMany({
      where: { userId, kind: 'BODY_POSE_SUGGESTION', status: 'ACTIVE', createdAt: { lt: new Date(Date.now() - KEEP_UNSAVED_MS) } },
      select: { id: true },
    });
    for (const a of old) await this.assets.deleteOwned(userId, a.id);
  }
}

@ApiTags('poses')
@ApiBearerAuth()
@Controller('poses')
export class PosesController {
  constructor(private readonly p: PosesService) {}

  /** Start pose suggestions for a try-on photo. Poll GET /jobs/:id; result.suggestions lists the new images. */
  @Post()
  create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(Req)) b: Req) {
    return this.p.request(u.id, b);
  }

  /** Keep a suggestion as a try-on photo. Discard one with DELETE /assets/:id. */
  @Post(':assetId/keep')
  @HttpCode(200)
  keep(@CurrentUser() u: AuthUser, @Param('assetId', ParseUUIDPipe) assetId: string) {
    return this.p.keep(u.id, assetId);
  }
}
