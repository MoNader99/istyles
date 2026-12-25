import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentUser, type AuthUser } from '../auth/decorators.js';
import { PrismaService } from '../prisma/prisma.service.js';

const OutfitBody = z.object({
  name: z.string().trim().min(1).max(120),
  occasion: z.string().max(60).nullable().optional(),
  season: z.string().max(20).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  isFavorite: z.boolean().optional(),
  itemIds: z.array(z.string().uuid()).min(1).max(30),   // accessories, bags, perfume…: an outfit shows every piece
}).strict();
const OutfitPatch = OutfitBody.partial().strict();
const LookBody = z.object({
  outfitId: z.string().uuid().optional(),
  tryOnResultId: z.string().uuid().optional(),
  note: z.string().max(500).optional(),
}).strict().refine((b) => b.outfitId || b.tryOnResultId, 'outfitId or tryOnResultId required');

const include = { items: { orderBy: { position: 'asc' as const }, include: { item: { select: { id: true, name: true, processedAssetId: true, originalAssetId: true, frontAssetId: true, colors: true, category: { select: { slug: true, name: true } } } } } } };

@ApiTags('outfits')
@ApiBearerAuth()
@Controller()
export class OutfitsController {
  constructor(private readonly db: PrismaService) {}

  /** Every referenced item must belong to the caller (prevents cross-user item linking). */
  private async assertItems(userId: string, ids: string[]) {
    const unique = [...new Set(ids)];
    if (unique.length !== ids.length) throw new BadRequestException('Duplicate items');
    const n = await this.db.wardrobeItem.count({ where: { userId, id: { in: unique } } });
    if (n !== unique.length) throw new BadRequestException('One or more items not found');
  }
  private async owned(userId: string, id: string) {
    const o = await this.db.outfit.findFirst({ where: { id, userId }, include });
    if (!o) throw new NotFoundException('Outfit not found');
    return o;
  }

  @Get('outfits')
  list(@CurrentUser() u: AuthUser) {
    return this.db.outfit.findMany({ where: { userId: u.id }, include, orderBy: { createdAt: 'desc' } });
  }

  @Get('outfits/:id')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.owned(u.id, id);
  }

  @Post('outfits')
  async create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(OutfitBody)) b: z.infer<typeof OutfitBody>) {
    await this.assertItems(u.id, b.itemIds);
    const { itemIds, ...rest } = b;
    return this.db.outfit.create({
      data: { ...rest, userId: u.id, items: { create: itemIds.map((wardrobeItemId, position) => ({ wardrobeItemId, position })) } },
      include,
    });
  }

  @Patch('outfits/:id')
  async update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(OutfitPatch)) b: z.infer<typeof OutfitPatch>) {
    await this.owned(u.id, id);
    const { itemIds, ...rest } = b;
    if (itemIds) await this.assertItems(u.id, itemIds);
    await this.db.$transaction([
      this.db.outfit.update({ where: { id }, data: rest }),
      ...(itemIds ? [
        this.db.outfitItem.deleteMany({ where: { outfitId: id } }),
        this.db.outfitItem.createMany({ data: itemIds.map((wardrobeItemId, position) => ({ outfitId: id, wardrobeItemId, position })) }),
      ] : []),
    ]);
    return this.owned(u.id, id);
  }

  @Delete('outfits/:id')
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.owned(u.id, id);
    await this.db.outfit.delete({ where: { id } });
  }

  @Get('looks')
  looks(@CurrentUser() u: AuthUser) {
    return this.db.savedLook.findMany({ where: { userId: u.id }, include: { outfit: true, tryOnResult: true }, orderBy: { createdAt: 'desc' } });
  }

  @Post('looks')
  async saveLook(@CurrentUser() u: AuthUser, @Body(new ZodPipe(LookBody)) b: z.infer<typeof LookBody>) {
    if (b.outfitId) await this.owned(u.id, b.outfitId);
    if (b.tryOnResultId) {
      const r = await this.db.tryOnResult.findFirst({ where: { id: b.tryOnResultId, request: { userId: u.id } } });
      if (!r) throw new NotFoundException('Try-on result not found');
    }
    return this.db.savedLook.create({ data: { userId: u.id, ...b } });
  }

  @Delete('looks/:id')
  @HttpCode(204)
  async removeLook(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const r = await this.db.savedLook.deleteMany({ where: { id, userId: u.id } });
    if (!r.count) throw new NotFoundException('Look not found');
  }
}
