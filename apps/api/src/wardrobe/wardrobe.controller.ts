import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentUser, type AuthUser } from '../auth/decorators.js';
import { WardrobeService } from './wardrobe.service.js';
import { PrismaService } from '../prisma/prisma.service.js';

const tag = z.string().trim().min(1).max(40);
const ItemFields = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  brand: z.string().trim().max(120).nullable().optional(),
  categorySlug: z.string().max(64).nullable().optional(),
  colors: z.array(tag.toLowerCase()).max(8).optional(),
  pattern: z.string().max(40).nullable().optional(),
  attributes: z.record(z.string().max(40), z.string().max(120)).optional(),
});
const CreateItem = ItemFields.extend({ assetId: z.string().uuid() }).strict();
const ImportReq = z.object({ url: z.string().min(8).max(2048) }).strict();
const ConfirmReq = ItemFields.extend({ imageUrl: z.string().url().max(2048), variantId: z.string().uuid().optional() }).strict();

@ApiTags('wardrobe')
@ApiBearerAuth()
@Controller('wardrobe')
export class WardrobeController {
  constructor(private readonly w: WardrobeService, private readonly db: PrismaService) {}

  @Get('categories')
  categories() {
    return this.db.garmentCategory.findMany({ select: { slug: true, name: true }, orderBy: { name: 'asc' } });
  }

  @Get('items')
  list(@CurrentUser() u: AuthUser, @Query('category') category?: string, @Query('favorite') favorite?: string) {
    return this.w.list(u.id, { category, favorite: favorite === 'true' });
  }

  @Post('items')
  create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(CreateItem)) b: z.infer<typeof CreateItem>) {
    const { assetId, ...rest } = b;
    return this.w.createFromAsset(u.id, assetId, rest);
  }

  @Get('items/:id')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.w.getOwned(u.id, id);
  }

  @Patch('items/:id')
  update(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body(new ZodPipe(ItemFields.strict())) b: z.infer<typeof ItemFields>) {
    return this.w.update(u.id, id, b);
  }

  @Delete('items/:id')
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.w.remove(u.id, id);
  }

  /** Try a failed piece again (the user's choice from the piece's page). */
  @Post('items/:id/retry')
  @HttpCode(200)
  retry(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.w.retry(u.id, id);
  }

  @Put('items/:id/favorite')
  fav(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.w.setFavorite(u.id, id, true);
  }
  @Delete('items/:id/favorite')
  unfav(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.w.setFavorite(u.id, id, false);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('import')
  @HttpCode(200)
  preview(@CurrentUser() u: AuthUser, @Body(new ZodPipe(ImportReq)) b: z.infer<typeof ImportReq>) {
    return this.w.importPreview(u.id, b.url);
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('import/:sourceUrlId/confirm')
  confirm(@CurrentUser() u: AuthUser, @Param('sourceUrlId', ParseUUIDPipe) id: string, @Body(new ZodPipe(ConfirmReq)) b: z.infer<typeof ConfirmReq>) {
    return this.w.importConfirm(u.id, id, b);
  }
}
