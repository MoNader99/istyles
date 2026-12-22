import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import sharp from 'sharp';
import { createApp } from '../src/bootstrap.js';
import { PrismaService } from '../src/prisma/prisma.service.js';

export async function bootTestApp() {
  const app = await createApp();
  await app.init();
  return { app, db: app.get(PrismaService), http: () => request(app.getHttpServer()) };
}

export async function resetDb(db: PrismaService) {
  const rows = await db.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename <> '_prisma_migrations'`;
  const keep = new Set(['GarmentCategory', 'SubscriptionPlan']);
  const list = rows.filter((r) => !keep.has(r.tablename)).map((r) => `"${r.tablename}"`).join(',');
  await db.$executeRawUnsafe(`TRUNCATE ${list} CASCADE`);
}

let n = 0;
export async function newUser(app: INestApplication) {
  const email = `scenario-user-${Date.now()}-${n++}@example.test`;
  const res = await request(app.getHttpServer())
    .post('/v1/auth/register')
    .send({ email, password: 'correct horse battery' })
    .expect(201);
  return { email, token: res.body.token as string, id: res.body.userId as string };
}

/** Synthetic JPEG with fake EXIF GPS so tests can prove metadata is stripped. */
export async function testJpeg(color = { r: 200, g: 30, b: 30 }, w = 64, h = 96) {
  return sharp({ create: { width: w, height: h, channels: 3, background: color } })
    .jpeg()
    .withMetadata({ exif: { IFD0: { Copyright: 'SCENARIO-EXIF-MARKER' } } })
    .toBuffer();
}
