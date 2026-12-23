# Testing

Run `source scripts/env.sh` first. Postgres must be running (`scripts/db.sh start`).

| Suite | Command | Last result |
|---|---|---|
| API e2e (real Postgres `istyles_test`) | `cd apps/api && pnpm test:e2e` | 32/32 pass |
| API typecheck | `cd apps/api && pnpm typecheck` | clean |
| Mobile typecheck | `cd apps/mobile && npx tsc --noEmit` | clean |
| Persistence, migrations, backup/restore | `scripts/verify-persistence.sh` | PASS |
| AI service | `cd services/ai && .venv/bin/pytest -q` | 5/5 pass |
| Try-on benchmark (manual, heavy) | `cd services/ai && .venv/bin/python bench/bench_tryon.py mps 20` | see AI_STRATEGY.md |
| Android phone and tablet | `scripts/dev-android.sh`, then manual flows | verified manually (see DEVELOPMENT_PROGRESS.md) |
| Mobile e2e (Maestro 2.14) | `scripts/e2e-mobile.sh <simulator-udid or adb serial>` | 2/2 PASS on each of: iPhone 17, iPad Pro 11" (iOS 26.5), Android phone pixel_8 and tablet pixel_tablet (API 36). Founder sees items; partner sees none; session survives cold restart |

## Mandatory QA coverage (from the brief) → test
- Users cannot read each other's images, items, outfits or try-ons: `auth-assets` and `core-flows` isolation tests (404).
- Invalid, private or internal URLs are rejected, including through redirects: SSRF tests in `core-flows`.
- Unsupported site gives a fallback, not an error: import fallback tests.
- AI jobs cannot run forever: hung-provider timeout test, plus a reaper test for stale RUNNING jobs.
- No duplicate jobs or charges: try-on idempotency test (same key gives the same job, charged once); refund on failure.
- Deleted assets cannot be retrieved: asset delete and account deletion tests (file purged, key wiped, 404).
- Restarts preserve data; migrations and backup/restore work: `verify-persistence.sh`.
- Builds on all 4 device types: all four pass the Maestro e2e flow (plus earlier manual Android checks).

The tests use a separate database and a temporary storage directory. They never touch `istyles` or `storage/`.
