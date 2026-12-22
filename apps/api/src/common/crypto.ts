import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { env } from '../config/env.js';

// Format: [12-byte IV][16-byte tag][ciphertext]  (AES-256-GCM)
export function aesEncrypt(key: Buffer, plain: Buffer): Buffer {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]);
}
export function aesDecrypt(key: Buffer, blob: Buffer): Buffer {
  const d = createDecipheriv('aes-256-gcm', key, blob.subarray(0, 12));
  d.setAuthTag(blob.subarray(12, 28));
  return Buffer.concat([d.update(blob.subarray(28)), d.final()]);
}
export const masterKey = () => Buffer.from(env().STORAGE_MASTER_KEY, 'base64');
export const encryptJson = (v: unknown) => aesEncrypt(masterKey(), Buffer.from(JSON.stringify(v)));
export const decryptJson = <T>(b: Uint8Array): T =>
  JSON.parse(aesDecrypt(masterKey(), Buffer.from(b)).toString('utf8')) as T;
export const sha256 = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
export const randomToken = () => randomBytes(32).toString('base64url');
