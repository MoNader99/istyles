// Idempotent reference data + the two private founder test accounts.
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client.js';

const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });

const CATEGORIES = [
  ['tops', 'Tops'], ['bottoms', 'Bottoms'], ['dresses', 'Dresses'], ['outerwear', 'Outerwear'], ['shoes', 'Shoes'],
  ['bags', 'Bags'], ['accessories', 'Accessories'], ['activewear', 'Activewear'], ['sleepwear', 'Sleepwear'], ['modestwear', 'Modest wear'],
];
const PLANS = [
  { code: 'free', name: 'Free', monthlyTryOns: 10, monthlyAiRequests: 100, monthlyGarmentJobs: 200, premium: false },
  { code: 'founder', name: 'Founder (private testing)', monthlyTryOns: 500, monthlyAiRequests: 2000, monthlyGarmentJobs: 2000, premium: true },
];

async function main() {
  for (const [slug, name] of CATEGORIES) await db.garmentCategory.upsert({ where: { slug }, create: { slug, name }, update: { name } });
  for (const p of PLANS) await db.subscriptionPlan.upsert({ where: { code: p.code }, create: p, update: p });
  if (process.argv.includes('--reference-only')) return;

  const founder = await db.subscriptionPlan.findUniqueOrThrow({ where: { code: 'founder' } });
  const file = resolve(import.meta.dirname, '../../../.local/test-accounts.txt');
  const lines: string[] = [];
  for (const [email, label] of [['founder@istyles.local', 'Founder'], ['partner@istyles.local', 'Partner']]) {
    if (await db.user.findUnique({ where: { email } })) continue;
    const password = randomBytes(12).toString('base64url');
    await db.user.create({
      data: {
        email, passwordHash: await argon2.hash(password, { type: argon2.argon2id }),
        profile: { create: { displayName: label } }, preference: { create: {} }, entitlements: { create: { planId: founder.id } },
      },
    });
    lines.push(`${email}  ${password}`);
  }
  if (lines.length) {
    mkdirSync(resolve(file, '..'), { recursive: true });
    writeFileSync(file, `# Local test accounts (generated ${new Date().toISOString()}). Never commit.\n${lines.join('\n')}\n`, { mode: 0o600, flag: existsSync(file) ? 'a' : 'w' });
    console.log(`Created ${lines.length} account(s); credentials in ${file}`);
  } else console.log('Reference data up to date; accounts already exist.');
}
await main().finally(() => db.$disconnect());
