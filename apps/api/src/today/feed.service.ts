import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { CoupleService } from '../couple/couple.js';
import { QuotaService } from '../billing/quota.service.js';
import { buildFeed, seasonOf, type FeedPiece } from './feed.js';

const DAY_MS = 86_400_000;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const strs = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** What the app needs to draw a piece of a feed look. */
export type FeedCard = {
  id: string; name: string; processedAssetId: string | null; originalAssetId: string | null;
  category: { slug: string; name: string } | null; mine: boolean;
};

/**
 * GET /v1/today/feed: Today's ready-made looks (see buildFeed), plus a card for every piece they use. Matching looks
 * with a partner only when either partner is premium (couple dressing is premium); a partner's pieces are closet
 * pieces only, the same ones the couple closet shares.
 */
@Injectable()
export class TodayFeedService {
  constructor(private readonly db: PrismaService, private readonly couples: CoupleService, private readonly quota: QuotaService) {}

  private async closet(userId: string, mine: boolean) {
    const [rows, favs] = await Promise.all([
      this.db.wardrobeItem.findMany({
        where: { userId, status: 'READY' }, orderBy: { createdAt: 'desc' }, take: 500,
        select: { id: true, name: true, colors: true, attributes: true, aiLabels: true, createdAt: true, processedAssetId: true, originalAssetId: true,
                  category: { select: { slug: true, name: true } } },
      }),
      this.db.favoriteItem.findMany({ where: { userId }, select: { wardrobeItemId: true } }),
    ]);
    const fav = new Set(favs.map((f) => f.wardrobeItemId));
    return rows.map((r) => {
      // the user's own fields first, then what the AI read (its attributes sit one level down)
      const own = obj(r.attributes), ai = obj(r.aiLabels), read = obj(ai.attributes);
      const label = (k: string) => str(own[k]) ?? str(read[k]) ?? str(ai[k]);
      const piece: FeedPiece = {
        id: r.id, name: r.name, category: r.category?.slug ?? str(ai.category), type: label('type'),
        colors: r.colors.length ? r.colors : strs(ai.colors), formality: label('formality'), warmth: label('warmth'),
        createdAt: r.createdAt, favorite: fav.has(r.id),
      };
      const card: FeedCard = { id: r.id, name: r.name, processedAssetId: r.processedAssetId, originalAssetId: r.originalAssetId, category: r.category ?? null, mine };
      return { piece, card };
    });
  }

  async feed(userId: string, now = Date.now()) {
    const day = Math.floor(now / DAY_MS);
    const season = seasonOf(new Date(now));
    const [mine, pref, inLooks, tried, c] = await Promise.all([
      this.closet(userId, true),
      this.db.userPreference.findUnique({ where: { userId }, select: { avoidColors: true } }),
      this.db.outfitItem.findMany({ where: { outfit: { userId } }, select: { wardrobeItemId: true } }),
      this.db.tryOnRequest.findMany({ where: { userId }, select: { garmentItemIds: true } }),
      this.couples.couple(userId),
    ]);
    const worn = new Set([...inLooks.map((x) => x.wardrobeItemId), ...tried.flatMap((t) => t.garmentItemIds)]);

    let partner: { name: string | null; rows: Awaited<ReturnType<TodayFeedService['closet']>>; avoidColors: string[] } | null = null;
    if (c && ((await this.quota.isPremium(userId)) || (await this.quota.isPremium(c.partnerId)))) {
      const [rows, profile, theirPref] = await Promise.all([
        this.closet(c.partnerId, false),
        this.db.profile.findUnique({ where: { userId: c.partnerId }, select: { displayName: true } }),
        this.db.userPreference.findUnique({ where: { userId: c.partnerId }, select: { avoidColors: true } }),
      ]);
      partner = { name: profile?.displayName ?? null, rows, avoidColors: theirPref?.avoidColors ?? [] };
    }

    const sections = buildFeed({
      seed: userId, day, season, now, worn, avoidColors: pref?.avoidColors ?? [],
      items: mine.map((x) => x.piece),
      partner: partner && { name: partner.name, items: partner.rows.map((x) => x.piece), avoidColors: partner.avoidColors },
    });
    const used = new Set(sections.flatMap((s) => [...s.looks, ...(s.pairs ?? []).flatMap((p) => [p.mine, p.theirs])]).flatMap((l) => l.itemIds));
    const pieces = Object.fromEntries([...mine, ...(partner?.rows ?? [])].filter((x) => used.has(x.card.id)).map((x) => [x.card.id, x.card]));
    return { day, season, sections, pieces, partner: partner ? { name: partner.name } : null };
  }
}
