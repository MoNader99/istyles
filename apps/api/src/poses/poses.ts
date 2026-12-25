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
import { dressRules, rulesJson } from '../profile/dress-rules.js';
import { currentMeasurements } from '../profile/measurements.js';
import type { Prisma } from '../../generated/prisma/client.js';

export const POSE_IDS = ['front_relaxed', 'three_quarter', 'hands_in_pockets', 'hands_on_hips', 'walking'] as const;

const Req = z.object({
  personAssetId: z.string().uuid(),
  /** Which poses to try; omitted = four the photo does not already show. */
  poses: z.array(z.enum(POSE_IDS)).min(1).max(5).optional(),
  idempotencyKey: z.string().min(8).max(100).optional(),
}).strict();
type Req = z.infer<typeof Req>;
const StudioReq = z.object({ personAssetId: z.string().uuid() }).strict();

interface AiRejected { id?: string; why?: string; tip?: string; check?: { pose_ok?: boolean; identity?: { same?: boolean | null }; facial_hair?: { ok?: boolean | null } } }

/** Why the AI service rejected a pose, in the words a retake tip needs: pose, identity (face), facial_hair, or no_model. */
function whyRejected(x?: AiRejected): string {
  if (!x?.check) return x?.why ? 'no_model' : 'unknown';
  const why = [
    x.check.pose_ok === false && 'pose',
    (x.check.identity?.same !== true || x.why?.startsWith('face match')) && 'identity',
    x.check.facial_hair && x.check.facial_hair.ok !== true && 'facial_hair',
  ].filter(Boolean);
  return why.length ? why.join(',') : 'unknown';
}

interface AiPose { id: string; label: string; image_b64?: string; provider?: string; model?: string; check?: { identity?: { score?: number } } }

/** The studio look: ONE request per photo (no automatic second pose); the user can ask for a change instead. */
const STUDIO_POSES = ['studio'] as const;   // services/ai pose.STUDIO: each profile's own standard studio pose
/** When the studio face does not match: the photo is the fix (the AI service sends the same words as its tip). */
const FACE_TIP = "We couldn't get your face right from this photo: its features aren't clear enough. "
  + 'Take a new photo facing the camera, in good light, with nothing in front of your face.';
/** The person's other photos sent with a studio request: the AI service takes the clearest face from them (his gym
 *  selfie with his night photo's face matched all of his photos at 0.45 against 0.35 alone, 2026-12-25). */
const STUDIO_OTHER_PHOTOS = 3;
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
    this.jobs.register('STUDIO_MODEL', (job, signal) => this.runStudio(job.userId, job.payload as unknown as { personAssetId: string; external: boolean }, signal));
  }

  /**
   * Studio model photo: every try-on upload is turned into a full-length studio shot of the same person and clothes
   * (hands in pockets, else standing straight) on the app's stage. It passes the same pose + identity checks as pose
   * suggestions. When one passes, it becomes the try-on photo (sourceAssetId = the upload, so it reads as AI-generated)
   * and the upload is kept as BODY_PHOTO_ORIGINAL (not listed; shredded with the studio photo). When none passes, the
   * upload stays the try-on photo. Local GPU only unless the user consented to external AI.
   */
  async studio(userId: string, personAssetId: string) {
    const person = await this.assets.getOwned(userId, personAssetId);
    if (person.kind !== 'BODY_PHOTO_TRYON' || person.sourceAssetId) throw new BadRequestException('personAssetId must be an uploaded try-on photo');
    if (!(await this.consent.has(userId, 'BODY_PHOTO_PROCESSING_LOCAL')))
      throw new ForbiddenException({ message: 'Consent required before processing body photos', consentType: 'BODY_PHOTO_PROCESSING_LOCAL' });
    const external = await this.consent.has(userId, 'BODY_PHOTO_EXTERNAL_AI');
    // one job at a time per photo; a finished one is not reused: a retry is a new attempt with another seed
    const mine = await this.db.aiJob.findMany({
      where: { userId, type: 'STUDIO_MODEL', payload: { path: ['personAssetId'], equals: personAssetId } },
      select: { id: true, status: true }, orderBy: { createdAt: 'desc' },
    });
    const active = mine.find((j) => j.status === 'QUEUED' || j.status === 'RUNNING');
    if (active) return { jobId: active.id, deduplicated: true };
    const attempt = mine.length;
    const { job, created } = await this.jobs.enqueue({
      userId, type: 'STUDIO_MODEL', payload: { personAssetId, external, attempt } as Prisma.InputJsonValue,
      idempotencyKey: `studio:${personAssetId}:${attempt}`, credit: 'AI_REQUEST', timeoutSec: 600, maxAttempts: 1,
    });
    return { jobId: job.id, deduplicated: !created };
  }

  /** Called after an upload: never fails the upload (no consent, quota reached or AI down = the upload stays as is). */
  async studioAfterUpload(userId: string, personAssetId: string): Promise<string | null | undefined> {
    if (env().STUDIO_MODEL_ON_UPLOAD !== 'on') return undefined;
    try {
      return (await this.studio(userId, personAssetId)).jobId;
    } catch {
      return null;
    }
  }

  private async runStudio(userId: string, p: { personAssetId: string; external: boolean; attempt?: number }, signal: AbortSignal) {
    const person = await this.assets.readOwned(userId, p.personAssetId).catch(() => { throw new PermanentJobError('photo deleted'); });
    if (person.asset.kind !== 'BODY_PHOTO_TRYON') throw new PermanentJobError('photo is no longer a try-on photo');
    const t0 = Date.now();
    let best: AiPose | undefined;
    const rejected: string[] = [];
    const reasons: { pose: string; reason: string }[] = [];
    const tips: string[] = [];
    const m = await currentMeasurements(this.db, userId);
    const rules = await dressRules(this.db, userId);
    // the same user's other real photos only: never an AI-made one (sourceAssetId set), never a deleted one. The same
    // request flag (external) decides for them as for the main photo: no external AI consent, nothing leaves the PC
    const otherIds = await this.db.asset.findMany({
      where: { userId, id: { not: p.personAssetId }, kind: { in: ['BODY_PHOTO_TRYON', 'BODY_PHOTO_ORIGINAL'] }, status: 'ACTIVE', sourceAssetId: null },
      orderBy: { createdAt: 'desc' }, take: STUDIO_OTHER_PHOTOS, select: { id: true },
    });
    const others = (await Promise.all(otherIds.map((o) => this.assets.readOwned(userId, o.id).then((x) => x.data).catch(() => null))))
      .filter((d): d is Buffer => !!d);
    for (const pid of STUDIO_POSES) {
      const fd = new FormData();
      // the standard base picture: same face, true build (measurements), plain fitted basics
      fd.append('studio', 'true');
      fd.append('rules', rulesJson(rules));
      if (m) fd.append('body', JSON.stringify(m));
      fd.append('person', new Blob([new Uint8Array(person.data)]), 'person.jpg');
      for (const d of others) fd.append('others', new Blob([new Uint8Array(d)]), 'other.jpg');
      fd.append('poses', pid);
      fd.append('external_consent', p.external ? 'true' : 'false');
      fd.append('image_format', 'png');
      fd.append('max_side', '1536');
      fd.append('seed', String(1 + 7 * (p.attempt ?? 0)));
      const r = await fetch(`${env().LOCAL_AI_URL}/render/poses`, { method: 'POST', body: fd, signal: AbortSignal.any([signal, AbortSignal.timeout(AI_TIMEOUT_MS)]) });
      if (!r.ok) {
        const msg = (await r.text()).slice(0, 200);
        if (r.status === 422) throw new PermanentJobError(`studio photo: ${msg}`);
        throw new Error(`studio photo failed: ${r.status} ${msg}`);
      }
      const j = (await r.json()) as { poses?: AiPose[]; rejected?: AiRejected[] };
      best = (j.poses ?? []).find((s) => s.id === pid && s.image_b64);
      if (best) break;
      rejected.push(pid);
      const rj = (j.rejected ?? []).find((x) => x.id === pid);
      reasons.push({ pose: pid, reason: whyRejected(rj) });
      if (rj?.tip) tips.push(rj.tip);
    }
    const clean = best ? await sanitizeImage(Buffer.from(best.image_b64!, 'base64'), env().MAX_UPLOAD_BYTES).catch(() => null) : null;
    await this.db.aiUsage.create({ data: { userId, operation: 'studio_model', provider: p.external ? 'local+external' : 'local',
      model: (best?.model ?? best?.provider ?? 'none').slice(0, 60), outputUnits: clean ? 1 : 0, durationMs: Date.now() - t0 } });
    if (!best || !clean) {
      // the face did not match: the user is asked for a better photo (retake), not to wait for another try
      const face = reasons.some((x) => x.reason.split(',').includes('identity'));
      return { studioAssetId: null, originalAssetId: p.personAssetId,
               reason: face ? tips[0] ?? FACE_TIP : 'No studio photo passed the face and pose checks; your photo is used as it is.',
               retake: face, rejected, reasons } as unknown as Prisma.InputJsonValue;
    }
    // the user may have deleted the upload while this ran: then the studio photo is not kept either
    const still = await this.db.asset.findFirst({ where: { id: p.personAssetId, userId, kind: 'BODY_PHOTO_TRYON', status: 'ACTIVE' } });
    if (!still) throw new PermanentJobError('photo deleted');
    const made = await this.assets.storeSanitized(userId, 'BODY_PHOTO_TRYON', clean.data, clean.mimeType, clean.width, clean.height);
    await this.db.$transaction([
      this.db.asset.update({ where: { id: made.id }, data: { sourceAssetId: p.personAssetId } }),
      this.db.asset.update({ where: { id: p.personAssetId }, data: { kind: 'BODY_PHOTO_ORIGINAL' } }),
    ]);
    return { studioAssetId: made.id, originalAssetId: p.personAssetId, pose: best.id, provider: best.provider ?? null,
             identityScore: typeof best.check?.identity?.score === 'number' ? best.check.identity.score : null,
             label: 'AI-generated studio photo of your upload' } as unknown as Prisma.InputJsonValue;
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
    const m = await currentMeasurements(this.db, userId);
    if (m) fd.append('body', JSON.stringify(m));
    const rules = await dressRules(this.db, userId);   // women and men get their own poses
    fd.append('rules', rulesJson(rules));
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

  /** (Re)make the studio photo of an uploaded try-on photo; uploads start this on their own. Poll GET /jobs/:id. */
  @Post('studio')
  studio(@CurrentUser() u: AuthUser, @Body(new ZodPipe(StudioReq)) b: z.infer<typeof StudioReq>) {
    return this.p.studio(u.id, b.personAssetId);
  }

  /** Keep a suggestion as a try-on photo. Discard one with DELETE /assets/:id. */
  @Post(':assetId/keep')
  @HttpCode(200)
  keep(@CurrentUser() u: AuthUser, @Param('assetId', ParseUUIDPipe) assetId: string) {
    return this.p.keep(u.id, assetId);
  }
}
