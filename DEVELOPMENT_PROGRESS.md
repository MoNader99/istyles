# Development progress (resume here)

## Environment (2026-12-22)
- MacBook Pro Mac17,2, M5 10c, 16 GB, macOS 26.7.3, 136 GB free at start.
- Old Swift project archived: ~/Archive/IStyle-swift-20261222 (+ verified .tar.gz + sha256). Not reused. Do not delete without approval.
- Postgres 17.7 isolated: .local/pgdata, 127.0.0.1:54329, user istyles, dbs istyles / istyles_test.

## Toolchain (installed 2026-12-22, all Homebrew/official)
- openjdk@17 17.0.21, watchman 2026.12.14, uv 0.14.0, cocoapods 1.17.0, Android Studio 2026.2.3, android-commandlinetools, fnm.
- Node 24.24.0 pinned via .node-version + fnm (global Node 22 untouched). pnpm 12.30.1.
- Android SDK ~/Library/Android/sdk: platform-tools, emulator, platforms;android-36, build-tools 36.0.0, system image android-36 google_apis arm64-v8a.
- AVDs: istyles_phone (pixel_8), istyles_tablet (pixel_tablet).
- Always `source scripts/env.sh` first (Node 24, JAVA_HOME, ANDROID_HOME, PGPASSWORD).

## Done (verified)
- API (NestJS 12, Prisma 7.10.1, Postgres 17): auth sessions, encrypted assets, profile/measurements (encrypted), preferences, consent,
  quota/plans/credits, PG job queue (idempotent, timeout, reaper, refunds), mock+local AI providers, rule stylist, wardrobe,
  SSRF-safe URL import + fallback, outfits, saved looks, favorites, try-on (consent-gated, 1 garment MVP), account deletion.
- Tests: `cd apps/api && pnpm test:e2e` → 31/31 pass (real istyles_test DB).
- `scripts/verify-persistence.sh` → PASS: fresh migrations, worker in live server, restart persistence, backup/restore.
- Seed: categories, plans (free, founder), founder@istyles.local + partner@istyles.local (passwords in .local/test-accounts.txt, 0600).

## In progress
- Mobile app (Expo) + Android emulator builds.
## Blockers
- Xcode: needs founder App Store install (Apple ID). iOS sim builds blocked until then.
## Decisions
- Native Homebrew Postgres 17 binaries + separate data dir instead of Docker (saves RAM); Docker Compose file kept for VPS stage.
