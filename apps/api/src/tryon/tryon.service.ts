import { BadRequestException, ForbiddenException, Inject, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { AssetsService } from '../assets/assets.service.js';
import { JobsService, PermanentJobError } from '../jobs/jobs.service.js';
import { ConsentService } from '../consent/consent.service.js';
import { TRYON_PROVIDER, FIT_DISCLAIMER, MOCK_DISCLAIMER, type AiProvider } from '../ai/provider.js';
import { decryptJson } from '../common/crypto.js';
import { sanitizeImage } from '../assets/image-sanitizer.js';
import { env } from '../config/env.js';
import type { Prisma } from '../../generated/prisma/client.js';

export const TRYON_MAX_GARMENTS = Number(process.env.TRYON_MAX_GARMENTS ?? 1); // MVP: one garment, one preview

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
    if (b.garmentItemIds.length > TRYON_MAX_GARMENTS) throw new BadRequestException(`MVP supports ${TRYON_MAX_GARMENTS} garment(s) per try-on`);
    const person = await this.assets.getOwned(userId, b.personAssetId);
    if (person.kind !== 'BODY_PHOTO_TRYON') throw new BadRequestException('personAssetId must be a BODY_PHOTO_TRYON upload');
    const items = await this.db.wardrobeItem.findMany({ where: { userId, id: { in: b.garmentItemIds } }, include: { category: true } });
    if (items.length !== new Set(b.garmentItemIds).size) throw new BadRequestException('One or more garments not found');
    const supported = this.ai.meta.tryOnCategories;
    if (supported && items.some((i) => !supported.includes(i.category?.slug ?? '')))
      throw new BadRequestException({ message: 'Try-on does not support this garment category yet', supportedCategories: supported });
    if (b.outfitId && !(await this.db.outfit.findFirst({ where: { id: b.outfitId, userId } }))) throw new NotFoundException('Outfit not found');

    const consentType = this.ai.meta.external ? 'BODY_PHOTO_EXTERNAL_AI' : 'BODY_PHOTO_PROCESSING_LOCAL';
    if (!(await this.consent.has(userId, consentType)))
      throw new ForbiddenException({ message: 'Consent required before processing body photos', consentType });

    const { job, created } = await this.jobs.enqueue({
      userId, type: 'TRYON', idempotencyKey: `tryon:${b.idempotencyKey}`, credit: 'TRYON', timeoutSec: 300, maxAttempts: 1,
      payload: { requestId: 'pending' },
      within: async (tx, j) => {
        const req = await tx.tryOnRequest.create({
          data: {
            userId, personAssetId: person.id, garmentItemIds: b.garmentItemIds, outfitId: b.outfitId,
            useMeasurements: !!b.useMeasurements, provider: this.ai.meta.name, jobId: j.id,
          },
        });
        await tx.aiJob.update({ where: { id: j.id }, data: { payload: { requestId: req.id } } });
      },
    });
    const req = await this.db.tryOnRequest.findUniqueOrThrow({ where: { jobId: job.id } });
    return { requestId: req.id, jobId: job.id, deduplicated: !created };
  }

  private async run(userId: string, requestId: string, signal: AbortSignal) {
    const req = await this.db.tryOnRequest.findFirst({ where: { id: requestId, userId } });
    if (!req) throw new PermanentJobError('request missing');
    const person = await this.assets.readOwned(userId, req.personAssetId).catch(() => { throw new PermanentJobError('person photo deleted'); });
    const items = await this.db.wardrobeItem.findMany({ where: { userId, id: { in: req.garmentItemIds } }, include: { category: true } });
    const garments = await Promise.all(items.map(async (i) => {
      const id = i.processedAssetId ?? i.originalAssetId;
      if (!id) throw new PermanentJobError('garment image missing');
      return { data: (await this.assets.readOwned(userId, id)).data, category: i.category?.slug };
    }));
    let measurements: Record<string, number> | undefined;
    if (req.useMeasurements) {
      const m = await this.db.bodyMeasurement.findFirst({ where: { userId, isCurrent: true } });
      measurements = m ? decryptJson<Record<string, number>>(m.payloadEnc) : undefined;
    }
    const t0 = Date.now();
    const images = await this.ai.tryOn({ person: person.data, garments, measurements }, signal);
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
  list(userId: string) {
    return this.db.tryOnRequest.findMany({ where: { userId }, include: { results: true }, orderBy: { createdAt: 'desc' }, take: 50 });
  }
}
