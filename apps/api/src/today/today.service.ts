import { Inject, Injectable, Logger, NotFoundException, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { TryOnService } from '../tryon/tryon.service.js';
import { TRYON_PROVIDER, type AiProvider } from '../ai/provider.js';

const DAY_MS = 86_400_000;
const SWEEP_MS = 30 * 60_000; // a new day is picked up within half an hour
/** Renders older than this used the previous pipeline (grey backdrop, PNG, slower settings): they are redone.
 *  Bump RENDER_PIPELINE_SINCE when the render pipeline changes again. */
export const PIPELINE_SINCE = new Date(process.env.RENDER_PIPELINE_SINCE ?? '2026-12-23T12:08:00Z');

/**
 * "Today's look": the outfit of the day (same rule the app used: your outfits newest first, favourites first,
 * rotating by UTC day) and its try-on on your newest try-on photo. A sweep pre-renders it so Today opens with
 * the user already wearing it; POST /v1/today/prerender does the same on demand.
 * Only renders made with the current pipeline count (PIPELINE_SINCE): older ones are re-rendered.
 * Never renders with a mock provider, and only for users whose consent the try-on service accepts.
 */
@Injectable()
export class TodayService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('Today');
  private timer?: NodeJS.Timeout;
  private first?: NodeJS.Timeout;

  constructor(
    private readonly db: PrismaService,
    private readonly tryon: TryOnService,
    @Inject(TRYON_PROVIDER) private readonly ai: AiProvider,
  ) {}

  onApplicationBootstrap() {
    if (process.env.TODAY_PRERENDER === 'off' || process.env.NODE_ENV === 'test') return;
    this.first = setTimeout(() => void this.sweep(), 20_000);
    this.timer = setInterval(() => void this.sweep(), SWEEP_MS);
  }

  onApplicationShutdown() {
    clearTimeout(this.first);
    clearInterval(this.timer);
  }

  static day(now = Date.now()) {
    return Math.floor(now / DAY_MS);
  }

  private async lookOf(userId: string, day: number) {
    const looks = await this.db.outfit.findMany({
      where: { userId },
      include: { items: { orderBy: { position: 'asc' } } },
      orderBy: { createdAt: 'desc' },
    });
    const pool = [...looks].sort((a, b) => Number(b.isFavorite) - Number(a.isFavorite)); // stable: newest first within
    return pool.length ? pool[day % pool.length] : undefined;
  }

  private newestPhoto(userId: string) {
    return this.db.asset.findFirst({
      where: { userId, kind: 'BODY_PHOTO_TRYON', status: 'ACTIVE', deletedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
  }

  /** Today's outfit and its try-on (completed or still rendering) on the newest photo, if any. */
  async today(userId: string, now = Date.now()) {
    const day = TodayService.day(now);
    const outfit = await this.lookOf(userId, day);
    if (!outfit) return { day, outfit: null, tryOn: null, reason: 'no outfits yet' };
    const photo = await this.newestPhoto(userId);
    const tryOn = photo
      ? await this.db.tryOnRequest.findFirst({
          where: { userId, outfitId: outfit.id, personAssetId: photo.id, status: { in: ['PENDING', 'COMPLETED'] }, createdAt: { gte: PIPELINE_SINCE } },
          include: { results: true },
          orderBy: { createdAt: 'desc' },
        })
      : null;
    return { day, outfit, tryOn, reason: photo ? null : 'no try-on photo yet' };
  }

  /** Starts today's try-on unless it already exists. Returns what the app should show. */
  async prerender(userId: string, now = Date.now()) {
    const t = await this.today(userId, now);
    if (!t.outfit) throw new NotFoundException('Save an outfit first');
    if (t.tryOn) return { ...t, started: false };
    if (this.ai.meta.isMock) return { ...t, started: false, reason: 'try-on is in mock mode' };
    const photo = await this.newestPhoto(userId);
    if (!photo) throw new NotFoundException('Add a try-on photo first');
    const r = await this.tryon.request(userId, {
      personAssetId: photo.id,
      garmentItemIds: t.outfit.items.map((i) => i.wardrobeItemId),
      outfitId: t.outfit.id,
      idempotencyKey: `today:${t.day}:${t.outfit.id}:${photo.id}:${PIPELINE_SINCE.getTime()}`,
    });
    return { ...(await this.today(userId, now)), started: !r.deduplicated, jobId: r.jobId };
  }

  /** Every user with an outfit and a try-on photo gets today's look rendered ahead of time. */
  async sweep() {
    if (this.ai.meta.isMock) return;
    const users = await this.db.outfit.findMany({ distinct: ['userId'], select: { userId: true } });
    for (const { userId } of users) {
      try {
        const r = await this.prerender(userId);
        if (r.started) this.log.log(`pre-rendering today's look for a user (job ${"jobId" in r ? r.jobId : "?"})`);
      } catch (e) {
        // no photo / no consent / no credits: the app shows the outfit without a render, nothing to retry now
        this.log.debug(`today's look not pre-rendered: ${(e as Error).message}`);
      }
    }
  }
}
