# Architecture

```
apps/mobile  Expo SDK 58 / RN 0.88 / TS. src/core = API client, session, services (UI-free). src/ui = neutral kit. src/app = Expo Router test screens.
apps/api     NestJS 12 / Prisma 7 / Postgres 17. Modular monolith; REST /v1; OpenAPI at /docs (non-prod).
services/ai  Python FastAPI on 127.0.0.1:8100 (local models). Called only by the API.
storage/     encrypted blobs (LocalFsStorageDriver). Swap for S3-compatible driver later; drivers only see ciphertext.
```

Request flow: mobile → API (bearer token) → service (owner-scoped Prisma query) → for AI work, `JobsService.enqueue`
(idempotency key + quota charge in one transaction) → worker claims with `FOR UPDATE SKIP LOCKED` → handler calls `AiProvider`
→ results stored as encrypted assets → client polls `/v1/jobs/:id`.

Replaceable seams: `StorageDriver`, `AiProvider` (mock | local | future external), job worker (in-process now; can run as a
separate process with `JOB_CONCURRENCY>0` and API with 0), quotas via `SubscriptionPlan` rows (no payment provider yet).

## Stages
1. MacBook only (now): everything on loopback; Android via `adb reverse`.
2. One VPS: same monolith + Postgres + encrypted disk; Caddy for TLS; worker as second process; nightly `db.sh backup` + storage backup.
3–5. Egypt → MENA → global: object storage driver, separate worker hosts (GPU or external provider), CDN for non-private assets only,
   shared rate-limit store, read replicas. No code rewrite needed for these seams.
