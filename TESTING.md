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
| Mobile e2e (Maestro 2.14) | `scripts/e2e-mobile.sh <simulator-udid or adb serial>` | Login/wardrobe 2/2 PASS on iPhone 17, iPad Pro 11" (iOS 26.5), Android phone and tablet (API 36). Full suite (login and isolation, import-link rejection and fallback, mock try-on labels) 4/4 PASS on iPad and Android phone |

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

## Mobile e2e flows (tests/e2e/mobile, Maestro)
- `login-wardrobe`: sign in, cold restart keeps the session, founder sees items, partner sees none (isolation).
- `import-link`: an `http://` loopback URL is rejected with its message; a page with no product data falls back to "add from image" (needs internet: example.com).
- `tryon-mock`: consent gate, 1 photo + 1 garment, result shows the MOCK label and the fit disclaimer. Uses 1 founder test credit per run.
Not automated: camera and photo-picker uploads (OS pickers). Those were verified manually on Android.
