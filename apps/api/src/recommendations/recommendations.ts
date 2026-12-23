import { Body, Controller, Inject, Injectable, OnModuleInit, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentUser, type AuthUser } from '../auth/decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { JobsService } from '../jobs/jobs.service.js';
import { AI_PROVIDER, type AiProvider } from '../ai/provider.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { env } from '../config/env.js';
import { aiRecommend, labelOf, writeReasons } from '../ai/stylist-reasons.js';

const Req = z.object({
  occasion: z.string().max(60).optional(),
  season: z.enum(['spring', 'summer', 'autumn', 'winter']).optional(),
  count: z.number().int().min(1).max(10).default(3),
  /** Optional weather for today, used only to word the stylist sentence. */
  weather: z.object({ tempC: z.number().min(-60).max(60).optional(), condition: z.string().max(40).optional() }).strict().optional(),
  idempotencyKey: z.string().min(8).max(100).optional(),
}).strict();
type Req = z.infer<typeof Req>;

@Injectable()
export class RecommendationsService implements OnModuleInit {
  constructor(private readonly db: PrismaService, private readonly jobs: JobsService, @Inject(AI_PROVIDER) private readonly ai: AiProvider) {}
  onModuleInit() {
    this.jobs.register('RECOMMEND', async (job, signal) => {
      const p = job.payload as Req;
      const [items, pref] = await Promise.all([
        this.db.wardrobeItem.findMany({ where: { userId: job.userId, status: 'READY' }, include: { category: true } }),
        this.db.userPreference.findUnique({ where: { userId: job.userId } }),
      ]);
      const pieces = items.map((i) => ({
        id: i.id, name: i.name, category: i.category?.slug, colors: i.colors,
        formality: labelOf(i.attributes, i.aiLabels, 'formality'), warmth: labelOf(i.attributes, i.aiLabels, 'warmth'),
      }));
      const ctx = { occasion: p.occasion, season: p.season, weather: p.weather };
      const live = env().AI_PROVIDER === 'local' && env().NODE_ENV !== 'test';
      // The AI stylist picks first (6 s cap); the rules below stay as the fallback when it is off, slow or wrong.
      const picked = live
        ? await aiRecommend(pieces, ctx, { styles: pref?.styles, favoriteColors: pref?.favoriteColors, avoidColors: pref?.avoidColors }, p.count, signal)
        : null;
      if (picked) {
        await this.db.aiUsage.create({ data: { userId: job.userId, jobId: job.id, operation: 'recommend', provider: 'ai-stylist', model: picked[0].model ?? 'unknown' } });
        return { engine: 'ai:' + (picked[0].model ?? 'unknown'), suggestions: picked } as unknown as Prisma.InputJsonValue;
      }
      const suggestions = await this.ai.recommendOutfits({
        items: items.map((i) => ({ id: i.id, name: i.name, category: i.category?.slug, colors: i.colors, pattern: i.pattern ?? undefined })),
        occasion: p.occasion, season: p.season, count: p.count,
        styles: pref?.styles ?? [], favoriteColors: pref?.favoriteColors ?? [], avoidColors: pref?.avoidColors ?? [],
      }, signal);
      const written = live
        ? await writeReasons(suggestions, pieces, ctx, signal)
        : suggestions.map((s) => ({ ...s, reasonSource: 'rules' as const }));
      await this.db.aiUsage.create({ data: { userId: job.userId, jobId: job.id, operation: 'recommend', provider: this.ai.meta.name, model: this.ai.meta.model } });
      return { engine: 'rules+' + this.ai.meta.name, suggestions: written } as unknown as Prisma.InputJsonValue;
    });
  }
  async request(userId: string, b: Req) {
    const key = b.idempotencyKey ?? createHash('sha256').update(JSON.stringify([b.occasion, b.season, b.count, b.weather, Math.floor(Date.now() / 60_000)])).digest('hex').slice(0, 40);
    const { job, created } = await this.jobs.enqueue({ userId, type: 'RECOMMEND', payload: b, idempotencyKey: `rec:${key}`, credit: 'AI_REQUEST', timeoutSec: 60 });
    return { jobId: job.id, deduplicated: !created };
  }
}

@ApiTags('recommendations')
@ApiBearerAuth()
@Controller('recommendations')
export class RecommendationsController {
  constructor(private readonly r: RecommendationsService) {}
  @Post()
  create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(Req)) b: Req) {
    return this.r.request(u.id, b);
  }
}
