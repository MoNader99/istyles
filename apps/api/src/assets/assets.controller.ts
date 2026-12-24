import {
  BadRequestException, Controller, ForbiddenException, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res,
  UploadedFile, UseInterceptors, Req,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AssetsService } from './assets.service.js';
import { CurrentUser, type AuthUser } from '../auth/decorators.js';
import { SecurityEvents } from '../common/security-events.js';
import { env } from '../config/env.js';
import { ConsentService } from '../consent/consent.service.js';
import { checkGarmentPhoto, checkPersonPhoto } from './photo-check.js';
import { PosesService } from '../poses/poses.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { suggestDressRules } from '../profile/dress-rules.js';

const UPLOADABLE = ['BODY_PHOTO_MEASUREMENT', 'BODY_PHOTO_TRYON', 'GARMENT_ORIGINAL'] as const;
type Uploadable = (typeof UPLOADABLE)[number];

@ApiTags('assets')
@ApiBearerAuth()
@Controller('assets')
export class AssetsController {
  constructor(private readonly assets: AssetsService, private readonly events: SecurityEvents, private readonly consent: ConsentService,
              private readonly poses: PosesService, private readonly db: PrismaService) {}

  @Post()
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: env().MAX_UPLOAD_BYTES, files: 1, fields: 2 } }))
  async upload(@CurrentUser() u: AuthUser, @UploadedFile() file: Express.Multer.File | undefined, @Query('kind') kind: string) {
    if (!file) throw new BadRequestException('file is required');
    if (!UPLOADABLE.includes(kind as Uploadable)) throw new BadRequestException(`kind must be one of ${UPLOADABLE.join(', ')}`);
    const a = await this.assets.ingestUpload(u.id, kind as Uploadable, file.buffer);
    // a try-on upload is turned into a studio photo on its own (studioJobId null = not started: no consent or quota)
    const studioJobId = a.kind === 'BODY_PHOTO_TRYON' && !a.sourceAssetId ? await this.poses.studioAfterUpload(u.id, a.id) : undefined;
    // dress rules suggested from the photo (local AI, in the background; the user confirms them in the profile)
    if (a.kind === 'BODY_PHOTO_TRYON' && env().DRESS_HINTS_ON_UPLOAD === 'on' && (await this.consent.has(u.id, 'BODY_PHOTO_PROCESSING_LOCAL')))
      void suggestDressRules(this.db, u.id, file.buffer, a.id);
    return { id: a.id, kind: a.kind, mimeType: a.mimeType, width: a.width, height: a.height, sizeBytes: a.sizeBytes,
             ...(studioJobId !== undefined ? { studioJobId } : {}) };
  }

  @Get()
  list(@CurrentUser() u: AuthUser, @Query('kind') kind?: string) {
    return this.assets.list(u.id, kind as never);
  }

  /**
   * Image bytes for the owner (and, for closet pieces only, the owner's connected partner). ?w=160|320|480|640|960 returns a WebP thumbnail for lists.
   * An asset's bytes never change (a new image is a new asset), so the owner's own app may keep it in its private cache
   * (ETag + immutable); measurement photos are never cached.
   */
  @Get(':id/content')
  async content(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Query('w') wq: string | undefined,
                @Req() req: Request, @Res() res: Response) {
    const w = AssetsService.THUMB_WIDTHS.find((x) => String(x) === wq);
    const meta = await this.assets.getReadable(u.id, id);   // the owner, or their partner for a closet piece
    const cacheable = meta.kind !== 'BODY_PHOTO_MEASUREMENT';
    const etag = `"${meta.sha256.slice(0, 24)}-${w ?? 0}"`;
    const common = {
      'Cache-Control': cacheable ? 'private, max-age=31536000, immutable' : 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      ...(cacheable ? { ETag: etag } : {}),
      ...(meta.isSynthetic ? { 'X-IStyles-Synthetic': 'mock' } : {}),
    };
    if (cacheable && req.headers['if-none-match'] === etag) {
      res.status(304).set(common).end();
      return;
    }
    const { data, mimeType } = await this.assets.readOwnedSized(meta.userId, id, w);
    res.set({ ...common, 'Content-Type': mimeType, 'Content-Disposition': 'inline' });
    res.send(data);
  }

  /** Guided capture for garments: advice on a photo before it is added. Nothing is stored. */
  @Post('garment-photo-check')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: env().MAX_UPLOAD_BYTES, files: 1, fields: 0 } }))
  garmentPhotoCheck(@UploadedFile() file: Express.Multer.File | undefined) {
    if (!file) throw new BadRequestException('file is required');
    return checkGarmentPhoto(file.buffer);
  }

  /** Guided capture: is this try-on photo good enough? Advice only, processed on this machine; never blocks. */
  @Post(':id/photo-check')
  @HttpCode(200)
  async photoCheck(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    const { asset, data } = await this.assets.readOwned(u.id, id);
    if (asset.kind !== 'BODY_PHOTO_TRYON') throw new BadRequestException('Only try-on photos can be checked');
    if (!(await this.consent.has(u.id, 'BODY_PHOTO_PROCESSING_LOCAL')))
      throw new ForbiddenException({ message: 'Consent required before processing body photos', consentType: 'BODY_PHOTO_PROCESSING_LOCAL' });
    return checkPersonPhoto(data);
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser() u: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    await this.assets.deleteOwned(u.id, id);
    await this.events.record('asset.deleted', { userId: u.id, metadata: { assetId: id } });
  }
}
