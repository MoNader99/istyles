import {
  BadRequestException, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res,
  UploadedFile, UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AssetsService } from './assets.service.js';
import { CurrentUser, type AuthUser } from '../auth/decorators.js';
import { SecurityEvents } from '../common/security-events.js';
import { env } from '../config/env.js';

const UPLOADABLE = ['BODY_PHOTO_MEASUREMENT', 'BODY_PHOTO_TRYON', 'GARMENT_ORIGINAL'] as const;
type Uploadable = (typeof UPLOADABLE)[number];

@ApiTags('assets')
@ApiBearerAuth()
@Controller('assets')
export class AssetsController {
  constructor(private readonly assets: AssetsService, private readonly events: SecurityEvents) {}

  @Post()
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: env().MAX_UPLOAD_BYTES, files: 1, fields: 2 } }))
  async upload(@CurrentUser() u: AuthUser, @UploadedFile() file: Express.Multer.File | undefined, @Query('kind') kind: string) {
    if (!file) throw new BadRequestException('file is required');
    if (!UPLOADABLE.includes(kind as Uploadable)) throw new BadRequestException(`kind must be one of ${UPLOADABLE.join(', ')}`);
    const a = await this.assets.ingestUpload(u.id, kind as Uploadable, file.buffer);
    return { id: a.id, kind: a.kind, mimeType: a.mimeType, width: a.width, height: a.height, sizeBytes: a.sizeBytes };
  }

  @Get()
  list(@CurrentUser() u: AuthUser, @Query('kind') kind?: string) {
    return this.assets.list(u.id, kind as never);
  }

  @Get(':id/content')
  async content(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const { asset, data } = await this.assets.readOwned(u.id, id);
    res.set({
      'Content-Type': asset.mimeType,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': 'inline',
      ...(asset.isSynthetic ? { 'X-IStyles-Synthetic': 'mock' } : {}),
    });
    res.send(data);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.assets.deleteOwned(u.id, id);
    await this.events.record('asset.deleted', { userId: u.id, metadata: { assetId: id } });
  }
}
