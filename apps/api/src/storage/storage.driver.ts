import { mkdir, readFile, rm, writeFile, rename } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { env } from '../config/env.js';

/** Replaceable blob store. Drivers only ever see ciphertext. */
export abstract class StorageDriver {
  abstract put(key: string, data: Buffer): Promise<void>;
  abstract get(key: string): Promise<Buffer>;
  abstract delete(key: string): Promise<void>;
}

export class LocalFsStorageDriver extends StorageDriver {
  private readonly root = resolve(process.cwd(), env().STORAGE_DIR);
  private path(key: string) {
    if (!/^[a-f0-9]{2}\/[a-f0-9-]{36}\.bin$/.test(key)) throw new Error('invalid storage key');
    return join(this.root, key);
  }
  async put(key: string, data: Buffer) {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true, mode: 0o700 });
    await writeFile(`${p}.tmp`, data, { mode: 0o600 });
    await rename(`${p}.tmp`, p);
  }
  get(key: string) {
    return readFile(this.path(key));
  }
  async delete(key: string) {
    await rm(this.path(key), { force: true });
  }
}
