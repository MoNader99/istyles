import { Global, Injectable, Module } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { sha256 } from './crypto.js';

/** Metadata-only audit trail. Never pass tokens, passwords, image bytes or measurements. */
@Injectable()
export class SecurityEvents {
  constructor(private readonly db: PrismaService) {}
  async record(type: string, opts: { userId?: string; ip?: string; metadata?: Record<string, unknown> } = {}) {
    await this.db.securityEvent.create({
      data: {
        type,
        userId: opts.userId,
        ipHash: opts.ip ? sha256(`istyles:${opts.ip}`) : undefined,
        metadata: (opts.metadata ?? undefined) as object | undefined,
      },
    });
  }
}

@Global()
@Module({ providers: [SecurityEvents], exports: [SecurityEvents] })
export class SecurityEventsModule {}
