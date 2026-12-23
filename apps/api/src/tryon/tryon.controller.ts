import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { ZodPipe } from '../common/zod.pipe.js';
import { CurrentUser, type AuthUser } from '../auth/decorators.js';
import { TryOnService } from './tryon.service.js';

const Req = z.object({
  personAssetId: z.string().uuid(),
  garmentItemIds: z.array(z.string().uuid()).min(1).max(30), // a whole outfit; pieces past what the renderer takes are listed in notShown
  outfitId: z.string().uuid().optional(),
  useMeasurements: z.boolean().optional(),
  idempotencyKey: z.string().min(8).max(100), // client-generated per user action
}).strict();

@ApiTags('tryon')
@ApiBearerAuth()
@Controller('tryon')
export class TryOnController {
  constructor(private readonly t: TryOnService) {}
  @Post()
  create(@CurrentUser() u: AuthUser, @Body(new ZodPipe(Req)) b: z.infer<typeof Req>) {
    return this.t.request(u.id, b);
  }
  /** History, newest first; ?archived=true lists the archive instead. */
  @Get()
  list(@CurrentUser() u: AuthUser, @Query('archived') archived?: string) {
    return this.t.list(u.id, archived === 'true' || archived === '1');
  }
  @Post(':id/archive')
  @HttpCode(200)
  archive(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.t.setArchived(u.id, id, true);
  }
  @Post(':id/unarchive')
  @HttpCode(200)
  unarchive(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.t.setArchived(u.id, id, false);
  }
  @Get(':id')
  get(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.t.get(u.id, id);
  }
  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.t.remove(u.id, id);
  }
}
