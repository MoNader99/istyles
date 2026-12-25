import { Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { aesDecrypt, aesEncrypt, masterKey, sha256 } from '../common/crypto.js';
import { StorageDriver } from '../storage/storage.driver.js';
import { sanitizeImage } from './image-sanitizer.js';
import { partnerOf } from '../couple/access.js';
import sharp from 'sharp';
import { env } from '../config/env.js';
import type { AssetKind } from '../../generated/prisma/enums.js';
import type { Asset } from '../../generated/prisma/client.js';
import { analyzeGarment, cutoutPng, decodeForFit, type GarmentFit, type GarmentKind } from './garment-fit.js';

@Injectable()
export class AssetsService {
  constructor(private readonly db: PrismaService, private readonly storage: StorageDriver) {}

  /** Untrusted upload → sanitized, encrypted, owned asset. */
  async ingestUpload(userId: string, kind: AssetKind, raw: Buffer) {
    const img = await sanitizeImage(raw, env().MAX_UPLOAD_BYTES);
    return this.storeSanitized(userId, kind, img.data, img.mimeType, img.width, img.height);
  }

  /** Already-trusted bytes produced by our own pipeline (processed garments, try-on output). */
  async storeSanitized(
    userId: string,
    kind: AssetKind,
    data: Buffer,
    mimeType: string,
    width?: number,
    height?: number,
    isSynthetic = false,
  ) {
    const hash = sha256(data);
    const dup = await this.db.asset.findFirst({
      where: { userId, sha256: hash, kind, status: 'ACTIVE' },
    });
    if (dup) return dup;
    const id = randomUUID();
    const dataKey = randomBytes(32);
    const storageKey = `${id.slice(0, 2)}/${id}.bin`;
    await this.storage.put(storageKey, aesEncrypt(dataKey, data));
    try {
      return await this.db.asset.create({
        data: {
          id,
          userId,
          kind,
          mimeType,
          sizeBytes: data.length,
          width,
          height,
          sha256: hash,
          storageKey,
          wrappedKey: new Uint8Array(aesEncrypt(masterKey(), dataKey)),
          isSynthetic,
        },
      });
    } catch (e) {
      await this.storage.delete(storageKey);
      throw e;
    }
  }

  /** Owner-only lookup. Other users' assets are indistinguishable from missing ones (404). */
  async getOwned(userId: string, id: string) {
    const a = await this.db.asset.findFirst({ where: { id, userId, status: 'ACTIVE' } });
    if (!a) throw new NotFoundException('Asset not found');
    return a;
  }

  /**
   * The owner, or the owner's connected partner for a closet piece's picture (couple dressing). Body photos, studio
   * photos, poses and try-ons stay owner-only. Anything else is indistinguishable from missing (404).
   */
  async getReadable(viewerId: string, id: string) {
    const own = await this.db.asset.findFirst({ where: { id, userId: viewerId, status: 'ACTIVE' } });
    if (own) return own;
    const a = await this.db.asset.findFirst({ where: { id, status: 'ACTIVE', kind: { in: ['GARMENT_ORIGINAL', 'GARMENT_PROCESSED', 'GARMENT_FRONT'] } } });
    if (a && (await partnerOf(this.db, viewerId)) === a.userId) {
      const piece = await this.db.wardrobeItem.count({ where: { userId: a.userId, OR: [{ originalAssetId: a.id }, { processedAssetId: a.id }, { frontAssetId: a.id }] } });
      if (piece) return a;
    }
    throw new NotFoundException('Asset not found');
  }

  async readOwned(userId: string, id: string) {
    const a = await this.getOwned(userId, id);
    const dataKey = aesDecrypt(masterKey(), Buffer.from(a.wrappedKey));
    return { asset: a, data: aesDecrypt(dataKey, await this.storage.get(a.storageKey)) };
  }

  /** Thumbnail widths the app may ask for (anything else gets the full image). */
  static readonly THUMB_WIDTHS = [160, 320, 480, 640, 960] as const;
  /** Small in-memory LRU of WebP thumbnails, so a history grid is served without decrypting and resizing each time. */
  private readonly thumbs = new Map<string, Buffer>();
  private thumbBytes = 0;
  private static readonly THUMB_CACHE_MAX = 64 * 1024 * 1024;

  /** Owner-only content, optionally as a WebP thumbnail of width w (never larger than the original). */
  async readOwnedSized(userId: string, id: string, w?: number) {
    if (!w) return this.readOwned(userId, id).then(({ asset, data }) => ({ asset, data, mimeType: asset.mimeType }));
    const asset = await this.getOwned(userId, id);
    const key = `${asset.id}:${w}`;
    const hit = this.thumbs.get(key);
    if (hit) { this.thumbs.delete(key); this.thumbs.set(key, hit); return { asset, data: hit, mimeType: 'image/webp' }; }
    const { data: full } = await this.readOwned(userId, id);
    const data = await sharp(full).resize({ width: w, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
    this.thumbs.set(key, data); this.thumbBytes += data.length;
    for (const [k, v] of this.thumbs) {
      if (this.thumbBytes <= AssetsService.THUMB_CACHE_MAX) break;
      this.thumbs.delete(k); this.thumbBytes -= v.length;
    }
    return { asset, data, mimeType: 'image/webp' };
  }

  /** Pictures of closet pieces: the only ones that are measured or cut out (never body photos). */
  static readonly GARMENT_KINDS: readonly AssetKind[] = ['GARMENT_ORIGINAL', 'GARMENT_PROCESSED'];
  private readonly fits = new Map<string, GarmentFit>();
  private readonly cutouts = new Map<string, Buffer>();
  private cutoutBytes = 0;

  /** Where the piece's shoulders, sleeves, hem and legs are (plain image measuring, cached; an asset never changes). */
  async garmentFit(asset: Asset, kind: GarmentKind): Promise<GarmentFit> {
    const key = `${asset.id}:${kind}`;
    const hit = this.fits.get(key);
    if (hit) return hit;
    const { data } = await this.readOwned(asset.userId, asset.id);
    const fit = analyzeGarment(await decodeForFit(data), kind);
    this.fits.set(key, fit);
    if (this.fits.size > 2000) this.fits.delete(this.fits.keys().next().value as string);
    return fit;
  }

  /** The piece on a transparent background (PNG), for the mannequin. Cached by bytes like the thumbnails. */
  async garmentCutout(asset: Asset, w = 640): Promise<Buffer> {
    const key = `${asset.id}:${w}`;
    const hit = this.cutouts.get(key);
    if (hit) { this.cutouts.delete(key); this.cutouts.set(key, hit); return hit; }
    const { data } = await this.readOwned(asset.userId, asset.id);
    const png = await cutoutPng(data, w);
    this.cutouts.set(key, png); this.cutoutBytes += png.length;
    for (const [k, v] of this.cutouts) {
      if (this.cutoutBytes <= AssetsService.THUMB_CACHE_MAX) break;
      this.cutouts.delete(k); this.cutoutBytes -= v.length;
    }
    return png;
  }

  private forgetThumbs(id: string) {
    for (const w of AssetsService.THUMB_WIDTHS) {
      const v = this.thumbs.get(`${id}:${w}`);
      if (v) { this.thumbs.delete(`${id}:${w}`); this.thumbBytes -= v.length; }
    }
    for (const k of [...this.fits.keys()]) if (k.startsWith(`${id}:`)) this.fits.delete(k);
    for (const [k, v] of [...this.cutouts]) if (k.startsWith(`${id}:`)) { this.cutouts.delete(k); this.cutoutBytes -= v.length; }
  }

  list(userId: string, kind?: AssetKind) {
    return this.db.asset.findMany({
      where: { userId, status: 'ACTIVE', ...(kind ? { kind } : {}) },
      select: { id: true, kind: true, mimeType: true, width: true, height: true, sizeBytes: true, isSynthetic: true, sourceAssetId: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Crypto-shred: drop ciphertext and the wrapped data key; keep a tombstone row. */
  /** keepSource: replacing an AI studio photo with a changed version keeps the hidden upload it was made from. */
  async deleteOwned(userId: string, id: string, opts: { keepSource?: boolean } = {}) {
    const a = await this.getOwned(userId, id);
    this.forgetThumbs(a.id);
    await this.storage.delete(a.storageKey);
    await this.db.asset.update({
      where: { id: a.id },
      data: { status: 'DELETED', deletedAt: new Date(), wrappedKey: new Uint8Array(0) },
    });
    // an AI studio photo goes with the hidden upload it was made from
    if (a.sourceAssetId && !opts.keepSource) {
      const src = await this.db.asset.findFirst({ where: { id: a.sourceAssetId, userId, status: 'ACTIVE' }, select: { id: true } });
      if (src) await this.deleteOwned(userId, src.id);
    }
  }

  async purgeAllForUser(userId: string) {
    const assets = await this.db.asset.findMany({ where: { userId }, select: { storageKey: true } });
    for (const a of assets) await this.storage.delete(a.storageKey);
    return assets.length;
  }
}
