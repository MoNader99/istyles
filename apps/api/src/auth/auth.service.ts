import { ConflictException, Injectable, UnauthorizedException } from '@nestjs/common';
import argon2 from 'argon2';
import { PrismaService } from '../prisma/prisma.service.js';
import { randomToken, sha256 } from '../common/crypto.js';
import { SecurityEvents } from '../common/security-events.js';
import { env } from '../config/env.js';

const ARGON = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
let dummyHash: Promise<string> | undefined;

@Injectable()
export class AuthService {
  constructor(private readonly db: PrismaService, private readonly events: SecurityEvents) {}

  async register(email: string, password: string, ip?: string, ua?: string) {
    const normalized = email.trim().toLowerCase();
    const passwordHash = await argon2.hash(password, ARGON);
    const freePlan = await this.db.subscriptionPlan.findUnique({ where: { code: 'free' } });
    try {
      const user = await this.db.user.create({
        data: {
          email: normalized,
          passwordHash,
          profile: { create: {} },
          preference: { create: {} },
          ...(freePlan ? { entitlements: { create: { planId: freePlan.id } } } : {}),
        },
      });
      await this.events.record('auth.register', { userId: user.id, ip });
      return this.issueSession(user.id, ua);
    } catch (e: unknown) {
      if ((e as { code?: string }).code === 'P2002') throw new ConflictException('Email already registered');
      throw e;
    }
  }

  async login(email: string, password: string, ip?: string, ua?: string) {
    const user = await this.db.user.findUnique({ where: { email: email.trim().toLowerCase() } });
    // Constant-ish work when the user does not exist (avoid account enumeration by timing).
    dummyHash ??= argon2.hash('not-a-real-password', ARGON);
    const ok = await argon2.verify(user?.passwordHash ?? (await dummyHash), password);
    if (!user || !ok || user.status !== 'ACTIVE') {
      await this.events.record('auth.login_failed', { userId: user?.id, ip });
      throw new UnauthorizedException('Invalid email or password');
    }
    await this.events.record('auth.login', { userId: user.id, ip });
    return this.issueSession(user.id, ua);
  }

  private async issueSession(userId: string, userAgent?: string) {
    const token = randomToken();
    const expiresAt = new Date(Date.now() + env().SESSION_TTL_DAYS * 86_400_000);
    await this.db.session.create({
      data: { userId, tokenHash: sha256(token), expiresAt, userAgent: userAgent?.slice(0, 256) },
    });
    return { token, expiresAt, userId };
  }

  async validate(token: string) {
    const s = await this.db.session.findUnique({
      where: { tokenHash: sha256(token) },
      include: { user: { select: { status: true } } },
    });
    if (!s || s.revokedAt || s.expiresAt < new Date() || s.user.status !== 'ACTIVE') return null;
    if (Date.now() - s.lastUsedAt.getTime() > 60_000)
      await this.db.session.update({ where: { id: s.id }, data: { lastUsedAt: new Date() } });
    return { id: s.userId, sessionId: s.id };
  }

  async logout(sessionId: string, userId: string) {
    await this.db.session.updateMany({ where: { id: sessionId, userId }, data: { revokedAt: new Date() } });
    await this.events.record('auth.logout', { userId });
  }

  async logoutAll(userId: string) {
    await this.db.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    await this.events.record('auth.logout_all', { userId });
  }
}
