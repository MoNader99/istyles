# I Styles (private MVP, local only)

Wardrobe, outfit and virtual try-on app. Everything runs on this Mac; nothing is deployed and there are no paid services.

```
apps/mobile    Expo (React Native, TypeScript) app: iPhone, iPad, Android phone and tablet
apps/api       NestJS REST API + Prisma + PostgreSQL 17 (port 54329, isolated), Postgres job queue
services/ai    Python FastAPI local AI service (127.0.0.1:8100), garment analysis, try-on (FASHN VTON, Apache-2.0)
scripts/       env.sh, db.sh, dev-android.sh, verify-persistence.sh
storage/       encrypted user images (git-ignored)
```

## Quick start
```
source scripts/env.sh
scripts/db.sh start
cd apps/api && pnpm prisma migrate deploy && pnpm prisma db seed && pnpm dev   # API on 127.0.0.1:3000, docs at /docs
scripts/dev-android.sh                                                     # Android emulator
```
Test accounts are in `.local/test-accounts.txt`.

Docs: ARCHITECTURE, DATABASE_SCHEMA, API_DOCUMENTATION, SECURITY, AI_STRATEGY, TESTING, DEPLOYMENT,
COST_TRACKING, KNOWN_LIMITATIONS, DEVELOPMENT_PROGRESS, docs/DEVICES.md.
