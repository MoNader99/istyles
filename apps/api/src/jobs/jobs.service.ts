import { Injectable, Logger, NotFoundException, OnApplicationShutdown, OnApplicationBootstrap } from '@nestjs/common';
import { hostname } from 'node:os';
import { PrismaService } from '../prisma/prisma.service.js';
import { QuotaService } from '../billing/quota.service.js';
import { env } from '../config/env.js';
import type { AiJob, Prisma } from '../../generated/prisma/client.js';
import type { CreditKind, JobType } from '../../generated/prisma/enums.js';

export type JobHandler = (job: AiJob, signal: AbortSignal) => Promise<Prisma.InputJsonValue>;
export interface EnqueueInput {
  userId: string;
  type: JobType;
  payload: Prisma.InputJsonValue;
  idempotencyKey: string;
  credit: CreditKind;
  timeoutSec?: number;
  maxAttempts?: number;
  /** Extra writes that must commit atomically with the job (e.g. linking a try-on request). */
  within?: (tx: Prisma.TransactionClient, job: AiJob) => Promise<void>;
}

const CREDIT_OF: Record<JobType, CreditKind> = { GARMENT_PROCESS: 'GARMENT_JOB', TRYON: 'TRYON', RECOMMEND: 'AI_REQUEST', POSE_SUGGEST: 'AI_REQUEST', STUDIO_MODEL: 'AI_REQUEST', IMAGE_EDIT: 'AI_REQUEST' };
const GRACE_MS = 15_000;

/**
 * Postgres-backed queue. Guarantees:
 *  - (userId, idempotencyKey) unique: retries/double-taps return the same job and charge once.
 *  - every run is bounded by timeoutSec (AbortSignal + hard race); stale RUNNING jobs are reaped.
 *  - failed/timed-out jobs refund their credit.
 */
@Injectable()
export class JobsService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('Jobs');
  private readonly handlers = new Map<JobType, JobHandler>();
  private readonly workerId = `${hostname()}:${process.pid}`.slice(0, 64);
  private timer?: NodeJS.Timeout;
  private running = 0;
  private stopping = false;

  constructor(private readonly db: PrismaService, private readonly quota: QuotaService) {}

  register(type: JobType, h: JobHandler) {
    this.handlers.set(type, h);
  }

  async enqueue(i: EnqueueInput): Promise<{ job: AiJob; created: boolean }> {
    return this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'job:' + i.userId}))`;
      const existing = await tx.aiJob.findUnique({ where: { userId_idempotencyKey: { userId: i.userId, idempotencyKey: i.idempotencyKey } } });
      if (existing) return { job: existing, created: false };
      const job = await tx.aiJob.create({
        data: {
          userId: i.userId, type: i.type, payload: i.payload, idempotencyKey: i.idempotencyKey,
          timeoutSec: Math.min(i.timeoutSec ?? env().JOB_DEFAULT_TIMEOUT_SEC, 900), maxAttempts: i.maxAttempts ?? 2,
        },
      });
      await this.quota.consume(tx, i.userId, i.credit, job.id);
      await i.within?.(tx, job);
      return { job, created: true };
    });
  }

  async getOwned(userId: string, id: string) {
    const j = await this.db.aiJob.findFirst({ where: { id, userId } });
    if (!j) throw new NotFoundException('Job not found');
    return j;
  }

  async cancel(userId: string, id: string) {
    const j = await this.getOwned(userId, id);
    if (j.status !== 'QUEUED') return j;
    return (await this.finish(j, 'CANCELLED', { error: 'cancelled by user' }, 'QUEUED')) ?? this.getOwned(userId, id);
  }

  // ---------- worker ----------
  onApplicationBootstrap() {
    if (env().JOB_CONCURRENCY > 0) this.timer = setInterval(() => void this.tick(), env().JOB_POLL_MS);
  }
  async onApplicationShutdown() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
  }

  /** One scheduling pass; exposed so tests can drive the worker deterministically. */
  async tick(max = Math.max(env().JOB_CONCURRENCY, 1)) {
    await this.reapStale();
    const runs: Promise<void>[] = [];
    while (!this.stopping && this.running < max) {
      const job = await this.claim();
      if (!job) break;
      this.running++;
      runs.push(this.execute(job).finally(() => this.running--));
    }
    await Promise.all(runs);
  }

  private async claim(): Promise<AiJob | undefined> {
    const rows = await this.db.$queryRaw<AiJob[]>`
      UPDATE "AiJob" SET status='RUNNING', "lockedBy"=${this.workerId}, "lockedAt"=(now() AT TIME ZONE 'UTC'), "startedAt"=(now() AT TIME ZONE 'UTC'), attempts=attempts+1
      WHERE id = (SELECT id FROM "AiJob" WHERE status='QUEUED' AND "runAfter" <= (now() AT TIME ZONE 'UTC')
                  ORDER BY "createdAt" FOR UPDATE SKIP LOCKED LIMIT 1)
      RETURNING *`;
    return rows[0];
  }

  private async execute(job: AiJob) {
    const handler = this.handlers.get(job.type);
    if (!handler) return void (await this.finish(job, 'FAILED', { error: `no handler for ${job.type}` }));
    // NOTE: handlers must be idempotent per job (a retried attempt may redo work).
    const ctrl = new AbortController();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, rej) => {
      timer = setTimeout(() => { ctrl.abort(new Error('timeout')); rej(new TimeoutErr()); }, job.timeoutSec * 1000);
    });
    try {
      const result = await Promise.race([handler(job, ctrl.signal), timeout]);
      await this.finish(job, 'SUCCEEDED', { result });
    } catch (e) {
      if (e instanceof TimeoutErr) {
        this.log.warn(`job ${job.id} timed out after ${job.timeoutSec}s`);
        await this.finish(job, 'TIMED_OUT', { error: `timed out after ${job.timeoutSec}s` });
      } else if (job.attempts < job.maxAttempts && !(e as { permanent?: boolean }).permanent) {
        await this.db.aiJob.updateMany({
          where: { id: job.id, status: 'RUNNING' },
          data: { status: 'QUEUED', lockedBy: null, lockedAt: null, error: msg(e), runAfter: new Date(Date.now() + 2000 * job.attempts) },
        });
      } else {
        await this.finish(job, 'FAILED', { error: msg(e) });
      }
    } finally {
      clearTimeout(timer);
    }
  }

  /** Crash safety: RUNNING jobs past their deadline are marked TIMED_OUT and refunded. */
  async reapStale() {
    const stale = await this.db.$queryRaw<AiJob[]>`
      SELECT * FROM "AiJob" WHERE status='RUNNING'
      AND "startedAt" + make_interval(secs => "timeoutSec") + make_interval(secs => ${GRACE_MS / 1000}) < (now() AT TIME ZONE 'UTC')`;
    for (const j of stale) await this.finish(j, 'TIMED_OUT', { error: 'worker lost; reaped' });
  }

  /** Compare-and-set transition: only applies if the job is still in `from` (reaper/cancel races are no-ops). */
  private async finish(
    job: AiJob, status: 'SUCCEEDED' | 'FAILED' | 'TIMED_OUT' | 'CANCELLED',
    o: { result?: Prisma.InputJsonValue; error?: string }, from: 'RUNNING' | 'QUEUED' = 'RUNNING',
  ) {
    return this.db.$transaction(async (tx) => {
      const r = await tx.aiJob.updateMany({
        where: { id: job.id, status: from },
        data: { status, result: o.result, error: o.error?.slice(0, 500), finishedAt: new Date(), lockedBy: null },
      });
      if (r.count === 0) return undefined;
      const updated = await tx.aiJob.findUniqueOrThrow({ where: { id: job.id } });
      if (status !== 'SUCCEEDED') {
        await this.quota.refund(tx, job.userId, CREDIT_OF[job.type], job.id);
        await this.onFailure.get(job.type)?.(tx, updated);
      }
      return updated;
    });
  }

  /** Optional per-type cleanup when a job ends unsuccessfully (e.g. mark item FAILED). */
  readonly onFailure = new Map<JobType, (tx: Prisma.TransactionClient, job: AiJob) => Promise<void>>();
}

class TimeoutErr extends Error {}
export class PermanentJobError extends Error {
  readonly permanent = true;
}
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 500);
