import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, HttpException, HttpStatus, Injectable,
         NotFoundException, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentUser, type AuthUser } from '../auth/decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { QuotaService } from '../billing/quota.service.js';
import { SecurityEvents } from '../common/security-events.js';
import { isCodeShape, newCode, normalizeCode, showCode } from './codes.js';
import { coupleLooks } from './matching.js';
import { env } from '../config/env.js';
import type { PartnerSuggestion } from '../../generated/prisma/client.js';

const Ids = z.array(z.string().uuid()).min(1).max(30);
const LinkBody = z.object({ code: z.string().trim().min(4).max(20) }).strict();
const SuggestBody = z.object({
  /** Pieces from the partner's closet: the look the partner is asked to wear. */
  itemIds: Ids,
  /** The sender's own pieces when it is a matching look (what the sender wears with it). */
  withItemIds: Ids.optional(),
  /** Also keep the sender's half as one of the sender's outfits. */
  saveMine: z.boolean().optional(),
  name: z.string().trim().min(1).max(120).optional(),
  occasion: z.string().trim().max(60).optional(),
  note: z.string().trim().max(280).optional(),
}).strict().refine((b) => !b.saveMine || !!b.withItemIds?.length, 'saveMine needs withItemIds');
const LooksBody = z.object({
  mode: z.enum(['matching', 'coordinated']).default('matching'),
  occasion: z.string().trim().max(60).optional(),
  season: z.enum(['spring', 'summer', 'autumn', 'winter']).optional(),
  count: z.number().int().min(1).max(8).default(4),
}).strict();

const PIECE = { id: true, name: true, brand: true, colors: true, status: true, processedAssetId: true, originalAssetId: true, frontAssetId: true,
                category: { select: { slug: true, name: true } } } as const;
const PREMIUM = () => new HttpException({ message: 'Couple dressing is a Premium feature', premium: true }, HttpStatus.PAYMENT_REQUIRED);
/** A sender may have this many suggestions waiting at once. */
const MAX_PENDING = 30;

/**
 * Couple dressing (premium). Partners connect with a code; then each one sees the other's closet pieces (never body
 * photos, studio photos, measurements or try-ons), can put a look together for the other from the other's own pieces,
 * and can ask for looks for both of them that match or go together. One premium partner covers both.
 */
@Injectable()
export class CoupleService {
  constructor(private readonly db: PrismaService, private readonly quota: QuotaService, private readonly events: SecurityEvents) {}

  /** My code, made the first time it is needed. */
  async code(userId: string) {
    const have = await this.db.partnerCode.findUnique({ where: { userId } });
    return have?.code ?? this.newCode(userId);
  }

  /** A new code; the old one stops working. */
  async newCode(userId: string) {
    for (let i = 0; i < 5; i++) {
      const code = newCode();
      try {
        await this.db.partnerCode.upsert({ where: { userId }, create: { userId, code }, update: { code, createdAt: new Date() } });
        return code;
      } catch (e) {
        if ((e as { code?: string }).code !== 'P2002') throw e;   // the same code was drawn for someone else: draw again
      }
    }
    throw new Error('Could not make a unique partner code');
  }

  /** The caller's couple, or null. A couple left with one member (the other deleted their account) is cleared. */
  async couple(userId: string) {
    const me = await this.db.coupleMember.findUnique({ where: { userId }, include: { couple: { include: { members: true } } } });
    if (!me) return null;
    const other = me.couple.members.find((m) => m.userId !== userId);
    if (!other) { await this.db.couple.deleteMany({ where: { id: me.coupleId } }); return null; }
    return { coupleId: me.coupleId, partnerId: other.userId, since: me.couple.createdAt };
  }

  async status(userId: string) {
    const [code, c, mine] = await Promise.all([this.code(userId), this.couple(userId), this.quota.isPremium(userId)]);
    if (!c) return { code: showCode(code), premium: { me: mine, partner: false }, access: mine, partner: null, pending: 0 };
    const [p, theirs, pending] = await Promise.all([
      this.db.profile.findUnique({ where: { userId: c.partnerId }, select: { displayName: true } }),
      this.quota.isPremium(c.partnerId),
      this.db.partnerSuggestion.count({ where: { coupleId: c.coupleId, toUserId: userId, status: 'PENDING' } }),
    ]);
    // the partner's email is never shown: only the name they chose (the app says "your partner" without one)
    return { code: showCode(code), premium: { me: mine, partner: theirs }, access: mine || theirs,
             partner: { name: p?.displayName ?? null, since: c.since }, pending };
  }

  /** Connected, and at least one of the two is premium. */
  private async need(userId: string) {
    const c = await this.couple(userId);
    if (!c) throw new ConflictException('Connect with your partner first');
    if (!(await this.quota.isPremium(userId)) && !(await this.quota.isPremium(c.partnerId))) throw PREMIUM();
    return c;
  }

  async link(userId: string, raw: string) {
    const code = normalizeCode(raw);
    if (!isCodeShape(code)) throw new BadRequestException("That code doesn't look right. It has 8 letters and numbers.");
    const owner = await this.db.partnerCode.findUnique({ where: { code } });
    if (!owner) throw new NotFoundException('No one has this code. Check it with your partner.');
    if (owner.userId === userId) throw new BadRequestException('That is your own code. Enter your partner’s code.');
    if (!(await this.quota.isPremium(userId)) && !(await this.quota.isPremium(owner.userId))) throw PREMIUM();
    const couple = await this.db.$transaction(async (tx) => {
      // both people, in a fixed order, so two links at the same moment cannot both pass
      for (const id of [userId, owner.userId].sort()) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'couple:' + id}))`;
      const taken = await tx.coupleMember.findMany({ where: { userId: { in: [userId, owner.userId] } }, include: { couple: { include: { members: true } } } });
      for (const m of taken.filter((x) => x.couple.members.length < 2)) await tx.couple.deleteMany({ where: { id: m.coupleId } });
      const live = taken.filter((x) => x.couple.members.length >= 2);
      if (live.some((m) => m.userId === userId)) throw new ConflictException('You are already connected. Disconnect first.');
      if (live.length) throw new ConflictException('This person is already connected with someone else.');
      const made = await tx.couple.create({ data: { members: { create: [{ userId }, { userId: owner.userId }] } } });
      await tx.partnerCode.delete({ where: { userId: owner.userId } });   // a used code is spent; a new one is made when needed
      return made;
    });
    await this.events.record('couple.linked', { userId, metadata: { coupleId: couple.id } });
    return this.status(userId);
  }

  /** Either partner may disconnect at any time, premium or not. Waiting suggestions go too; saved outfits stay. */
  async unlink(userId: string) {
    const me = await this.db.coupleMember.findUnique({ where: { userId } });
    if (!me) return;
    await this.db.couple.deleteMany({ where: { id: me.coupleId } });
    await this.events.record('couple.unlinked', { userId, metadata: { coupleId: me.coupleId } });
  }

  async closet(userId: string) {
    const c = await this.need(userId);
    return this.db.wardrobeItem.findMany({ where: { userId: c.partnerId }, select: PIECE, orderBy: { createdAt: 'desc' } });
  }

  private async assertItems(userId: string, ids: string[], message: string) {
    if (new Set(ids).size !== ids.length) throw new BadRequestException('Duplicate items');
    const n = await this.db.wardrobeItem.count({ where: { userId, id: { in: ids } } });
    if (n !== ids.length) throw new BadRequestException(message);
  }

  async list(userId: string) {
    const c = await this.need(userId);
    const rows = await this.db.partnerSuggestion.findMany({ where: { coupleId: c.coupleId }, orderBy: { createdAt: 'desc' }, take: 100 });
    const ids = [...new Set(rows.flatMap((r) => [...r.itemIds, ...r.withItemIds]))];
    const items = await this.db.wardrobeItem.findMany({ where: { id: { in: ids }, userId: { in: [userId, c.partnerId] } }, select: { ...PIECE, userId: true } });
    const byId = new Map(items.map((i) => [i.id, i]));
    // pieces deleted since the suggestion was made are left out; each id is only resolved in its owner's closet
    const pieces = (list: string[], owner: string) =>
      list.map((id) => byId.get(id)).filter((i): i is NonNullable<typeof i> => !!i && i.userId === owner).map(({ userId: _u, ...p }) => p);
    const shape = (r: PartnerSuggestion) => ({
      id: r.id, status: r.status, name: r.name, occasion: r.occasion, note: r.note, createdAt: r.createdAt, respondedAt: r.respondedAt,
      outfitId: r.toUserId === userId ? r.outfitId : null,
      pieces: pieces(r.itemIds, r.toUserId), withPieces: pieces(r.withItemIds, r.fromUserId),
    });
    return { received: rows.filter((r) => r.toUserId === userId).map(shape), sent: rows.filter((r) => r.fromUserId === userId).map(shape) };
  }

  async suggest(userId: string, b: z.infer<typeof SuggestBody>) {
    const c = await this.need(userId);
    await this.assertItems(c.partnerId, b.itemIds, 'Pick the pieces from your partner’s closet');
    if (b.withItemIds?.length) await this.assertItems(userId, b.withItemIds, 'Your half of the look must come from your own closet');
    const waiting = await this.db.partnerSuggestion.count({ where: { fromUserId: userId, status: 'PENDING' } });
    if (waiting >= MAX_PENDING) throw new ConflictException(`You have ${MAX_PENDING} looks waiting for an answer. Give your partner a moment.`);
    const matching = !!b.withItemIds?.length;
    const name = b.name ?? (matching ? 'Matching look' : 'A look for you');
    return this.db.$transaction(async (tx) => {
      const mine = b.saveMine && b.withItemIds?.length ? await tx.outfit.create({
        data: { userId, name, occasion: b.occasion ?? null, source: 'AI_SUGGESTION',
                items: { create: b.withItemIds.map((wardrobeItemId, position) => ({ wardrobeItemId, position })) } },
        select: { id: true },
      }) : null;
      const s = await tx.partnerSuggestion.create({ data: {
        coupleId: c.coupleId, fromUserId: userId, toUserId: c.partnerId, itemIds: b.itemIds, withItemIds: b.withItemIds ?? [],
        name, occasion: b.occasion ?? null, note: b.note || null,
      } });
      return { id: s.id, status: s.status, name: s.name, outfitId: mine?.id ?? null };
    });
  }

  /** Keep a suggestion: it becomes one of the recipient's outfits (pieces deleted since are left out). Safe to repeat. */
  async accept(userId: string, id: string) {
    const c = await this.need(userId);
    const s = await this.db.partnerSuggestion.findFirst({ where: { id, coupleId: c.coupleId, toUserId: userId } });
    if (!s) throw new NotFoundException('Suggestion not found');
    if (s.status === 'ACCEPTED' && s.outfitId) return { outfitId: s.outfitId };
    if (s.status !== 'PENDING') throw new ConflictException('You passed on this look');
    const owned = new Set((await this.db.wardrobeItem.findMany({ where: { userId, id: { in: s.itemIds } }, select: { id: true } })).map((i) => i.id));
    const keep = s.itemIds.filter((x) => owned.has(x));
    if (!keep.length) throw new ConflictException('These pieces are no longer in your closet');
    return this.db.$transaction(async (tx) => {
      const o = await tx.outfit.create({ data: {
        userId, name: s.name, occasion: s.occasion, notes: s.note, source: 'PARTNER',
        items: { create: keep.map((wardrobeItemId, position) => ({ wardrobeItemId, position })) },
      }, select: { id: true } });
      const r = await tx.partnerSuggestion.updateMany({ where: { id: s.id, status: 'PENDING' }, data: { status: 'ACCEPTED', outfitId: o.id, respondedAt: new Date() } });
      if (!r.count) throw new ConflictException('This look was already answered');
      return { outfitId: o.id };
    });
  }

  async decline(userId: string, id: string) {
    const c = await this.need(userId);
    const r = await this.db.partnerSuggestion.updateMany({ where: { id, coupleId: c.coupleId, toUserId: userId, status: 'PENDING' },
                                                           data: { status: 'DECLINED', respondedAt: new Date() } });
    if (r.count) return { id, status: 'DECLINED' as const };
    const s = await this.db.partnerSuggestion.findFirst({ where: { id, coupleId: c.coupleId, toUserId: userId }, select: { status: true } });
    if (!s) throw new NotFoundException('Suggestion not found');
    if (s.status === 'DECLINED') return { id, status: 'DECLINED' as const };
    throw new ConflictException('You already kept this look');
  }

  /** The sender takes back a look that is still waiting. */
  async withdraw(userId: string, id: string) {
    const c = await this.need(userId);
    const r = await this.db.partnerSuggestion.deleteMany({ where: { id, coupleId: c.coupleId, fromUserId: userId, status: 'PENDING' } });
    if (!r.count) throw new NotFoundException('No waiting look with this id');
  }

  async looks(userId: string, b: z.infer<typeof LooksBody>) {
    const c = await this.need(userId);
    const side = async (uid: string) => {
      const [items, pref] = await Promise.all([
        this.db.wardrobeItem.findMany({ where: { userId: uid, status: 'READY' }, include: { category: true } }),
        this.db.userPreference.findUnique({ where: { userId: uid } }),
      ]);
      return {
        items: items.map((i) => ({ id: i.id, name: i.name, category: i.category?.slug, colors: i.colors.map((x) => x.toLowerCase()), pattern: i.pattern ?? undefined })),
        styles: pref?.styles, favoriteColors: pref?.favoriteColors, avoidColors: pref?.avoidColors,
      };
    };
    const [mine, theirs] = await Promise.all([side(userId), side(c.partnerId)]);
    return { mode: b.mode, ...coupleLooks(mine, theirs, b) };
  }
}

@ApiTags('couple')
@ApiBearerAuth()
@Controller('couple')
export class CoupleController {
  constructor(private readonly c: CoupleService) {}

  /** My code, my partner (name and since when), premium status and how many looks wait for me. */
  @Get()
  status(@CurrentUser() u: AuthUser) { return this.c.status(u.id); }

  @Post('code')
  @HttpCode(200)
  async newCode(@CurrentUser() u: AuthUser) { return { code: showCode(await this.c.newCode(u.id)) }; }

  /** Connect with the partner whose code this is. Rate-limited: codes must not be guessable by trying. */
  @Post('link')
  @HttpCode(200)
  @Throttle({ default: { limit: () => env().COUPLE_LINK_LIMIT_PER_MIN, ttl: 60_000 } })
  link(@CurrentUser() u: AuthUser, @Body(new ZodPipe(LinkBody)) b: z.infer<typeof LinkBody>) { return this.c.link(u.id, b.code); }

  @Delete()
  @HttpCode(204)
  unlink(@CurrentUser() u: AuthUser) { return this.c.unlink(u.id); }

  /** The partner's closet pieces (catalogue data and picture ids only). */
  @Get('closet')
  closet(@CurrentUser() u: AuthUser) { return this.c.closet(u.id); }

  @Get('suggestions')
  list(@CurrentUser() u: AuthUser) { return this.c.list(u.id); }

  @Post('suggestions')
  suggest(@CurrentUser() u: AuthUser, @Body(new ZodPipe(SuggestBody)) b: z.infer<typeof SuggestBody>) { return this.c.suggest(u.id, b); }

  @Post('suggestions/:id/accept')
  @HttpCode(200)
  accept(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.c.accept(u.id, id); }

  @Post('suggestions/:id/decline')
  @HttpCode(200)
  decline(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.c.decline(u.id, id); }

  @Delete('suggestions/:id')
  @HttpCode(204)
  withdraw(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) { return this.c.withdraw(u.id, id); }

  /** Looks for both of us from our two closets: matching (shared colours) or coordinated (in tune, not the same). */
  @Post('looks')
  @HttpCode(200)
  looks(@CurrentUser() u: AuthUser, @Body(new ZodPipe(LooksBody)) b: z.infer<typeof LooksBody>) { return this.c.looks(u.id, b); }
}
