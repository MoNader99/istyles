import { Injectable, NotFoundException } from '@nestjs/common';
import { randomBytes, randomUUID } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service.js';
import { aesDecrypt, aesEncrypt, masterKey, sha256 } from '../common/crypto.js';
import { StorageDriver } from '../storage/storage.driver.js';
import { sanitizeImage } from './image-sanitizer.js';
import { env } from '../config/env.js';
import type { AssetKind } from '../../generated/prisma/enums.js';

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

  async readOwned(userId: string, id: string) {
    const a = await this.getOwned(userId, id);
    const dataKey = aesDecrypt(masterKey(), Buffer.from(a.wrappedKey));
    return { asset: a, data: aesDecrypt(dataKey, await this.storage.get(a.storageKey)) };
  }

  list(userId: string, kind?: AssetKind) {
    return this.db.asset.findMany({
      where: { userId, status: 'ACTIVE', ...(kind ? { kind } : {}) },
      select: { id: true, kind: true, mimeType: true, width: true, height: true, sizeBytes: true, isSynthetic: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Crypto-shred: drop ciphertext and the wrapped data key; keep a tombstone row. */
  async deleteOwned(userId: string, id: string) {
    const a = await this.getOwned(userId, id);
    await this.storage.delete(a.storageKey);
    await this.db.asset.update({
      where: { id: a.id },
      data: { status: 'DELETED', deletedAt: new Date(), wrappedKey: new Uint8Array(0) },
    });
  }

  async purgeAllForUser(userId: string) {
    const assets = await this.db.asset.findMany({ where: { userId }, select: { storageKey: true } });
    for (const a of assets) await this.storage.delete(a.storageKey);
    return assets.length;
  }
}
