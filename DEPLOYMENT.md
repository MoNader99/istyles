# Deployment
Stage 1 only (local). Nothing is deployed publicly. Any deployment requires founder approval.
Local run: see README. Stage 2 plan: see ARCHITECTURE.md "Stages". Checklist before Stage 2: HTTPS, secret manager for
STORAGE_MASTER_KEY, encrypted disk, backups off-box, `NODE_ENV=production` (disables /docs), separate worker process.

## Stage 2 container layout (prepared, verified locally, NOT deployed)
`infrastructure/docker/compose.yaml` + `api.Dockerfile`: Postgres 17.7, a one-shot `migrate` service, and the API
(non-root, `NODE_ENV=production`, secrets via files, port published on 127.0.0.1 only). The AI service is not containerised.
Verified 2026-12-23 on the existing Colima runtime: migrations applied, `/health` OK, register → upload → read-back,
image bytes identical after an API container restart, `/docs` returns 404 in production, port bound to loopback only.
This run also found and fixed a production bug: the API imported `dotenv` (a dev dependency) unconditionally.
Local re-run:
```
cd infrastructure/docker && mkdir -p secrets && openssl rand -hex 24 > secrets/db_password && openssl rand -base64 32 > secrets/storage_master_key
colima start && API_PORT=3998 docker compose -p istyles-verify up -d --build
docker compose -p istyles-verify down -v && colima stop
```
