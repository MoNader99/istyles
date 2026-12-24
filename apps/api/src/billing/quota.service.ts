import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreditKind } from '../../generated/prisma/enums.js';
import type { Prisma } from '../../generated/prisma/client.js';

const FIELD: Record<CreditKind, 'monthlyTryOns' | 'monthlyAiRequests' | 'monthlyGarmentJobs'> = {
  TRYON: 'monthlyTryOns',
  AI_REQUEST: 'monthlyAiRequests',
  GARMENT_JOB: 'monthlyGarmentJobs',
};

/** Monthly quota from the active plan; usage = negative ledger entries this month. No payments. */
@Injectable()
export class QuotaService {
  constructor(private readonly db: PrismaService) {}

  async status(userId: string) {
    const plan = await this.activePlan(userId);
    const used = await this.usedThisMonth(userId);
    return (Object.keys(FIELD) as CreditKind[]).map((k) => ({
      kind: k, limit: plan ? plan[FIELD[k]] : 0, used: used[k] ?? 0,
    }));
  }

  /** The active plan as the app shows it. premium unlocks premium features (couple dressing). */
  async plan(userId: string) {
    const p = await this.activePlan(userId);
    return { code: p?.code ?? 'none', name: p?.name ?? 'No plan', premium: !!p?.premium };
  }

  async isPremium(userId: string, tx: Prisma.TransactionClient = this.db) {
    return !!(await this.activePlan(userId, tx))?.premium;
  }

  /** Charge inside the caller's transaction; jobId unique => one charge per job. */
  async consume(tx: Prisma.TransactionClient, userId: string, kind: CreditKind, jobId: string) {
    // Serialize per user so concurrent requests can't both pass the check.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${userId}))`;
    const plan = await this.activePlan(userId, tx);
    const limit = plan ? plan[FIELD[kind]] : 0;
    const used = (await this.usedThisMonth(userId, tx))[kind] ?? 0;
    if (used >= limit) throw new HttpException(`Monthly ${kind} quota reached (${limit})`, HttpStatus.PAYMENT_REQUIRED);
    await tx.creditLedger.create({ data: { userId, kind, delta: -1, reason: 'job', jobId } });
  }

  async refund(tx: Prisma.TransactionClient, userId: string, kind: CreditKind, jobId: string) {
    await tx.creditLedger.deleteMany({ where: { userId, kind, jobId } });
  }

  private async activePlan(userId: string, tx: Prisma.TransactionClient = this.db) {
    const now = new Date();
    const e = await tx.userEntitlement.findFirst({
      where: { userId, startsAt: { lte: now }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] },
      orderBy: { startsAt: 'desc' },
      include: { plan: true },
    });
    return e?.plan;
  }

  private async usedThisMonth(userId: string, tx: Prisma.TransactionClient = this.db) {
    const start = new Date(); start.setUTCDate(1); start.setUTCHours(0, 0, 0, 0);
    const rows = await tx.creditLedger.groupBy({
      by: ['kind'], where: { userId, delta: { lt: 0 }, createdAt: { gte: start } }, _sum: { delta: true },
    });
    return Object.fromEntries(rows.map((r) => [r.kind, -(r._sum.delta ?? 0)])) as Partial<Record<CreditKind, number>>;
  }
}
