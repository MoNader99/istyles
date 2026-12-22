import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { ConsentType } from '../../generated/prisma/enums.js';

export const CONSENT_VERSION = '2026-12-v1';

@Injectable()
export class ConsentService {
  constructor(private readonly db: PrismaService) {}
  async record(userId: string, type: ConsentType, granted: boolean) {
    return this.db.consentRecord.create({ data: { userId, type, granted, version: CONSENT_VERSION } });
  }
  /** Latest record wins; absence = not granted. */
  async has(userId: string, type: ConsentType) {
    const r = await this.db.consentRecord.findFirst({ where: { userId, type }, orderBy: { createdAt: 'desc' } });
    return r?.granted === true;
  }
  async current(userId: string) {
    const rows = await this.db.consentRecord.findMany({ where: { userId }, orderBy: { createdAt: 'desc' } });
    const out: Record<string, { granted: boolean; version: string; at: Date }> = {};
    for (const r of rows) out[r.type] ??= { granted: r.granted, version: r.version, at: r.createdAt };
    return out;
  }
}
