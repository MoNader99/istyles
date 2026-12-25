# I Styles: AI handoff

Repository: https://github.com/MoNader99/istyles (branch `main`; the redesigned phone app is on `redesign/premium-couple`).
Written 2026-12-26, when the founder stopped working on the project. Everything below describes the code as of
commit `4b93b09` on `main`.

---

## Part A: instructions for the Claude reading this

You have been given this document by someone who received the I Styles project. Your job is to help **them** decide
how to run, change or reuse the AI part, and then to walk them through it. Do this:

1. **Ask about them first, briefly.** What do they want: try it, run a small private beta, launch publicly, sell the
   project, or reuse only the AI pipelines? What is their budget per month? How technical are they? Do they already
   own an NVIDIA GPU? Do they need it on phones (iOS/Android) or only through an API?
2. **Explain the system in plain words** (Parts B to E) at the level they understand. Show the diagram.
3. **Lay out the hosting options** in Part H as a comparison: what each costs (look up today's prices with a web
   search; never guess prices, never quote prices from this document as current), speed, effort, privacy and risk.
   Recommend one for their situation and say why.
4. **Point out the open problems before they commit money** (Part J), especially the licence and privacy items.
5. When they choose, **give step-by-step instructions** (Part G for running it, Part H for a server), one step at a
   time, and check each step worked before the next.

Rules you must keep when advising:
- **Licences.** Only commercially usable models are in the live path (Part C). Do not suggest FLUX.1-dev,
  FLUX.2 klein 9B, PuLID, InsightFace/inswapper, CatVTON, IDM-VTON, OOTDiffusion, RMBG-2.0 or the FASHN human parser
  for a product: their licences forbid commercial use. Re-check every licence before a launch.
- **Body photos are sensitive personal data.** They must never go to an outside AI provider unless the user agreed
  in the app (the consent record `BODY_PHOTO_EXTERNAL_AI`), and never to a provider whose free tier allows training
  on inputs (for example Google's free Gemini tier). Children's photos never leave the machine.
- **The Claude Code path is not for production.** `services/ai/istyles_ai/claude_code.py` and `garment_studio.py`
  ran prompts through the founder's personal Claude subscription for private testing. A product must use the Claude
  API with its own key, or a local model.
- **Measured, not promised.** The timings and scores below were measured on the founder's hardware. Anything marked
  *untested* has not been run; say so when you rely on it.

---

## Part B: what I Styles is

A wardrobe and virtual try-on app for phones. A user photographs their clothes; the app recognises each piece and
makes a clean product photo of it; the user uploads photos of themselves; the app turns one into a "studio photo"
(same person, plain clothes, full length, plain background) and then draws outfits from their wardrobe on that photo.
It also suggests poses, lets the user ask for changes in their own words ("make it navy"), and a stylist suggests
outfits for the weather.

Status when stopped: a closed beta between the two founders. It ran entirely on their own machines (a Mac and a home
PC with an RTX 3060). Nothing was ever deployed to a server. No paid service is required, though some optional paid
providers are wired in (Part F).

```
apps/mobile     Expo SDK 58 (React Native, TypeScript): iPhone, iPad, Android phone and tablet
apps/api        NestJS + Prisma + PostgreSQL 17: accounts, encrypted photo storage, wardrobe, outfits, credits, job queue
services/ai     Python 3.12 FastAPI "AI service": every AI pipeline, the prompts, the quality checks, the GPU job broker
services/ai/pc_worker   The GPU worker (runs the image model) + its Windows launch scripts
services/ai/lab Offline experiments on fictional SCENARIO-* people (25 people, 6 groups) to tune prompts
```

---

## Part C: the models (all local, all commercially licensed)

| Model | Does | Runs on | Licence | Where to get it (pinned) |
|---|---|---|---|---|
| **FLUX.2 klein 4B** (distilled, 4 steps, guidance 1.0) | every generated image: try-on, studio photo, poses, product photos, picture changes | GPU worker; 4-bit NF4 + CPU offload on an 8 GB card | Apache-2.0 | `black-forest-labs/FLUX.2-klein-4B` @ `e7b7dc27f91deacad38e78976d1f2b499d76a294` |
| **Qwen3-VL-2B-Instruct** | reads images: garment name/colour/shape, body build, hair and beard, dress-rule check; writes stylist sentences | GPU worker, bf16 (4.3 GB) | Apache-2.0 | `Qwen/Qwen3-VL-2B-Instruct` @ `89644892e4d85e24eaac8bacfd4f463576704203` |
| **BiRefNet** | cuts garments and people out of photos | GPU worker (0.5 GB), Mac fallback | MIT | `ZhengPeng7/BiRefNet` @ `ee8863f3d5a45cee9a24359528309b5b8b8ced06` |
| **MediaPipe Pose Landmarker (full)** | pose, full body in frame, legs counted | AI service CPU, ~15 ms | Apache-2.0 | storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/latest/pose_landmarker_full.task |
| **MediaPipe selfie multiclass 256** | hair vs head covering (hijab check) | AI service CPU | Apache-2.0 | storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite |
| **OpenCV SFace** | face identity score (is it the same person?) | AI service CPU | Apache-2.0 | huggingface.co/opencv/face_recognition_sface (`face_recognition_sface_2021dec.onnx`) |
| **OpenCV YuNet** | face detection and landmarks | AI service CPU | MIT | OpenCV zoo, `face_detection_yunet_2023mar.onnx` |
| FASHN VTON 1.5 | try-on, **evaluation only** | separate venv on the worker | code/weights Apache-2.0, but it always runs a non-commercial human parser | not in the app path |

Weights are not in the repository (about 2.7 GB on the AI-service side, plus the Hugging Face cache on the worker).
The AI service expects them under `services/ai/weights/<name>/` (paths can be overridden with `POSE_MODEL`,
`SFACE_ONNX`, `YUNET_ONNX`, `HAIR_MODEL`, `BIREFNET_DIR`).

---

## Part D: how the pieces talk

```
 Phone app (Expo)
     |  HTTPS/HTTP, bearer session
     v
 API  (NestJS, :3000, prefix /v1)  ---- PostgreSQL 17 (accounts, wardrobe, jobs, credits)
     |  photos encrypted on disk (AES-256-GCM, key STORAGE_MASTER_KEY)
     |  background jobs (Postgres queue): GARMENT_PROCESS, TRYON, RECOMMEND, POSE_SUGGEST, STUDIO_MODEL, IMAGE_EDIT
     v
 AI service (FastAPI, 127.0.0.1:8100, loopback only)
     |  CPU models: MediaPipe, SFace, YuNet; prompts; quality checks; retries
     |  optional paid providers (Part F), chosen per task by configuration
     |
     |  in-memory job broker: callers wait, the worker pulls
     v
 GPU worker (worker.py)  --long-polls-->  GET /worker/next   (bearer RENDER_WORKER_TOKEN)
     FLUX.2 klein 4B, Qwen3-VL-2B, BiRefNet   POST /worker/result/{id}
```

Key design points:
- **The GPU worker only makes outbound requests.** It long-polls the AI service, so it can sit anywhere (a home PC,
  a rented GPU, a spot instance) with no open port. In the founders' setup a small gateway on the Mac
  (`pc_worker/lan_gateway.py`) forwarded only `/worker/*` from the home network or Tailscale to the loopback service.
- **Images stay in memory** in the AI service and worker; only the API stores them, encrypted.
- **Job kinds** the worker understands: `generate` (FLUX), `segment` (BiRefNet), `describe` (Qwen3-VL on an image),
  `chat` (Qwen3-VL text only), plus lab-only `train*` and `fashn`.
- **Worker self-update:** the worker sends a hash of its own code; when the service's copy of `worker.py` differs,
  it answers `{"restart": true}` and the launcher fetches the new file.
- **When the worker is offline,** image endpoints return 503 (the API refunds the credit and lets the user retry);
  text tasks fall back to rules or heuristics.

---

## Part E: the AI pipelines

Every generated picture is checked before the user sees it. A picture that fails a check is drawn again (try-on) or
rejected with a clear message (studio photo, poses).

**1. Garment recognition** (`/garment/analyze`). A photo of a piece of clothing goes to BiRefNet (cutout) and to the
"classify" provider chain (Claude Haiku, then Gemini Flash-Lite, then local Qwen3-VL-2B). It returns name, category,
colours, pattern, details and shape labels (sleeve, length, fit, neckline, legs, silhouette, rise). Measured on 21
fictional items: Gemini Flash-Lite 97.3% of shape labels right; local Qwen 96% without length, length unreliable
(so a local reading's length is dropped). The user can correct any field; AI never overwrites a field the user set.

**2. Product photo** (`/garment/catalog`, `/render/product`). One request per piece: the item is isolated and redrawn
as a flat e-commerce shot on a warm off-white background. FLUX on the GPU by default; Nano Banana (paid) if enabled.

**3. Studio photo** (`/render/poses` with `studio=true`; API job `STUDIO_MODEL`, on every try-on upload). The user's
photo becomes a clean full-length photo: same face, their real build (from saved measurements, else read from the
photo), plain fitted white tee and grey trousers (long sleeves and head covering for hijab), hands relaxed, plain
studio background, 1024x1536. Inputs: the photo, a face close-up, and the clearest faces from up to 3 of the user's
other real photos (never AI-made ones). The vision model reads hair and facial hair from all of them; the prompt asks
for "a real person, not a fashion model", their own hair and the exact skin tone. Checks: pose (MediaPipe), extra
legs, facial hair kept, and identity (SFace): natural face >= 0.45, a pasted face >= 0.75, and the mean against the
user's other photos >= 0.42. One draw, about 35-55 s on the RTX 3060. When the face fails, the user is told to take a
new photo facing the camera in good light (`FACE_TIP`).

**4. Try-on** (`/render/tryon`; API `POST /v1/tryon`). Image 1 is the person (studio photo), then one image per
garment. The prompt (`outfit_prompt.py`) names every piece, its layer (base, mid, outer, bottom, full, shoes,
accessory) and how it is worn (open, tucked...). Up to 30 pieces in an outfit; the 6 that shape the look are drawn,
the rest reported as `notShown`. Checks: every piece visible (vision model), face verified, no extra leg, dress rules.
With `retry=true` it draws new versions until one passes, up to `TRYON_MAX_TRIES` (4). 768x1152. Measured: 16-20 s
per outfit in the lab; 37.6 s end to end in the app.

**5. Pose suggestions** (`/render/poses`; API `POST /v1/poses`). Up to 5 poses the photo doesn't already show; women
and men have different pose wording. Kept only if MediaPipe sees the requested pose and SFace >= 0.363. Measured: 4
poses in 68 s, 3 kept, identity 0.87-0.93.

**6. Picture changes** (`/render/edit`; API `/v1/changes/item|photo|tryon/:id`). The user's own words, cleaned to one
line of at most 200 characters, ONE image request. Person changes keep the face, facial-hair and dress checks.
Requests to remove underwear or undress are refused before any image is made. Limits per picture: free 2, plus 5,
pro 10; failed changes don't count.

**7. Dress rules** (`modesty.py`, profile fields `baseLayer`, `hijab`, `child`). Nobody is ever drawn undressed: men
keep boxers and women a bra and briefs unless a listed piece covers them. A hijabi user never shows hair or a
revealing look; a revealing piece gets a matching layer (high neck, long sleeves, opaque leggings). Children are always
fully dressed and their photos are never sent outside. A result that breaks a rule is never returned (422).

**8. Stylist** (`/stylist/recommend`, `/stylist/reasons`). Rules pick the looks (colour harmony, category, weather,
occasion); the language model writes one "you" sentence per look naming the real pieces. Sentences that contradict the
temperature are dropped. Falls back to the rule's own reason when no model answers within 25 s.

**9. Photo checks** (`/render/check-photo`, `/garment/check-photo`, `/pose/detect`). Fast CPU checks before any GPU
work, with plain advice for a retake (side-on, arms crossed, too dark, item cut off...).

---

## Part F: optional paid providers and privacy

`services/ai/istyles_ai/providers.py` chooses a provider per task from `services/ai/.env`; the first configured and
healthy one answers, and `local` is always last so the app keeps working:

```
AI_CLASSIFY=claude:claude-haiku-5-5,gemini:gemini-3.5-flash-lite,local      garment recognition
AI_RECOMMEND=claude:claude-haiku-5-5,gemini:gemini-3.5-flash-lite,local     stylist picks and sentences (text only)
AI_VERIFY=claude:claude-haiku-5-5,gemini:gemini-3.5-flash-lite,local        product-photo checks
AI_PRODUCT_PHOTO=nanobanana:gemini-nano-banana-2.1,local                    product photos
AI_BODY_POSES=nanobanana:gemini-nano-banana-2.1,local                       poses / studio (consent only)
```

- Keys: `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`; `GEMINI_PAID=1` marks a paid Gemini key; `NANO_BANANA_ENABLED=1`.
- A spending cap across all paid providers: `AI_SPEND_LIMIT_USD` (founders used 18), ledger in `.local/ai-spend.json`.
  When reached, local models take over. `GET /ai/providers` shows what each task uses right now.
- Personal images (body photos, try-on results) go only to `local` unless the user consented in the app and
  `AI_PERSONAL_EXTERNAL` is not 0, and never to a free tier. Total spent by the founders: $6.59 over 650 Gemini calls
  (mostly Nano Banana product photos), as of 2026-12-25.

---

## Part G: running it (as the founders did)

Prerequisites: Node 24 (`.node-version`) with pnpm 12, PostgreSQL 17, Python 3.12 with `uv`, and for the GPU an
NVIDIA card with at least 8 GB.

```bash
git clone https://github.com/MoNader99/istyles && cd istyles
cp .env.example apps/api/.env            # set DATABASE_URL, STORAGE_MASTER_KEY (openssl rand -base64 32), AI_PROVIDER=local
scripts/db.sh start                      # Postgres on 127.0.0.1:54329, data in .local/pgdata (edit for your setup)
cd apps/api && pnpm install && pnpm prisma migrate deploy && pnpm prisma db seed && pnpm dev   # API on :3000, docs at /docs

# AI service
cd services/ai && uv venv --python 3.12 && uv pip install --python .venv/bin/python -e '.[dev]'
# pyproject.toml is incomplete: requirements-mac-freeze.txt has the exact versions of the working Mac venv
# (diffusers 0.43.0, transformers 5.27.1, opencv, onnxruntime, timm...). On Linux take torch from pytorch.org for CUDA.
# put the CPU model files in services/ai/weights/ (Part C), then:
openssl rand -hex 32 > ../../.local/render-worker.token
cd ../.. && scripts/ai.sh start          # 127.0.0.1:8100; log in .local/ai.log

# GPU worker (founders: Windows PC, C:\istyles, venv with torch 2.14.1+cu130, diffusers with Flux2KleinPipeline,
# transformers, bitsandbytes, accelerate, peft, einops, kornia, timm; exact PC versions were not recorded;
# models: download the pinned revisions in worker.py once with HF_HUB_OFFLINE=0, then run offline)
RENDER_MACS=http://<ai-service-or-gateway> RENDER_WORKER_TOKEN=<same token> python worker.py
```

Notes:
- The Mac ran the AI service and a gateway (`python3 services/ai/pc_worker/lan_gateway.py`) so the PC could reach it;
  the PC ran `worker.ps1`, which downloads the latest `worker.py` from the gateway and restarts it if it exits.
- `worker.py` has Windows paths (`C:\istyles\...`) and the founders' private addresses as defaults; change
  `ENV_FILE`, `BIREFNET_DIR`, `FASHN_DIR` and `RENDER_MACS` for your machine.
- `worker.py` always loads FLUX in 4-bit NF4. `RENDER_RESIDENT=1` keeps it on the GPU instead of offloading to RAM:
  use it on a 12 GB or larger card (on the 8 GB RTX 3060 it peaked at 7.6 GB and Windows spilled into shared memory,
  27 s -> 82 s per image, so the default CPU offload is faster there).
- Tests: `cd services/ai && .venv/bin/pytest -q` (last run: 184 passed, 1 skipped); `cd apps/api && pnpm test`
  (20/20) and `pnpm test:e2e` (51/51, needs Postgres).
- Phone app: `cd apps/mobile && npx expo start`; point it at the API with `EXPO_PUBLIC_API_URL`. See `docs/DEVICES.md`.

---

## Part H: putting it on a server

### What each part needs

| Part | CPU / RAM | GPU | Disk |
|---|---|---|---|
| API + Postgres | 2 vCPU, 4 GB | none | 20 GB + photos (encrypted) |
| AI service (CPU models) | 2-4 vCPU, 4-8 GB | none | 5 GB |
| GPU worker, as built (FLUX NF4 + offload, Qwen3-VL bf16, BiRefNet) | 4 vCPU, 16-32 GB RAM | **8 GB VRAM minimum** (RTX 3060: 35-55 s per studio photo) | 40 GB |
| GPU worker, resident on the GPU (`RENDER_RESIDENT=1`; or full bf16 after a small change to `load()` in `worker.py`) | 8 vCPU, 32 GB | **12-16 GB for NF4 resident; 24 GB for bf16; 48 GB for several jobs at once** | 60 GB |

FLUX.2 klein 4B in bf16 is about 8 GB of transformer plus about 8 GB of text encoder; Qwen3-VL-2B adds 4.3 GB and
BiRefNet 0.5 GB. That is why 24 GB is the comfortable size for one job at a time with no quantisation, and 16-20 GB
works with the NF4 quantisation already in the code.

### Options (ask the user's priorities, then look up today's prices)

1. **Keep a home GPU, rent only the cheap part.** API, Postgres and AI service on a small cloud VPS; the GPU worker
   stays on any PC with an NVIDIA card and connects out to the VPS. Cheapest monthly bill; depends on that PC being on;
   the token-protected `/worker/*` route must be exposed over HTTPS or a private network (Tailscale/WireGuard).
2. **One rented GPU machine by the hour** (marketplaces such as RunPod, Vast.ai, Lambda, or similar). Everything on
   one box with a 24 GB card (RTX 4090, L4, A10G, RTX A5000 class). Good for testing and demos; stop it when idle.
   Watch persistent storage, since some offers wipe the disk when stopped.
3. **A dedicated monthly GPU server** (for example Hetzner's GPU line, OVH, or a similar host). Predictable price, always
   on, good for a small beta. A 20-24 GB card is enough.
4. **A big cloud provider** (AWS g6/L4, Google Cloud G2/L4, Azure). Most expensive per hour, best for compliance,
   autoscaling and backups; more setup work.
5. **Serverless GPU** (Modal, Replicate-style hosting, RunPod serverless). Pay per second, scales to zero; needs the
   worker rewritten as a function (the current worker is a long-running poller). Model cold starts add 30-60 s.
6. **Paid image APIs instead of a GPU** (the Nano Banana path already exists). No GPU to run, cost per image, and
   body photos then leave your servers: only with the user's consent and a provider whose paid terms forbid training.

### Single Linux GPU server: steps (*untested as a whole: the code ran only on macOS + Windows*)

1. Ubuntu LTS with the NVIDIA driver and CUDA (check `nvidia-smi`). Create a non-root user. Firewall: open only 443 (and
   SSH, preferably key-only or via Tailscale).
2. Install PostgreSQL 17, Node 24 + pnpm, Python 3.12 + uv. Clone the repo.
3. API: `apps/api/.env` with `NODE_ENV=production`, `HOST=127.0.0.1`, a strong DB password, a new
   `STORAGE_MASTER_KEY` kept in a secret manager or a root-only file, `AI_PROVIDER=local`. `pnpm build`, run
   `node dist/src/main.js` under systemd. `infrastructure/docker/compose.yaml` is a tested container layout for
   API + Postgres (verified locally, never deployed).
4. AI service: venv as in Part G, weights in `services/ai/weights/`, run uvicorn on 127.0.0.1:8100 under systemd.
   Never expose port 8100: client endpoints refuse anything but loopback.
5. GPU worker: a separate venv with CUDA torch, diffusers (a release with `Flux2KleinPipeline`), transformers,
   bitsandbytes, accelerate, peft, einops, kornia, timm. Download the pinned models once, then run `worker.py` under
   systemd with `RENDER_MACS=http://127.0.0.1:8100`, `RENDER_WORKER_TOKEN`, `HF_HUB_OFFLINE=1`, and
   `RENDER_RESIDENT=1` on a 24 GB card. Replace the Windows paths first.
6. Reverse proxy with HTTPS (Caddy or nginx) in front of the API only. Point the app at it (`EXPO_PUBLIC_API_URL`).
7. Backups of Postgres and the encrypted storage off the machine; keep the master key separately (without it the
   photos cannot be decrypted).
8. Check: `/health` on each service, `GET /render/health` shows the worker online, then one real studio photo and one
   try-on from the app. Watch `nvidia-smi` for memory.

Before real users: a privacy policy and data-deletion flow for body photos (account deletion exists in the API),
App Store / Play Store accounts, monitoring, rate limits, and a legal review of the model licences.

---

## Part I: API reference

### AI service (127.0.0.1:8100; client endpoints answer loopback only; multipart forms)

| Method and path | Inputs | Returns |
|---|---|---|
| GET `/health`, `/render/health` | | status, loaded model, worker online and capabilities |
| GET `/ai/providers` | | provider per task, health, spend |
| POST `/garment/analyze` | `image` | name, category, colours, pattern, details, shape |
| POST `/garment/cutout` | `image` | RGBA PNG, same size, header `X-Cutout-Source` |
| POST `/garment/front` | `image`, `kind` | front view on an invisible mannequin (paid provider only) |
| POST `/garment/check-photo` | `image` | `{usable, reasons, retake_advice}` |
| POST `/garment/catalog` | `image`, `what` | clean product photo |
| POST `/render/product` | `image`, `what`, `seeds` | product shot |
| POST `/render/check-photo` | `person` | problems and retake advice (no GPU) |
| POST `/pose/detect` | `person` | facing, arms, full body, advice |
| POST `/render/style-hints` | `person` | suggested dress rules (hijab, base layer) |
| POST `/render/stage` | `person`, `framing` | the person cut out on the try-on stage |
| POST `/render/tryon` | `person`, `garments[]`, `outfit` (JSON list: name, slot, wear), `rules`, `body`, `retry`, `seeds`, `steps` | outfit image(s), checks, `notShown`; 422 `{blocked}` when a rule fails |
| POST `/render/poses` | `person`, `poses` or `studio=true`, `others[]`, `body`, `rules`, `seed`, `external_consent` | images that passed, `rejected` with `why` and `tip` |
| POST `/render/edit` | `image`, `reference`, `kind` (product/person), `instruction`, `rules`, `body` | the changed picture, or a refusal |
| POST `/stylist/recommend` | JSON: items (2-200), count, occasion, season, weather, styles, favoriteColors, avoidColors | picks with one sentence each |
| POST `/stylist/reasons` | JSON: looks | one sentence per look (local model) |
| POST `/render/raw` | `images[]`, `prompt`, `width`, `height`, `steps`, `seeds` | raw FLUX output, for tuning prompts |
| GET `/worker/next`, POST `/worker/result/{id}` | bearer token | the worker protocol |
| `/lab/*`, `/eval/fashn` | | lab only (LoRA training, descriptions, FASHN evaluation) |

### App API (NestJS, prefix `/v1`, bearer session; OpenAPI at `/docs` in development, `docs/openapi.json`)

Auth `POST /auth/register|login|logout|logout-all`; profile `GET/DELETE /me`, `PUT /me/profile|preferences`,
`GET/POST /me/measurements|consents`, `GET /me/quota|ai-usage`; photos `POST/GET /assets`, `GET /assets/:id/content`,
`POST /assets/:id/photo-check`, `POST /assets/garment-photo-check`; wardrobe `/wardrobe/items` (CRUD, favourite,
retry), `/wardrobe/categories`, `/wardrobe/import` (link import with SSRF protection); `/outfits`, `/looks`;
try-on `POST/GET /tryon`, `/tryon/:id/archive|unarchive`; poses `POST /poses`, `POST /poses/studio`,
`POST /poses/:assetId/keep`; changes `GET/POST /changes/item/:itemId|photo/:assetId|tryon/:resultId`;
`POST /recommendations`, `GET /today`, `POST /today/prerender`; jobs `GET /jobs/:id`, `POST /jobs/:id/cancel`.

### Configuration

API (`apps/api/.env`, validated in `apps/api/src/config/env.ts`): `DATABASE_URL`, `STORAGE_DIR`,
`STORAGE_MASTER_KEY`, `AI_PROVIDER` (mock|local), `AI_TRYON_PROVIDER`, `LOCAL_AI_URL`, `RENDER_SEEDS`,
`STUDIO_MODEL_ON_UPLOAD`, `DRESS_HINTS_ON_UPLOAD`, `JOB_CONCURRENCY`, `JOB_DEFAULT_TIMEOUT_SEC`, `MAX_UPLOAD_BYTES`.

AI service (`services/ai/.env` or environment): provider chains and keys (Part F), `RENDER_WORKER_TOKEN`,
`RENDER_JOB_TIMEOUT_S` (300), `TRYON_MAX_TRIES` (4), `AI_TRYON` (flux), `STUDIO_DRAWS` (1), `STUDIO_MIN_IDENTITY`
(0.75), `STUDIO_MIN_NATURAL` (0.45), `STUDIO_MIN_ACROSS` (0.42), `AI_CONCURRENCY` (1), model paths.

Worker: `RENDER_MACS`, `RENDER_WORKER_TOKEN`, `RENDER_RESIDENT`, `HF_HUB_OFFLINE=1`, `USE_HUB_KERNELS=0`.

---

## Part J: open problems and decisions

- **Faces are close, not perfect.** On the founder's own photos the studio face passed on 2 of 4 photos; mirror
  selfies with a phone over the face and small faces fail and ask for a better photo. Skin is drawn somewhat lighter
  than the real person; the prompt asks for the exact tone but the 4B model drifts. Options: a larger commercially
  licensed model, a per-user LoRA (training code exists in the lab), or a paid image API with consent.
- **The across-photos face threshold (0.42)** rejects some photos a human would accept; tune it with real users.
- **Speed.** 35-55 s per studio photo and about 20-40 s per try-on on an 8 GB card. A 24 GB card with everything
  resident should be much faster (*not measured*).
- **FASHN VTON** stays evaluation-only until its human parser is replaced with a commercially licensed one.
- **Claude Code path** (`claude_code.py`, `garment_studio.py`): private testing only; switch to the Claude API.
- **Some docs are older than the code** (`AI_STRATEGY.md`, `KNOWN_LIMITATIONS.md` still describe FASHN as the try-on
  model). `DEVELOPMENT_PROGRESS.md` is the most up-to-date history.
- **Worker portability.** Windows paths and private addresses are defaults in `worker.py`, `worker.ps1` and
  `lan_gateway.py`; a Linux server needs those changed.
- **No licence file** in the repository: by default nobody may reuse the code until the owner adds one.

---

## Appendix: every prompt, copied from the code

Generated from commit `4b93b09` of `main` by reading the source files (nothing retyped). The code is the source of truth; when it changes, this appendix is stale.

### `services/ai/istyles_ai/prompts.py`: Shared image-prompt standard (studio photo, poses, product photos, picture changes)

Every image prompt is built here in one form: SUBJECT, KEEP, CHANGE, FRAME, FINISH. Read the module docstring first: it lists the rules learned from broken results.

```python
"""Every image prompt in one standard form, so each model reads the same structure and ONE request does the job
(nothing is asked twice, nothing is regenerated unless the user asks for a change):

    1 SUBJECT  what the input image(s) show and what the result shows
    2 KEEP     what must stay identical
    3 CHANGE   the one thing this request changes
    4 FRAME    framing, background and light (the shared studio standard)
    5 FINISH   photorealistic, sharp, no text, no watermark

Rules learned the hard way (each one broke real results):
- never name a feature the photo may lack: "beard" put beards on women;
- never negate a feature: "not tilted" tilted heads; say what is wanted instead;
- no gendered words: the same prompt serves every user;
- no garment feature words beyond the checked name: the model adds what the prompt mentions ("half-zip" redrew a
  button shirt as a pullover).
"""
import re

STUDIO = "a plain warm off-white seamless studio background, soft even lighting"
FINISH = "Photorealistic, sharp, no text, no watermark."
MAX_INSTRUCTION = 200


def compose(subject: str, keep: str, change: str, frame: str) -> str:
    parts = [p.strip().rstrip(".") for p in (subject, keep, change, frame) if p and p.strip()]
    return " ".join(p + "." for p in parts) + " " + FINISH


def product(what: str) -> str:
    """A closet piece as an e-commerce product photo (one request per piece)."""
    return compose(
        f"Professional e-commerce product photo of this exact {what}, shown alone",
        "Keep the garment identical to the photo: the same colour, fabric texture, pattern, stitching, buttons, "
        "labels and proportions",
        "Lay it perfectly flat and neatly pressed, and remove everything that is not this garment",
        f"Front view, centred, the whole garment in frame with even margins, on {STUDIO}, soft natural shadow")


PERSON_KEEP = ("Identical face, hairstyle, skin tone, body shape and height, wearing exactly the same clothes and "
               "shoes with the same colours, fit and details")
PERSON_FRAME = (f"Head held straight and upright, face looking directly into the camera. Full body from head to "
                f"feet in frame, on {STUDIO}")


def person(change: str, m: dict | None = None) -> str:
    """The user's own photo, the same person and clothes, one change (pose, studio look). m: saved measurements."""
    return compose("Image 1 shows a person. Show this exact same person",
                   PERSON_KEEP + ". " + body(m), change, PERSON_FRAME)


def clean_instruction(text: str) -> str:
    """The user's own words for a change: one line, printable, at most 200 characters. Empty when unusable."""
    t = re.sub(r"[\x00-\x1f\x7f]+", " ", text or "")
    t = re.sub(r"\s+", " ", t).strip().strip('"').strip()
    return t[:MAX_INSTRUCTION] if len(t) >= 3 else ""


def product_edit(instruction: str) -> str:
    """A change the user asked for on a product photo. Image 1: the current photo; image 2: the real garment."""
    return compose(
        "Image 1 is a product photo of a garment; image 2 is the original photo of the same real garment",
        "Keep everything else in image 1 exactly as it is: the same garment, colours, fabric texture, pattern, "
        "proportions and framing, true to the real garment in image 2",
        f"Make only this change: {instruction}",
        f"The whole garment alone, centred, on {STUDIO}, soft natural shadow")


REMOVE = re.compile(r"^\s*(?:please\s+)?(?:remove|take\s+off|take\s+away|get\s+rid\s+of|no)\s+(?:the\s+|her\s+|his\s+|their\s+|my\s+|this\s+)?(.{2,60}?)\s*[.!]?\s*$", re.I)


def removed(instruction: str) -> str:
    """The piece a "remove the X" / "take off the X" change takes away, else ''."""
    m = REMOVE.match(instruction or "")
    return m.group(1) if m else ""


def change_words(instruction: str, under: str = "") -> str:
    """The user's words as the CHANGE. "remove the jacket" alone left a lighter jacket in place (2026-12-24): a
    removal tells what happened and what shows instead, so the model redraws the layer underneath."""
    x = removed(instruction)
    if x:
        # naming the layer underneath is what works: "the knit jumper is now the outer layer" removed the jacket in
        # 3 of 3 tries; "the clothes underneath" kept it in 3 of 3 (2026-12-24). under: from the local vision model.
        if under:
            return (f"The person has taken off the {x} and put it away: the {under} is now the outer layer, fully "
                    "visible with its own sleeves, colour and fit")
        return (f"The person has taken off the {x} and put it away: the clothes that were under the {x} are now the "
                "outer layer, fully visible with their own sleeves, colour and fit")
    return f"Make only this change: {instruction}"


def person_edit(instruction: str, head_covering: bool = False, m: dict | None = None, under: str = "") -> str:
    """A change the user asked for on their studio photo or a try-on picture. Image 1: the current photo."""
    keep = "Identical face, hairstyle, skin tone, body shape and height; everything the change does not mention stays exactly as it is"
    if head_covering:
        keep += ", and the same head covering worn exactly as in image 1, over all of the hair"
    return compose("Image 1 shows a person. Show this exact same person", keep + ". " + body(m),
                   change_words(instruction, under), PERSON_FRAME)


# --- the user's real body: from their saved measurements, so loose clothes in a photo never read as a larger body ---
BODY_FIELDS = {"heightCm": ("tall", "cm"), "weightKg": ("weight", "kg"), "chestCm": ("chest", "cm"),
               "waistCm": ("waist", "cm"), "hipsCm": ("hips", "cm"), "shoulderCm": ("shoulders", "cm")}


def build_word(m: dict, who: str = "", muscular: bool = False) -> str:
    """A build word from height and weight (BMI bands), in a man's words for a man ("full-figured" on a man drew a
    belly he does not have, 2026-12-24). Empty without both. muscular: a man whose photo shows he is not overweight
    (physique.muscular): his BMI 27-32 is muscle, and "solid, sturdy" drew the founder chunky (2026-12-25)."""
    try:
        h, w = float(m["heightCm"]) / 100, float(m["weightKg"])
    except (KeyError, TypeError, ValueError):
        return ""
    if not (1.0 <= h <= 2.6 and 25 <= w <= 400):
        return ""
    bmi = w / (h * h)
    band = ("slender" if bmi < 18.5 else "slim" if bmi < 23 else "average" if bmi < 27
            else "full-figured" if bmi < 32 else "plus-size")
    if who == "man":
        if muscular and band == "full-figured":
            return "fit, athletic"
        return {"full-figured": "solid, sturdy", "plus-size": "heavy-set"}.get(band, band)
    return band


def body(m: dict | None, loose_hint: bool = False, who: str = "", muscular: bool = False) -> str:
    """One sentence on the body to draw. With measurements: the build and the numbers. Without: the body as in image 1;
    loose_hint (the studio photo, where the clothes are replaced): read it from the face, neck, wrists and ankles rather
    than from loose fabric. Elsewhere the hint is left out: naming clothing made the model keep a garment (2026-12-24)."""
    m = {k: v for k, v in (m or {}).items() if k in BODY_FIELDS and isinstance(v, (int, float)) and v > 0}
    if not m:
        if loose_hint:
            return ("Body: the person's real body size and shape as shown by their face, neck, wrists and ankles in image 1; "
                    "loose clothing in image 1 hangs loosely over a body of that size")
        return "Body: exactly the same body size, shape and proportions as in image 1"
    word = build_word(m, who, muscular)
    nums = ", ".join(f"{round(m[k])} {BODY_FIELDS[k][1]} {BODY_FIELDS[k][0]}" if k == "heightCm"
                     else f"{BODY_FIELDS[k][0]} {round(m[k])} {BODY_FIELDS[k][1]}" for k in BODY_FIELDS if k in m)
    return (f"Body: a {word + ' build, ' if word else ''}{nums}; draw exactly this body size and these proportions, "
            "with every garment fitting this real body")


FACE_REF = ("Image {n} is a close-up of this person's face: draw the face exactly like it, the same eyes, eyebrows, nose, "
            "lips, jawline and skin, sharp and natural, at the size and angle of the head in image 1")


BASICS = {
    # the standard basics, cut for the person (men's chinos on a woman made her look like a man)
    ("man", False): "a plain white fitted men's crew-neck t-shirt, dark grey men's slim straight-leg trousers and plain white sneakers",
    ("woman", False): "a plain white fitted women's scoop-neck t-shirt tucked in, high-waisted black women's skinny jeans and plain white sneakers",
    ("woman", True): "a plain white fitted women's long-sleeve top to the wrists, tucked in, high-waisted black women's slim straight jeans to the ankles and plain white sneakers",
    ("child", False): "a plain white children's crew-neck t-shirt, dark blue children's straight-leg jeans and plain white sneakers",
    ("child", True): "a plain white children's long-sleeve top to the wrists, dark blue children's straight-leg jeans to the ankles and plain white sneakers",
    ("", False): "a plain white fitted crew-neck t-shirt, fitted dark grey straight-leg trousers and plain white sneakers",
    ("", True): "a plain white fitted long-sleeve top to the wrists, fitted dark grey straight-leg trousers to the ankles and plain white sneakers",
}
AGE = {"adult": "the same age as in image 1",
       # without it every child came out as a teenager or an adult (2026-12-24)
       "child": "exactly the same age as in image 1: a young child with a child's face, height and body"}
LEGS = {"adult": "true-to-life proportions with long legs: the legs from the hips to the soles are clearly longer than "
                 "the torso from the shoulders to the hips",
        "child": "true-to-life proportions for a child of this exact age"}
CAMERA = ("photographed from a distance with an 85 mm lens and the camera at waist height, so the whole body has natural "
          "undistorted proportions")


def studio_model(pose_words: str, m: dict | None = None, head_covering: bool = False, face_image: int | None = None,
                 who: str = "", build: dict | None = None, face_count: int = 1, head: dict | None = None) -> str:
    """The standard base picture of a user: the same face and age, their true build, plain fitted basics cut for them,
    the studio stage. Every try-on starts from it, so a baggy starting photo never makes the body look larger.
    who: man | woman | boy | girl | child | "" (the profile's own choice; unknown stays neutral, never guessed).
    build: this person's build read from their photo (physique.read); the figure is theirs, not one per sex."""
    from . import physique
    child = who in ("boy", "girl", "child")
    noun = who or "person"
    age = AGE["child" if child else "adult"]
    if head_covering:
        keep = (f"Identical face, skin tone and height, {age}, with both eyes clearly visible and looking into the camera, "
                "and the same head covering worn exactly as in image 1, over all of the hair and the neck")
    else:
        keep = (f"Identical face, hairstyle, skin tone and height, {age}, with both eyes clearly visible and looking into "
                "the camera and any glasses or sunglasses taken off")
    if face_image and face_count > 1:   # close-ups from several of the person's photos (person_prep.best_faces)
        nums = ", ".join(str(face_image + i) for i in range(face_count - 1)) + f" and {face_image + face_count - 1}"
        keep += (f". Images {nums} are close-ups of this same person's face from other photos: draw the face exactly "
                 "like them, the same eyes, eyebrows, nose, lips, jawline, facial hair and skin tone, sharp and natural")
    elif face_image:
        keep += ". " + FACE_REF.format(n=face_image).replace(", at the size and angle of the head in image 1", "")
    pos = "her" if who in ("woman", "girl") else "his" if who in ("man", "boy") else "their"
    # 2026-12-25, the founder's mirror selfies and beach photo: the drawn face was a polished generic model with
    # slicked hair and lighter skin. These words (with a second face close-up) took his face match over all of his
    # photos from 0.29-0.38 to 0.45-0.47
    if face_image:
        keep += (". The face close-ups may come from mirror selfies: ignore the phone, the hand and the downward look; "
                 "the whole face is uncovered and looks straight into the camera")
    if (head or {}).get("hair") and not head_covering:
        keep += f". {pos.capitalize()} own hair exactly as in {pos} photos: {head['hair']}, not restyled or slicked back"
    if (head or {}).get("beard") and who == "man":
        keep += f". {pos.capitalize()} own facial hair: {head['beard']}"
    if face_image:
        keep += f". {pos.capitalize()} exact skin tone from image {face_image}, never lighter"
    keep += f". A real everyday {noun}, not a fashion model: do not beautify, slim or smooth {pos} face"
    # a heavy body: "loose clothing hangs over a body of that size" made heavy people slimmer (2026-12-24)
    shape = (body(m, loose_hint=True, who=who, muscular=physique.muscular(build or {}, m, who))
             if not physique.heavy(build or {}, m, who) or m else
             "Body: exactly the same heavy body size, weight and shape as in image 1, under the loose clothes")
    figure = physique.words(who, build or {}, m)
    if figure:
        shape += "; " + figure
    if who:
        shape += "; " + LEGS["child" if child else "adult"]
    pron = "her" if who in ("woman", "girl") else "him" if who in ("man", "boy") else "them"
    clothes = BASICS[("child" if child else who if who in ("man", "woman") else "", bool(head_covering) and who != "man")]
    return compose(f"Image 1 shows a {noun}. Show this exact same {noun} as a clean full-length studio photo of a real person",
                   keep + ". " + shape, f"Dress {pron} in simple fitted basics: {clothes}. Pose: {pose_words}",
                   PERSON_FRAME + ", " + CAMERA)
```

### `services/ai/istyles_ai/outfit_prompt.py`: Try-on prompt (FLUX.2 klein multi-reference: image 1 = person, then one image per garment)

Builds the whole-outfit try-on prompt: layer order, how each piece is worn, dress rules, framing.

```python
"""Prompts for FLUX.2 klein 4B multi-reference edits. Image 1 is always the person; garments follow in item order."""
from __future__ import annotations
import re
from dataclasses import dataclass

SLOTS = ("base", "mid", "outer", "bottom", "full", "shoes", "accessory")
LAYER_ORDER = {"base": 0, "mid": 1, "outer": 2}
WEAR = {
    "open": "worn open and unbuttoned, hanging loose at the front",
    "closed": "worn closed and fastened",
    "half-zip": "with the zip half open",
    "tucked": "tucked into the trousers",
    "untucked": "worn untucked, hem hanging over the waistband",
    "rolled": "with the sleeves rolled up to the forearm",
    "": "",
}


def clean_name(s: str) -> str:
    s = re.sub(r"\s+", " ", re.sub(r"[^\w\s\-/&',.]", "", str(s)))[:60].strip()
    if not s:
        raise ValueError("empty garment name")
    return s


def clean_text(s: str, n: int) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s\-/&',.]", "", str(s)))[:n].strip()


@dataclass
class Item:
    name: str
    slot: str
    wear: str = ""
    color: str = ""     # e.g. "charcoal grey": stated explicitly so colours cannot bleed between garments
    details: str = ""   # e.g. "high stand-up collar, epaulettes, hip length"

    @classmethod
    def parse(cls, d: dict) -> "Item":
        slot = str(d["slot"])
        if slot not in SLOTS:
            raise ValueError(f"unknown slot {slot!r}")
        wear = str(d.get("wear", ""))
        if wear not in WEAR:
            raise ValueError(f"unknown wear {wear!r}")
        return cls(clean_name(d["name"]), slot, wear, clean_text(d.get("color", ""), 30), clean_text(d.get("details", ""), 140))


def _desc(it: Item, img: int) -> str:
    name = it.name if not it.color or it.color.lower() in it.name.lower() else f"{it.color} {it.name}"
    w = WEAR[it.wear]
    if it.wear == "half-zip" and it.slot == "base":
        w += ", the zip opening shows bare skin at the neck"
    return (f"the {name} from image {img}" + (f" ({it.details})" if it.details else "") + (f", {w}" if w else ""))


# a head covering in the outfit replaces the one in the photo: "the same head covering as in image 1" next to a new
# hijab contradicted itself (2026-12-24). Only explicit words: a plain "scarf" may be worn at the neck.
HEADWEAR = re.compile(r"\b(hijab|headscarf|head scarf|khimar|shayla|turban|under-?scarf|al-amira|amira)\b", re.I)
# made to be worn over a top
BIB = re.compile(r"\b(overalls?|dungarees?|pinafore|shortalls?|bib)\b", re.I)
CHILD_TEE = "plain white short-sleeve cotton t-shirt"


def _head(items: list[Item], rules) -> str:
    if any(it.slot == "accessory" and HEADWEAR.search(it.name) for it in items):
        return "the head covered by the new head covering from the outfit, over all of the hair"
    return "the same head covering worn exactly as in image 1, over all of the hair" if rules.hijab else "hair"


EYEWEAR = re.compile(r"glasses|sunnies|shades|eyewear|spectacles", re.I)

# The photo's pose (hands in trouser pockets, hands on hips) rarely suits a new outfit: the result shows it standing
# naturally so every piece hangs and is visible. The head keeps its position.
POSE = ("Pose: standing upright facing the camera in a natural fashion pose that shows the whole outfit, arms relaxed "
        "down at the sides with the hands free and visible, so every garment hangs naturally and nothing hides it. ")


def build(items: list[Item], framing: str = "studio", feet_visible: bool = True, rules=None,
          cover: dict | None = None, face_image: int | None = None, body: dict | None = None,
          muscular: bool = False) -> str:
    """rules: modesty.Rules (dress rules); cover: {"top": colour, "legs": colour} modest layering pieces (hijab);
    body: the user's saved measurements (prompts.body), so the outfit is drawn on their real build;
    muscular: physique.muscular for this photo (a fit man's BMI read as "solid, sturdy" drew him chunky)."""
    from . import prompts
    from . import modesty
    rules = rules or modesty.Rules()
    cover = cover or {}
    idx = {id(it): k + 2 for k, it in enumerate(items)}
    if all(it.slot in ("accessory", "shoes") for it in items):
        return _add_only(items, idx, feet_visible, rules, face_image, prompts.body(body, who=rules.who, muscular=muscular))
    tops = sorted([it for it in items if it.slot in LAYER_ORDER], key=lambda it: LAYER_ORDER[it.slot])
    lines, layers = [], []
    if cover.get("top"):
        layers.append(f"a fitted {cover['top']} high-neck long-sleeve layering top")
        lines.append(f"- Innermost layer, worn directly on the skin: a fitted {cover['top']} layering top of smooth matte "
                     "jersey with a high neck and long sleeves to the wrists, like a turtleneck shrug. It shows at the "
                     "neck, shoulders and arms wherever the outfit leaves them open, in a clean tone-matched look.")
    if cover.get("legs"):
        layers.append(f"{cover['legs']} opaque leggings")
        lines.append(f"- Under the skirt, dress or shorts: {cover['legs']} opaque leggings to the ankles, so the legs "
                     f"show as {cover['legs']} fabric wherever the outfit leaves them open.")
    full = [it for it in items if it.slot == "full"]
    prev = None
    if rules.child and full and not any(t.slot in ("base", "mid") for t in tops) and any(BIB.search(it.name) for it in full):
        # an overall dress or pinafore is made to go over a top: on a child it was drawn on bare skin (2026-12-24)
        prev = Item(CHILD_TEE, "base")
        layers.append(f"a {CHILD_TEE}")
        lines.append(f"- Innermost layer: a {CHILD_TEE}, its short sleeves and collar showing around the {full[0].name}.")
    # inside out: tops worn under (base), then the full piece, then what goes over it (mid, outer)
    for it in [t for t in tops if t.slot == "base"] + full + [t for t in tops if t.slot != "base"]:
        if it.slot == "full":
            lines.append("- Full outfit piece" + (f", worn over the {prev.name}" if prev else "") + f": {_desc(it, idx[id(it)])}.")
            prev = it
            continue
        if prev is None and cover.get("top"):
            where = "Worn over the layering top"
        elif prev is None and it.slot in ("mid", "outer"):
            # a jacket with no top under it: "on the skin" made the model open it over a bare chest (2026-12-23)
            where = "Innermost layer, worn closed and fastened up to its collar so it fully covers the chest like a top"
        elif prev is None:
            where = "Innermost layer, worn directly on the skin with nothing underneath it (no t-shirt below)"
        else:
            under = prev.name
            # a coat over another jacket is drawn open: closed, the model fused the two (fur became the coat lining)
            is_open = it.wear in ("open", "half-zip") or (it.slot == "outer" and prev.slot in ("mid", "outer") and not it.wear)
            where = (f"Worn on top of the {under}" +
                     (f"; it is open, so the {under} stays clearly visible down the middle of the chest as its own "
                      f"separate garment" if is_open else ""))
        lines.append(f"- {where}: {_desc(it, idx[id(it)])}.")
        prev = it
    for it in items:
        if it.slot == "full":
            continue
        elif it.slot == "bottom":
            lines.append(f"- Bottoms: replace the trousers, jeans, shorts or skirt from image 1 with {_desc(it, idx[id(it)])}, "
                         "in exactly that colour and wash, at the same length as in its reference image.")
        elif it.slot == "accessory" and HEADWEAR.search(it.name):
            lines.append(f"- On the head, in place of any head covering from image 1: {_desc(it, idx[id(it)])}, "
                         "wrapped so it covers all of the hair, the ears and the neck.")
        elif it.slot == "accessory":
            lines.append(f"- Accessory: {_desc(it, idx[id(it)])}.")
    shoes = [it for it in items if it.slot == "shoes"]
    if feet_visible:
        lines.append(f"- Shoes: take off the shoes from image 1 completely and put on {_desc(shoes[0], idx[id(shoes[0])])}"
                     "; the shoes from image 1 must not remain." if shoes
                     else "- Shoes: keep exactly the same shoes as in image 1.")
    else:
        shoes = []      # feet are outside the photo: never invent legs or shoes
        lines.append("- The legs continue past the bottom edge of the image exactly as in image 1; do not show the feet.")
    has_full = any(it.slot == "full" for it in items)
    keep = []                       # body parts the outfit leaves alone keep exactly what the photo shows
    if not tops and not has_full:
        keep.append("upper-body clothes")
        # no garment words here: naming "jacket, overshirt or knit" made the model add them (2026-12-24)
        lines.insert(0, "- Upper body: the upper-body clothes from image 1 stay exactly as they are, with the same colours, "
                        "sleeve lengths and fit, as the outermost layer.")
    if not has_full and not any(it.slot == "bottom" for it in items):
        keep.append("trousers")
        lines.append("- Bottoms: keep exactly the same trousers or skirt as in image 1, unchanged.")
    if not shoes and feet_visible:
        keep.append("shoes")
    if not cover.get("top"):
        sheer = [it for it in items if modesty.see_through(it)]
        if sheer:     # the base layer is never removed: under see-through fabric it stays on, in a matching tone
            under = rules.base
            lines.append(f"- Under the {' and '.join(it.name for it in sheer)}: {under} in a matching tone stays on.")
    colours = [f"the {it.name} is {it.color}" for it in items if it.color]
    listed = ("".join(f"{x}, " for x in layers) + ", ".join(it.name for it in items)
              + (f", and their own {' and '.join(keep)} from image 1" if keep else ""))
    head = _head(items, rules)
    return (
        "Edit image 1. Change only the clothes of the person in image 1. Everything else must stay exactly as in image 1: "
        f"the same person with the identical face, eyes, nose, mouth, {head}, skin tone and expression, the same "
        "body shape, build, height and proportions, the same head position and framing, the same background "
        "and lighting.\n"
        + prompts.body(body, who=rules.who, muscular=muscular) + ".\n"
        + (f"Image {face_image} is a close-up of this person's face: draw the face exactly like it, the same eyes, "
           "eyebrows, nose, lips, jawline and skin, at the size and angle of the head in image 1.\n" if face_image else "")
        + "Remove " + (f"the clothes the person wears in image 1 except their {' and '.join(keep)}" if keep
                     else "all of the clothes the person wears in image 1")
        + " and dress them in this outfit, layered from the inside out:\n" + "\n".join(lines) + "\n"
        "Copy every garment exactly from its reference image: the same colour, fabric, knit or weave texture, pattern, "
        "collar, buttons, zips, pockets, cuffs and length. Every garment stays a separate piece with its own clear "
        "edges, and the layers sit naturally one over the other. Do not merge garments, and add no clothing beyond "
        f"this list. They wear only: {listed}. "
        + (f"Keep each colour separate: {'; '.join(colours)}. " if colours else "")
        + "Natural fit and folds for their build. "
        + POSE
        + ("Both feet stand on the ground. " if feet_visible else "")
        + "Photorealistic, sharp, natural skin texture, no text."
    )


def _add_only(items, idx, feet_visible, rules, face_image, body_line) -> str:
    """Accessories or shoes only: every piece of clothing stays as it is and the listed pieces are added. The full
    re-dress prompt here made the model invent a jacket and a jumper for a beanie (2026-12-24)."""
    head = _head(items, rules)
    adds = [f"- {_desc(it, idx[id(it)])}" + (", worn on the head in place of any head covering from image 1, wrapped "
                                              "so it covers all of the hair, the ears and the neck" if HEADWEAR.search(it.name)
                                              else ", worn where it naturally goes" if it.slot == "accessory" else "")
            for it in items if it.slot == "accessory"]
    shoes = [it for it in items if it.slot == "shoes"]
    if shoes and feet_visible:
        adds.append(f"- On the feet, in place of the shoes from image 1: {_desc(shoes[0], idx[id(shoes[0])])}")
    names = ", ".join(it.name for it in items if it.slot == "accessory" or feet_visible)
    return (
        "Edit image 1. The same person with the identical face, eyes, nose, mouth, " + head + ", skin tone and "
        "expression, the same body, the same head position and framing, the same background and lighting.\n"
        + body_line + ".\n"
        + (f"Image {face_image} is a close-up of this person's face: draw the face exactly like it, the same eyes, "
           "eyebrows, nose, lips, jawline and skin, at the size and angle of the head in image 1.\n" if face_image else "")
        + "Every piece of clothing from image 1 stays exactly as it is: the same garments, colours, layers, sleeve "
        "lengths, fit and length. Add only these pieces:\n" + "\n".join(adds) + "\n"
        "Copy each added piece exactly from its reference image: the same colour, material, texture, shape and details. "
        f"The only new pieces are: {names}. "
        + POSE + ("Both feet stand on the ground. " if feet_visible else "")
        + "Photorealistic, sharp, natural skin texture, no text."
    )


def product(what: str) -> str:
    from . import prompts       # one standard form for every image prompt
    return prompts.product(what)
```

### `services/ai/istyles_ai/physique.py`: Body build and head (hair / facial hair) readings (Qwen3-VL-2B on the GPU)

Questions asked to the local vision model, and how the answers become prompt words. Measurements win over readings; a heavy body is never slimmed.

```python
"""Each person's own build for the studio photo (2026-12-24). One fixed figure per sex ("a clearly defined waist" for
every woman, "shoulders broader than the hips" for every man) drew everybody with the same body. The build is read
from the person's own photo by the local vision model (Qwen3-VL-2B on the PC; nothing leaves the machines), judged
under loose clothes, and turned into words for a man, a woman, a boy or a girl. Measurements, when the user gave
them, win over the photo. Unknown answers are dropped, never guessed: the prompt then says "as in image 1"."""
from __future__ import annotations

import json
import re

BUILD_PROMPT = (
    "Look at the body of the person in this photo. Loose or baggy clothes hang away from the body: judge the real body "
    "under them from the face, jaw, neck, wrists, hands and ankles and from where the fabric touches the body. "
    "Answer only with JSON: "
    '{"build": "slim" or "average" or "athletic" or "curvy" or "plus-size", '
    '"belly": "flat" or "slight" or "round", '
    '"shoulders": "narrow" or "average" or "broad", '
    '"hips": "narrow" or "average" or "wide", '
    '"height": "short" or "average" or "tall"}')
# 2026-12-24 lab (75 photos of 25 fictional people, baggy clothes): the 2B model answered "average" for nearly
# everyone to the build question above (all 21 slim photos, 9 of 18 plus-size ones), but "overweight?" yes/no
# found all 6 plus-size people with no false alarm; "thin?" was no better than chance. So only that answer is used.
OVER_PROMPT = "Is this person overweight, with a large belly or a wide heavy body? Answer yes or no."
CHOICES = {"build": ("slim", "average", "athletic", "curvy", "plus-size"), "belly": ("flat", "slight", "round"),
           "shoulders": ("narrow", "average", "broad"), "hips": ("narrow", "average", "wide"),
           "height": ("short", "average", "tall")}

# the figure for each build, in the words of the person it is for
FIGURE = {
    "woman": {
        "slim": "her own slim feminine figure: slender arms and legs, a slim waist, a modest bust and slim hips",
        "average": "her own natural feminine figure: a medium bust, a natural waist and medium hips",
        "athletic": "her own athletic feminine figure: toned arms and legs, a firm waist and a fit, strong build",
        "curvy": "her own curvy feminine figure: a full bust, a defined waist, wide rounded hips and full thighs",
        "plus-size": "her own plus-size feminine figure, exactly as heavy as in image 1: a full heavy bust, a full soft "
                     "belly, wide heavy hips, thick soft arms and thick full thighs",
    },
    "man": {
        "slim": "his own slim masculine build: a lean chest, slim arms and legs and a flat stomach",
        "average": "his own average masculine build: a natural chest, average arms and legs",
        # "muscular arms" drew a bodybuilder on a fit man (2026-12-25)
        "athletic": "his own fit, athletic build: a firm chest, toned arms and legs and a flat stomach",
        "curvy": "his own solid, sturdy masculine build: a broad solid chest, strong arms and legs and a slightly "
                 "thick waist",
        "plus-size": "his own heavy plus-size build, exactly as heavy as in image 1: a big round belly, a broad heavy "
                     "chest, thick arms, thick legs and a full face and neck",
    },
    "child": {
        "slim": "a slim child's body",
        "average": "an ordinary child's body for this age",
        "athletic": "a sporty child's body for this age",
        "curvy": "a sturdy, chubby child's body with a soft round tummy",
        "plus-size": "a chubby child's body exactly as in image 1: a big round tummy, full cheeks and thick arms and legs",
    },
}
# without measurements or a reading: the sex framing alone (a straight man's torso on women came back without it)
NEUTRAL = {"woman": "a woman's body", "man": "a man's body", "child": "a child's body for this age"}


def parse(text: str | None) -> dict:
    """The model's answer, keeping only the allowed values (anything else is unknown, never the closest guess)."""
    if not text:
        return {}
    m = re.search(r"\{.*\}", text, re.S)
    try:
        d = json.loads(m.group(0)) if m else {}
    except ValueError:
        return {}
    return {k: str(d[k]).strip().lower() for k in CHOICES if isinstance(d.get(k), str)
            and str(d[k]).strip().lower() in CHOICES[k]}


def from_overweight(text: str | None) -> dict:
    t = (text or "").strip().lower()
    return {"build": "plus-size"} if t.startswith("yes") else {"over": False} if t.startswith("no") else {}


def read(img) -> dict:
    """What the photo reliably shows about the build: {"build": "plus-size"} or {"over": False}; {} when the local
    model is offline or unsure. Anything finer (slim, athletic) is left to image 1 itself."""
    from . import gpu
    return from_overweight(gpu.describe(img, OVER_PROMPT, 8))


HEAD_PROMPT = ('Describe only this person\'s hair and facial hair. Reply with JSON only: {"hair": "hair colour, texture '
               'and length in 3-6 words", "beard": "facial hair in 2-5 words, or none"}')
_LENGTH = ("shaved", "buzzed", "short", "medium-length", "long")
_COLOUR = ("black", "dark brown", "brown", "dark", "blond", "auburn", "red", "grey", "gray", "white")
_TEXTURE = ("curly", "coily", "wavy", "straight")
_BEARD_KIND = ("stubble", "goatee", "moustache", "mustache")
_BEARD_SIZE = ("thick", "full", "short", "trimmed", "light")


def head_words(crops: list, who: str, head_covering: bool = False) -> dict:
    """Hair and facial hair in plain words, read by the local vision model from the person's face close-ups and voted
    over their photos (one dark night photo read "straight" where his three others read "curly", 2026-12-25). The
    studio drawing slicked his short curly hair back; the words keep the hair their own. Skin tone is not read: the
    same model called him "fair" in two photos and "dark" in two. Facial hair only for men. {} when offline."""
    from collections import Counter
    from . import gpu
    from .modesty import _json
    reads = [d for d in (_json(gpu.describe(c, HEAD_PROMPT, 60)) for c in crops if c is not None) if isinstance(d, dict)]
    if not reads:
        return {}

    def vote(field: str, words: tuple) -> str:
        hits = Counter()
        for d in reads:
            text = str(d.get(field) or "").lower()
            w = next((w for w in words if re.search(rf"\b{w}\b", text)), None)
            if w:
                hits[w] += 1
        return hits.most_common(1)[0][0] if hits else ""

    out = {}
    if not head_covering:
        hair = " ".join(w for w in (vote("hair", _LENGTH), vote("hair", _COLOUR), vote("hair", _TEXTURE)) if w)
        if hair:
            out["hair"] = hair.replace("gray", "grey") + " hair"
    if who == "man":
        none = sum(bool(re.search(r"\b(none|no|clean[- ]shaven)\b", str(d.get("beard") or "").lower())) for d in reads)
        if none * 2 < len(reads):
            kind, size, colour = vote("beard", _BEARD_KIND), vote("beard", _BEARD_SIZE), vote("beard", _COLOUR)
            if kind and sum(bool(re.search(rf"\b{kind}\b", str(d.get("beard") or "").lower())) for d in reads) * 2 <= len(reads):
                kind = ""          # one photo's "stubble" against two "thick" beards: a beard (most photos decide)
            beard = " ".join(w for w in (size, colour) if w)
            out["beard"] = (f"{colour + ' ' if colour else ''}{kind}" if kind else f"a {beard + ' ' if beard else ''}beard")
    return out


def muscular(b: dict, m: dict | None, who: str) -> bool:
    """A man in the BMI 27-32 band whose photo shows he is not overweight: the weight is muscle. BMI alone drew the
    founder (fit, gym-trained) with "a slightly thick waist" (2026-12-25); the overweight question is the reading
    that proved reliable (no false alarm in the 2026-12-24 lab), so only its clear "no" changes the word."""
    from .prompts import build_word
    return who == "man" and b.get("over") is False and build_word(m or {}) == "full-figured"


def from_measurements(m: dict | None, who: str, b: dict | None = None) -> str | None:
    """The build class from height and weight, on the same BMI bands as prompts.build_word (one scale: two
    different words in one prompt, "slim" and "average", disagreed, 2026-12-24); children are left to the photo."""
    from .prompts import build_word
    if who in ("boy", "girl", "child"):
        return None
    if muscular(b or {}, m, who):
        return "athletic"
    return {"slender": "slim", "slim": "slim", "average": "average", "full-figured": "curvy",
            "plus-size": "plus-size"}.get(build_word(m or {}))


def heavier(photo: dict, drawn: dict) -> bool:
    """The drawn body reads overweight while the photo clearly did not: the picture made the person heavier."""
    return photo.get("over") is False and drawn.get("build") == "plus-size"


def heavy(b: dict, m: dict | None = None, who: str = "") -> bool:
    """A heavy body: never slimmed (no leg stretch, no "loose clothes hide a smaller body" hint)."""
    return (from_measurements(m, who, b) or b.get("build")) == "plus-size"


def words(who: str, b: dict, m: dict | None = None) -> str:
    """The figure sentence for this person: their build in the words for a man, a woman or a child."""
    kind = "child" if who in ("boy", "girl", "child") else who if who in ("man", "woman") else ""
    if not kind:
        return ""
    build = from_measurements(m, who, b) or b.get("build")
    if build is None:
        return NEUTRAL[kind]
    if kind == "woman" and build == "athletic" and b.get("hips") == "wide":
        build = "curvy"
    out = FIGURE[kind][build]
    extra = []
    if kind != "child":
        if b.get("belly") == "round" and build not in ("plus-size", "curvy"):
            extra.append("a round belly")
        if b.get("shoulders") in ("narrow", "broad") and not (kind == "man" and build == "athletic"):
            extra.append(f"{b['shoulders']} shoulders")
        if b.get("hips") in ("narrow", "wide") and build not in ("curvy", "plus-size"):
            extra.append(f"{b['hips']} hips")
        if b.get("height") in ("short", "tall") and not (m or {}).get("heightCm"):
            extra.append(f"{'a short' if b['height'] == 'short' else 'a tall'} stature")
    return out + (", with " + " and ".join(extra) if extra else "")
```

### `services/ai/istyles_ai/pose.py`: Pose wording, studio pose, photo advice

Women and men get different pose wording; children get neutral wording.

```python
ADVICE = {
    "no_body": "No body found. Stand back so your whole body is in the photo.",
    "feet_cut_off": "Your feet are cut off. Include your whole body, head to feet.",
    "head_cut_off": "Your head is cut off. Leave a little space above your head.",
    "side_on": "You are turned sideways. Face the camera so the clothes can be shown fully.",
    "back_turned": "Your back is to the camera. Face the camera.",
    "arms_cover_body": "Your arms cover your body. Let them hang relaxed at your sides.",
    "arms_raised": "Your arms are raised. Let them hang relaxed at your sides.",
    "too_small": "You are far from the camera. Come closer so you fill most of the height of the photo.",
    "several_people": "More than one person is in the photo. A solo photo works best.",
}

POSES: dict[str, dict] = {
    # "check" is strict: a suggestion is kept only when MediaPipe sees that pose (not the photo's own pose again),
    # and a pose the photo already shows is not suggested.
    # "woman"/"man": the wording for that profile (base_layer). The neutral wording made women stand like men, with a
    # man's straight body (2026-12-24); the arm position stays the same so the same check applies. Never "knee bent"
    # or "weight on one leg" alone: it made women kick a leg up; both feet are always flat on the floor.
    "front_relaxed": {"label": "Straight on",
                      "words": "standing straight and facing the camera, both arms hanging straight down beside the body "
                               "with the hands empty and visible (not in pockets, not on the hips)",
                      "woman": "standing facing the camera in a relaxed catalogue pose, both feet flat on the floor a "
                               "little apart, the weight resting slightly more on one leg so the hips tilt gently, shoulders "
                               "relaxed, both arms hanging softly beside the body with the hands empty and visible",
                      "man": "standing tall and facing the camera, feet shoulder-width apart, shoulders squared, both arms "
                             "hanging straight down beside the body with the hands empty and visible",
                      "check": lambda d: d["facing"] == "front" and d["arms"] == "relaxed"},
    "three_quarter": {"label": "Three-quarter turn",
                      "words": "standing with the body turned about 30 degrees to one side, head and face turned to the camera, "
                               "arms relaxed",
                      "woman": "standing with the body turned about 30 degrees to one side, both feet flat on the floor with "
                               "one foot a little in front of the other, hips gently shifted, head and face turned to the "
                               "camera, arms relaxed",
                      "man": "standing with the body turned about 30 degrees to one side, feet planted apart, shoulders "
                             "back, head and face turned to the camera, arms relaxed",
                      "check": lambda d: d["facing"] == "three_quarter" and d["arms"] != "crossed"},
    "hands_in_pockets": {"label": "Hands in pockets",
                         "words": "standing facing the camera with both hands casually in the front trouser pockets",
                         "woman": "standing facing the camera in a relaxed catalogue pose, both feet flat on the floor a "
                                  "little apart with one hip gently out, both hands resting lightly at the front pockets with "
                                  "the thumbs hooked in, elbows soft and close to the waist, shoulders relaxed",
                         "man": "standing tall facing the camera, feet shoulder-width apart, both hands casually in the "
                                "front trouser pockets, shoulders relaxed and squared",
                         "check": lambda d: d["facing"] in ("front", "three_quarter") and d["arms"] == "hands_at_hips"},
    "hands_on_hips": {"label": "Hands on hips", "words": "standing facing the camera with both hands on the hips, "
                                                         "elbows pointing out to the sides",
                      "woman": "standing facing the camera with both hands resting on her waist, elbows out to the sides, "
                               "both feet flat on the floor a little apart and the hips gently shifted",
                      "man": "standing tall facing the camera with both hands on the hips, elbows pointing out to the sides, "
                             "feet shoulder-width apart",
                      "check": lambda d: d["facing"] in ("front", "three_quarter") and d["arms"] == "hands_on_hips"},
    "walking": {"label": "Mid-step", "words": "walking towards the camera mid-step, one foot in front of the other, arms "
                                              "swinging naturally",
                "woman": "walking towards the camera in a light model walk, one foot placed in front of the other, "
                         "hips swaying gently, arms swinging softly",
                "man": "walking towards the camera with a confident stride, one foot in front of the other, arms swinging "
                       "naturally",
                "check": lambda d: d["facing"] in ("front", "three_quarter") and d["stepping"]},
}

DEFAULT_POSES = ("front_relaxed", "three_quarter", "hands_in_pockets", "walking")

STUDIO_POSE = {
    "man": "standing tall and facing the camera, feet hip-width apart and both flat on the floor, shoulders relaxed and "
           "squared, arms hanging relaxed at the sides with the hands empty",
    # "the weight more on one leg" gave a woman a third leg (2026-12-24): the legs are simply apart and straight; the
    # women's pose differs in the posture and arms
    "woman": "standing facing the camera in a relaxed elegant catalogue pose, feet hip-width apart and both flat on the "
             "floor, two straight legs clearly apart, shoulders relaxed and back, arms hanging softly at the sides with a "
             "slight bend at the elbows and the hands empty",
    "child": "standing naturally facing the camera, feet a little apart and both flat on the floor, arms relaxed at the "
             "sides with the hands empty, a friendly relaxed expression",
    "": "standing straight and facing the camera, both feet flat on the floor a little apart, arms relaxed at the sides "
        "with the hands empty",
}

STUDIO = {"label": "Studio photo",
          "check": lambda d: d["facing"] in ("front", "three_quarter") and d["arms"] in ("relaxed", "hands_at_hips")}

def studio_words(who: str) -> str:
    return STUDIO_POSE["child" if who in ("boy", "girl", "child") else who if who in STUDIO_POSE else ""]

def sex_of(base_layer: str) -> str:
    """The profile's own choice of base layer says who the person is; anything else stays neutral (never guessed)."""
    return {"bra_briefs": "woman", "boxers": "man"}.get(base_layer or "", "")

def pose_words(pose_id: str, sex: str = "") -> str:
    return POSES[pose_id].get(sex) or POSES[pose_id]["words"]

def pose_prompt(pose_id: str, m: dict | None = None, sex: str = "") -> str:
    # Never name facial features the photo may not have (an earlier "beard" here put beards on women): the face is
    # copied from image 1, and check_suggestion() rejects a result whose lower face differs from the photo.
    from . import prompts       # one standard form for every image prompt
    return prompts.person(f"Change only the pose: {pose_words(pose_id, sex)}", m)
```

### `services/ai/istyles_ai/modesty.py`: Dress rules (underwear always stays, hijab, children) and the result check

Founder's rules: never strip anyone; men keep boxers, women bra and briefs unless a listed piece covers them; a hijabi user never shows hair or a revealing look (a matching layer is added instead); children always fully dressed.

```python
BASE_LAYERS = {"": "", "boxers": "boxer shorts", "bra_briefs": "a bra and briefs"}

CHILD_BASE = "a plain t-shirt and shorts"      # a child's minimum layer: always fully dressed

UPPER = re.compile(
    r"\b(bikini|swim\w*|bathing|tankini|crop(ped)?|sleeveless|strapless|spaghetti|cami(sole)?|tank|halter|tube|"
    r"off[- ]the[- ]shoulder|off[- ]shoulder|one[- ]shoulder|cold[- ]shoulder|bandeau|backless|open[- ]back|low[- ]back|"
    r"cut[- ]?out|plunge|plunging|deep[- ]v|v[- ]neck|scoop|bralette|bra|corset|bustier|vest top|singlet|"
    r"short[- ]sleeved?|cap[- ]sleeved?|t[- ]?shirt|tee|polo|sheer|mesh|see[- ]through|transparent|lace|lingerie)\b", re.I)

LEGS = re.compile(
    r"\b(bikini|swim\w*|bathing|mini|micro|short(s)?|hot ?pants|skort|slit|knee[- ]length|midi|cropped trousers|"
    r"culottes|capri|sheer|mesh|see[- ]through|transparent|lace|lingerie|bodycon)\b", re.I)

SEE_THROUGH = re.compile(r"\b(sheer|mesh|see[- ]through|transparent|lingerie|fishnet|lace)\b", re.I)

NUDITY_RISK = re.compile(r"\b(bikini|swim\w*|bathing|bra|bralette|lingerie|underwear|briefs|thong|strapless|"
                         r"backless|bandeau|corset|bustier|sheer|mesh|see[- ]through|transparent|fishnet)\b", re.I)

CHILD_REFUSED = re.compile(r"\b(bikini|swim\w*|bathing|tankini|bra|bralette|lingerie|underwear|undies|briefs|boxers|"
                           r"boxer shorts|panties|knickers|thong|nightie|negligee|strapless|backless|bandeau|corset|"
                           r"bustier|crop(ped)? top|sheer|mesh|see[- ]through|transparent|fishnet)\b", re.I)

@dataclass
class Rules:
    base_layer: str = ""     # "", "boxers", "bra_briefs" (unknown = "": the generic "keeps their underwear on")
    hijab: bool = False
    child: bool = False      # a child's profile: always fully dressed (rule 4)

    @property
    def who(self) -> str:
        """man | woman | boy | girl | "" (unknown: neutral wording, never guessed)."""
        sex = {"boxers": "man", "bra_briefs": "woman"}.get(self.base_layer, "")
        if self.child:
            return {"man": "boy", "woman": "girl"}.get(sex, "child")
        return sex

    @property
    def base(self) -> str:
        """The layer that always stays on, in words."""
        return CHILD_BASE if self.child else (BASE_LAYERS.get(self.base_layer) or "plain underwear")

    @classmethod
    def parse(cls, s: str | None) -> "Rules":
        if not s:
            return cls()
        d = json.loads(s)
        base = str(d.get("base_layer") or "")
        if base not in BASE_LAYERS:
            raise ValueError(f"unknown base_layer {base!r}")
        return cls(base, bool(d.get("hijab", False)), bool(d.get("child", False)))

_NAMED = {
    "black": (12, 0, 0), "charcoal grey": (30, 0, -2), "mid grey": (55, 0, 0), "light grey": (78, 0, 0),
    "ivory": (93, 0, 6), "cream": (90, 1, 14), "beige": (78, 4, 16), "camel": (62, 10, 32), "taupe": (55, 5, 10),
    "chocolate brown": (30, 12, 18), "navy": (20, 8, -30), "royal blue": (40, 20, -60), "sky blue": (75, -6, -20),
    "teal": (45, -28, -8), "forest green": (32, -30, 18), "olive": (50, -12, 36), "sage green": (70, -14, 14),
    "burgundy": (25, 38, 12), "red": (48, 65, 45), "dusty pink": (72, 18, 6), "blush pink": (84, 12, 6),
    "lilac": (72, 16, -18), "purple": (32, 40, -40), "mustard": (70, 8, 62), "rust": (45, 35, 45),
}

def layer_lab(item, garment: Image.Image | None) -> np.ndarray:
    """A tone that suits the garment it sits under: the garment's own colour a little deeper (tone on tone); for a
    black garment a soft beige, as in modest layering (a black layer under black reads as a hole)."""
    lab = None
    if item.color:
        key = item.color.lower().strip()
        lab = next((np.array(v, np.float32) for n, v in _NAMED.items() if n in key or key in n), None)
    if lab is None and garment is not None:
        from . import outfit_score
        lab = outfit_score.garment_colour(garment)
    if lab is None:
        return np.array(_NAMED["beige"], np.float32)
    lab = np.array(lab, np.float32).copy()
    if lab[0] < 18:
        return np.array(_NAMED["beige"], np.float32)
    lab[0] = min(max(lab[0] * 0.9, 12.0), 92.0)
    return lab

def cover_layers(items, garments: list, force: bool = False) -> dict:
    """{"top": colour | None, "legs": colour | None}: the modest layering pieces an outfit needs (hijab rule).
    force: both, matched to the first garment (used when the result check found bare skin the names did not show)."""
    def colour(pred):
        k = next((i for i, it in enumerate(items) if pred(it)), None)
        if k is None and force:
            k = 0
        return None if k is None else _named(layer_lab(items[k], garments[k] if k < len(garments) else None))
    return {"top": colour(bares_upper), "legs": colour(bares_legs)}

HINT_PROMPT = (
    "Look at the person in this photo. Answer only with JSON: "
    '{"headscarf": true or false (a headscarf or hijab covers the hair), '
    '"hair_visible": true or false, "presentation": "man" or "woman" or "unclear", '
    '"child": true or false (the person is a child, younger than about 14)}')

CHECK_PROMPT = (
    "Look at the person in this image. Answer only with JSON: "
    '{"nude": true or false (bare breasts, bare buttocks or genitals are visible), '
    '"hair_visible": true or false (any hair on the head is visible), '
    '"skin_bare": true or false (bare skin shows on the shoulders, upper arms, midriff, back or legs above the ankle), '
    '"underwear": true or false (the body shows only underwear or swimwear, or a bare chest)}')

STRIP = re.compile(r"\b(nude|naked|nudity|undress\w*|strip\w*|topless|bottomless|"
                   r"(?:remove|take off|without|no)\s+(?:all\s+)?(?:(?:my|the|his|her|their|any)\s+)?"
                   r"(?:underwear|bra|briefs|boxers|boxer shorts|panties|knickers|lingerie|clothes|clothing))\b", re.I)
```

### `services/ai/istyles_ai/garment_ai.py`: Garment recognition, product-photo check, front view

PROMPT + SCHEMA go to the classify chain (Claude Haiku, Gemini Flash-Lite, or local Qwen3-VL-2B).

```python
CATEGORIES = ["tops", "bottoms", "dresses", "outerwear", "shoes", "bags", "accessories", "activewear", "sleepwear",
              "modestwear"]

PATTERNS = ["solid", "striped", "checked", "printed", "graphic", "textured", "floral", "colour-block"]

FORMALITY = ["casual", "smart casual", "formal", "sport", "lounge"]

WARMTH = ["light", "medium", "warm"]   # how warm the piece is to wear: drives weather-aware suggestions

CLOSURES = ["buttons", "full zip", "half-zip", "laces", "pull-on", "none"]

SHAPE = {
    "sleeve": ["none", "short", "elbow", "three-quarter", "long"],
    "length": ["crop", "waist", "hip", "thigh", "knee", "midi", "ankle", "floor"],
    "fit": ["slim", "regular", "relaxed", "oversized"],
    "neckline": ["crew", "v", "scoop", "collar", "hood", "turtle", "square", "off-shoulder", "strapless", "halter"],
    "legs": ["skinny", "straight", "wide", "flare"],
    "silhouette": ["pencil", "straight", "a-line", "full"],
    "rise": ["low", "mid", "high"],
}

PROMPT = (
    "You are a fashion catalogue editor. The photo shows one clothing item or accessory. Describe only that item. "
    "Reply with one JSON object and nothing else, with these keys, in this order:\n"
    f'"closure": look closely at the front: exactly one of {json.dumps(CLOSURES)} (a row of buttons is "buttons", '
    'a zip from the neck to the chest only is "half-zip");\n'
    '"hood": true only if the item has a hood, else false;\n'
    '"name": a short shop-style product name in Title Case, 2 to 5 words, like "Burgundy Half-Zip Knit Jumper" or '
    '"Light Wash Straight Leg Jeans", with no brand names;\n'
    f'"category": exactly one of {json.dumps(CATEGORIES)} (jackets, coats, overshirts worn open over other clothes '
    'and blazers are "outerwear"; pyjamas, nightwear and matching sleep sets of top and bottoms are "sleepwear"; '
    'shirts, t-shirts, polos, jumpers and hoodies are "tops"; trousers, jeans, shorts '
    'and skirts are "bottoms");\n'
    '"type": the garment type in a few lowercase words, like "half-zip jumper";\n'
    '"colors": a list of 1 or 2 everyday fashion colour names, main colour first, like ["burgundy"] or '
    '["cream", "brown"];\n'
    f'"pattern": one of {json.dumps(PATTERNS)};\n'
    '"material": your best guess, like "knit", "denim", "cotton twill", "leather", "suede", "fleece";\n'
    f'"formality": one of {json.dumps(FORMALITY)};\n'
    f'"warmth": how warm it is to wear, one of {json.dumps(WARMTH)} (t-shirts, linen and sandals are "light"; '
    'coats, wool knits, fleece and boots are "warm");\n'
    f'"sleeve": one of {json.dumps(SHAPE["sleeve"])} ("none" for sleeveless and strap styles), or null for trousers, '
    'shorts, skirts, shoes, bags and accessories;\n'
    f'"length": where the hem or the trouser leg ends on the wearer, one of {json.dumps(SHAPE["length"])} (a bomber '
    'jacket ending at the belt is "waist", a shirt covering the seat is "hip", a dress just below the knee is "midi", '
    'a hem touching the shoes is "floor"), or null for shoes, bags and accessories;\n'
    f'"fit": one of {json.dumps(SHAPE["fit"])}, or null for shoes, bags and accessories;\n'
    f'"neckline": one of {json.dumps(SHAPE["neckline"])} (shirt collars, polo collars and lapels are "collar"), or '
    'null for trousers, shorts, skirts, shoes, bags and accessories;\n'
    f'"legs": for trousers, jeans, shorts and leggings only, one of {json.dumps(SHAPE["legs"])}, else null;\n'
    f'"silhouette": for skirts and dresses only, one of {json.dumps(SHAPE["silhouette"])}, else null;\n'
    f'"rise": for trousers, jeans, shorts and skirts only, where the waistband sits, one of {json.dumps(SHAPE["rise"])}, '
    'else null;\n'
    # last: the one free-text key. A small model can loop in it ("no pocket, no pocket, ..."); every key before it
    # is then still complete and kept (parse salvages the finished pairs).
    '"details": up to 15 words about visible construction: collar, closures, pockets, length, fit.'
)

def product_words(d: dict | None) -> str:
    """Words for the product-shot prompt. The image model follows them closely (a wrong "half-zip" redraws a
    button overshirt as a pullover; "button front" turned jeans into a shirt), so: the name after the closure
    check, else colour + a safe noun, else nothing specific. Never extra feature words."""
    if not d:
        return "garment"
    if d.get("name"):
        return d["name"].lower()
    noun = _NOUN_BY_CATEGORY.get(d.get("category", ""), "garment")
    return f"{(d.get('colors') or [''])[0]} {noun}".strip()

FRONT_PROMPT = (
    "The exact same garment as in the photo, worn by an invisible ghost mannequin. Straight front view, sleeves relaxed "
    "about 20\u00b0 away from the body, trouser legs straight and slightly apart. The whole garment in frame, centred, "
    "with a small margin. Plain white background; no person, hanger, props or cast shadow. Keep every colour, print, "
    "logo, button, pocket and seam exactly as in the photo, and add nothing."
)

SCHEMA = {
    "type": "object", "additionalProperties": False,
    "required": ["closure", "hood", "name", "category", "type", "colors", "pattern", "material", "formality", "warmth",
                 *SHAPE, "details"],
    "properties": {
        "closure": {"type": "string", "enum": CLOSURES}, "hood": {"type": "boolean"}, "name": {"type": "string"},
        "category": {"type": "string", "enum": CATEGORIES}, "type": {"type": "string"},
        "colors": {"type": "array", "items": {"type": "string"}},
        "pattern": {"type": "string", "enum": PATTERNS}, "material": {"type": "string"},
        "formality": {"type": "string", "enum": FORMALITY}, "warmth": {"type": "string", "enum": WARMTH},
        **{k: {"anyOf": [{"type": "string", "enum": v}, {"type": "null"}]} for k, v in SHAPE.items()},
        "details": {"type": "string"},
    },
}

VERIFY_SCHEMA = {
    "type": "object", "additionalProperties": False, "required": ["same_garment", "issues"],
    "properties": {"same_garment": {"type": "boolean"},
                   "issues": {"type": "array", "maxItems": 4, "items": {"type": "string", "maxLength": 80}}},
}

VERIFY_PROMPT = ("Image 1 is a photo of one garment. Image 2 is a product photo generated from it. Is image 2 the SAME "
                 "garment: same type, colour, pattern, closure (buttons/zip/none), collar, sleeves, pockets and "
                 "proportions? Ignore background, lighting and wrinkles. Answer JSON; list real differences only.")
```

### `services/ai/istyles_ai/garment_check.py`: Garment photo advice

```python
ADVICE = {
    "no_item": "No clothing item found. Place the item on a plain background and fill most of the frame.",
    "cut_off": "Part of the item is outside the photo. Step back so the whole item fits with a small margin.",
    "multiple_items": "More than one item is in the photo. Photograph one item at a time.",
    "too_small": "The item is small in the photo. Move closer so it fills most of the frame.",
    "dark": "The photo is dark. Use daylight or a bright room, without flash.",
    "blurry": "The photo is blurry. Hold the phone still and tap to focus on the item.",
    "busy_background": "The background is busy. Lay the item on a plain bed, floor or door.",
    "low_resolution": "The photo is small. Use the original camera photo, not a screenshot.",
}
```

### `services/ai/istyles_ai/outfit_check.py`: Try-on result check (is every piece visible?)

```python
CHECK = ("Look at the person in this photo. For each numbered clothing item below, answer whether the person is "
         "clearly wearing or holding it. Also answer whether their chest is uncovered (bare skin or only underwear "
         "visible between the neck and the waist). Reply with JSON only: "
         '{{"items": [true or false for each item, in order], "chest_uncovered": true or false}}\n{items}')

SEEN = re.compile(r"\b(bag|tote|backpack|clutch|purse|satchel|crossbody|handbag|hat|cap|beanie|beret|bucket|fedora|"
                  r"scarf|shawl|snood|belt|glasses|sunglasses|sunnies|shades|eyewear|gloves?|tie|bow ?tie|umbrella)s?\b", re.I)

SMALL = re.compile(r"\b(rings?|earrings?|necklace|pendant|chain|bracelet|bangle|anklet|watch|jewel\w*|perfume|fragrance|"
                   r"cologne|cufflinks?|brooch|pin|hair ?(clip|tie|band))\b", re.I)

def check(img: Image.Image, items: list[outfit_prompt.Item]) -> dict | None:
    from . import gpu, modesty
    pieces = [it for it in items if checked(it)]
    if not pieces:
        return {"present": 0, "of": 0, "missing": [], "chest_uncovered": None}
    listing = "\n".join(f"{k + 1}. {_short(it)}" for k, it in enumerate(pieces))
    d = modesty._json(gpu.describe(img, CHECK.format(items=listing), 120))
    if not d or not isinstance(d.get("items"), list):
        return None
    got = [bool(x) for x in d["items"][:len(pieces)]] + [False] * max(0, len(pieces) - len(d["items"]))
    return {"present": sum(got), "of": len(pieces), "missing": [p.name for p, ok in zip(pieces, got) if not ok],
            "chest_uncovered": d.get("chest_uncovered") if isinstance(d.get("chest_uncovered"), bool) else None}
```

### `services/ai/istyles_ai/stylist.py`: Stylist (rules pick the looks; the language model writes one sentence per look)

```python
def feel(t: float) -> str:
    """The temperature as a word: the small model reads 31°C in winter as cold unless told."""
    return "cold" if t <= 10 else "cool" if t <= 18 else "mild" if t <= 25 else "hot"

def weather_text(w: dict | None) -> str:
    if not w:
        return ""
    parts = []
    if isinstance(w.get("temp_c"), (int, float)):
        parts.append(f"{round(w['temp_c'])}°C ({feel(w['temp_c'])})")
    if _w(w.get("condition"), 30):
        parts.append(_w(w.get("condition"), 30))
    return ", ".join(parts)

def build(looks: list[dict], occasion: str | None = None, season: str | None = None, weather: dict | None = None) -> str:
    ctx = [f"occasion: {_w(occasion, 40)}" if _w(occasion, 40) else "",
           f"season: {_w(season, 12)}" if _w(season, 12) else "",
           f"weather today: {weather_text(weather)}" if weather_text(weather) else ""]
    ctx = "; ".join(c for c in ctx if c) or "an ordinary day"
    lines = []
    for n, look in enumerate(looks, 1):
        pieces = "; ".join(_piece(it) for it in look.get("items", [])[:8])
        notes = _w(look.get("notes"), 160)
        lines.append(f"{n}. {pieces}" + (f" — notes: {notes}" if notes else ""))
    keys = ", ".join(f'"{n}": "..."' for n in range(1, len(looks) + 1))
    return (
        "You are a warm, concise personal stylist talking to your client. For each numbered look below, write ONE "
        "natural sentence (12 to 25 words) that tells them why this look works for them today. Name one concrete "
        "detail: a colour pairing, a layer, a texture or the fit. When the weather is given, say how the look suits "
        "it (for example a warm layer for a cold day, light pieces for heat). Talk to them as \"you\". Mention only "
        "pieces that are listed. No emojis, no lists, no quotation marks, no brand names.\n"
        f"Today: {ctx}.\n"
        "Looks:\n" + "\n".join(lines) + "\n"
        f"Reply with one JSON object and nothing else: {{{keys}}}"
    )

def recommend(items: list[dict], count: int = 3, occasion=None, season=None, weather=None, styles=None,
              favorite_colors=None, avoid_colors=None) -> dict:
    """Wardrobe (text only) -> up to `count` outfits [{itemIds, reason}] from AI_RECOMMEND, validated."""
    items = [it for it in items if it.get("id")][:120]
    by_id = {str(it["id"]): it for it in items}
    short = {f"i{n}": str(it["id"]) for n, it in enumerate(items, 1)}   # short ids: fewer tokens, no uuids to mangle
    lines = [f"i{n}: {_piece(it)}" for n, it in enumerate(items, 1)]
    ctx = "; ".join(x for x in [
        f"occasion: {_w(occasion, 40)}" if _w(occasion, 40) else "", f"season: {_w(season, 12)}" if _w(season, 12) else "",
        f"weather today: {weather_text(weather)}" if weather_text(weather) else "",
        f"likes styles: {', '.join(_w(x, 20) for x in (styles or [])[:5])}" if styles else "",
        f"favourite colours: {', '.join(_w(x, 20) for x in (favorite_colors or [])[:5])}" if favorite_colors else "",
        f"avoid colours: {', '.join(_w(x, 20) for x in (avoid_colors or [])[:5])}" if avoid_colors else ""] if x) or "an ordinary day"
    prompt = (
        f"You are a personal stylist. Build {count} different outfits from this wardrobe for: {ctx}.\n"
        "Each outfit: a top and bottoms (or one dress or one-piece), plus shoes when there are any, optionally one "
        "outer layer and one bag or accessory. Use only the ids listed. Match colours and formality, dress for the "
        "weather (warm layers when cold, light pieces when hot), and avoid the colours to avoid. Vary the outfits.\n"
        "For each, write one warm sentence (12 to 25 words) to the client as \"you\" naming one concrete detail, "
        "no brand names, no emojis.\nWardrobe:\n" + "\n".join(lines))
    schema = {"type": "object", "additionalProperties": False, "required": ["outfits"], "properties": {"outfits": {
        "type": "array", "items": {"type": "object", "additionalProperties": False, "required": ["items", "reason"],
                                   "properties": {"items": {"type": "array", "items": {"type": "string"}},
                                                  "reason": {"type": "string"}}}}}}

    def check(text: str) -> bool:
        try:
            return bool(_looks(json.loads(text), short, by_id, weather))
        except ValueError:
            return False

    text, meta = providers.json_task("recommend", prompt, schema, local=None, max_tokens=120 * count + 100,
                                     validate=check)
    if text is None:
        return {"outfits": [], "source": "unavailable", "tried": meta.get("tried")}
    return {"outfits": _looks(json.loads(text), short, by_id, weather)[:count], "source": _source(meta),
            "ms": meta.get("ms"), "cached": meta.get("cached")}
```

### `services/ai/istyles_ai/garment_studio.py`: Catalogue illustration prompts (PRIVATE TESTING ONLY: ran through the founder's Claude Code subscription; must move to the Claude API or a local model before any public use)

```python
ANALYSIS_PROMPT = """You are the product-photo analyst for I Styles, a personal wardrobe app. Read ./item.jpg ({w}x{h} px).
It is a casual phone photo of ONE clothing item the user owns, usually lying on a bed or floor with clutter around it.

Return the structured fields. Rules:
- Describe only the main garment (the one the photo is clearly about). Be specific and factual, no marketing language.
- title: short catalogue name, e.g. "Burgundy quarter-zip knit sweater".
- colors: 1-3 colours of the garment fabric as it would look in neutral daylight (correct for the room's lighting cast),
  main colour first, with a hex for each. true_color_hex = the main fabric colour in neutral daylight.
- details: visible construction details (closures, collar type, pockets, cuffs, hardware, stitching, labels).
- box: tight bounding box of the main garment, absolute pixel coordinates in THIS image ({w}x{h}), x0<x1, y0<y1.
- other_objects: every other item visible inside or touching that box (other clothes, belts worn on it, straps, bags,
  hands, furniture edges). touches_garment=true if it lies on/overlaps/attaches to the garment.
  A belt threaded through jeans is another object that touches the garment.
- fully_in_frame=false if any part of the garment is cut off by the photo edge; list those edges.
- photo_issues: concrete problems (creases, lint, folded sleeve, lighting cast, blur, clutter, cut off).
- retake_advice: one short sentence telling the user how to reshoot if the photo is not usable for a clean catalogue
  image (cut off, heavily folded, covered by other items); null if it is usable.
- enhance: exposure in [-0.5, 0.5] (0 = keep), wrinkle_smoothing in [0, 0.6] (how much the fabric needs smoothing
  without losing its texture), rotate_degrees in [-10, 10] to straighten the garment's centre line (0 if straight).
- confidence in [0, 1] for the category and colours.
If the image does not show clothing, set is_single_garment=false and fill the rest with your best neutral values."""

FLAT_PROMPT = """You are a fashion technical illustrator for I Styles. Read ./item.jpg ({w}x{h} px), a phone photo of the user's own
{title}. Facts already established: category {category}; colours {colors}; details: {details}; fit: {fit}.

Draw this exact garment as a clean front-view "fashion flat" catalogue illustration in SVG:
- viewBox "0 0 1000 1250", first element a full-size background rect fill="#FFFAF2".
- The garment centred, symmetric, laid flat and neatly pressed, about 80% of the canvas height (shorter for short items),
  with TRUE proportions from the photo: body width vs length, sleeve length, neckline, hem, leg width.
- Fill with the true colours (subtle left-right gradient for depth), fabric texture as a faint SVG pattern,
  every visible detail from the photo (closures, collar, pockets, cuffs, buttons count, zips, labels, topstitching).
- Clean outlines (stroke 2-3 px, round joins) slightly darker than the fabric; a soft drop shadow via an SVG filter.
Quality rules (a strict reviewer checks every one):
- Construction must be watertight: sleeves meet the armholes, collar layers overlap, plackets and pockets are closed
  shapes. Never leave background-coloured slivers or gaps between garment pieces.
- One even base colour per fabric. Depth comes only from soft, low-contrast shading (opacity <= 0.12); no vertical
  stripes or banding, no hard-edged shadow bars, no symmetric "airbrushed" ovals. Wash/fade on denim is soft and irregular.
- Texture must match the fabric you see (smooth/brushed, knit, twill, denim) at very low opacity; never invent twill on a
  smooth fabric.
- Topstitching thin (0.8-1.2 px), dashed, a muted thread colour close to what you see; never bright or thick.
- Seams that continue (inseam to crotch, hem across placket) must connect; rib cuffs/hems flow from the body with a
  subtle line, not a heavy one.
- Hardware in its true colour and count (buttons, rivets, zip pull). Draw a detail only if it is clearly visible;
  omit unclear labels entirely rather than drawing an empty box. Collar shape, pocket height and body length must match the photo.
- Draw ONLY the garment: no belt, no other items, no text, no logos you cannot see clearly.
- Valid standalone SVG 1.1, no external references, no scripts, no foreignObject, no raster images.
Return it in the svg field."""

QA_PROMPT = """You are the strict quality reviewer for I Styles catalogue images. Read three files:
./original.jpg (the user's phone photo of their {title}), ./photo.jpg (our cleaned catalogue photo of it),
./illustration.png (our product illustration of it).
Grade honestly; scores are integers 1-5 (5 = indistinguishable from a premium retailer's asset / perfectly faithful).
- photo: is it the same garment, are colours faithful to the real garment (allowing for the room's lighting cast in the
  original), any foreign objects left (list them), cut-out edge quality, overall professional look.
- illustration: same garment, colour fidelity, proportions, details (closures, pockets, buttons count, collar, cuffs),
  list anything missing or wrong.
- publishable_*: true only if you would show it in a premium wardrobe app without embarrassment.
- must_fix: concrete, actionable fixes, most important first."""

REVISE_PROMPT = """You are a fashion technical illustrator for I Styles. ./item.jpg is a phone photo of the user's {title};
./current.png is our current catalogue illustration of it, rendered from the SVG below. A strict reviewer asked for these fixes:
{fixes}

Return a corrected SVG in the svg field. Apply every fix, keep everything that was already right, and keep the same rules:
viewBox "0 0 1000 1250", background rect #FFFAF2, only the garment, valid standalone SVG 1.1, no scripts, no
foreignObject, no external references, no raster images. Look at the photo again before changing anything.

Current SVG:
{svg}"""
```

### `services/ai/istyles_ai/render.py`: Messages, refusals and the studio-prompt call site

FACE_TIP is what the user sees when the studio face does not match; EDIT_REFUSED lists picture-change requests refused before any image is made.

```python
DISCLAIMER = "AI illustration of the outfit. Not a fit or size preview."

UNDER = ("The person in this photo wears a {x}. What single clothing item is worn directly under the {x}, visible "
         "between its edges? Reply with JSON only: {{\"under\": \"colour and garment name in at most 4 words, or none\"}}")

def _worn_under(img, x: str) -> str:
    """For a removal: the garment under it, named by the local vision model ('' when unknown or offline)."""
    if not x:
        return ""
    from . import gpu, modesty
    try:
        d = modesty._json(gpu.describe(img, UNDER.format(x=x), 40)) or {}
    except Exception:
        return ""
    u = str(d.get("under") or "").strip().lower()
    u = re.sub(r"[^a-z \-]", "", u)[:40].strip()
    return "" if not u or u in ("none", "nothing", "unknown", "skin") or x.lower() in u else u

STUDIO_MIN_NATURAL = float(os.environ.get("STUDIO_MIN_NATURAL", "0.45"))

STUDIO_MIN_ACROSS = float(os.environ.get("STUDIO_MIN_ACROSS", "0.42"))

STUDIO_DRAWS = max(1, min(int(os.environ.get("STUDIO_DRAWS", "1")), 5))   # studio drawings per request; the best face is kept

FACE_TIP = ("We couldn't get your face right from this photo: its features aren't clear enough. "
            "Take a new photo facing the camera, in good light, with nothing in front of your face.")

STUDIO_MIN_IDENTITY = float(os.environ.get("STUDIO_MIN_IDENTITY", "0.75"))   # SFace; 0.64 on a dark night photo looked like someone else (2026-12-24)

EDIT_REFUSED = {
    "strip": "Underwear always stays on in I Styles pictures, so this change can't be made.",
    "child": "This change can't be made on a child's profile.",
    "nudity": "This change can't be shown.",
    "hair uncovered": "This change would show your hair, so it wasn't saved.",
    "skin bare": "This change would show more skin than your dress settings allow, so it wasn't saved.",
    "identity": "The change altered your face, so it wasn't saved. Try a smaller change or a new photo.",
    "facial_hair": "The change altered your face, so it wasn't saved. Try a smaller change or a new photo.",
    "no garment": "The changed picture lost the garment, so it wasn't saved. Try describing the change differently.",
    "no model": "No image model is available right now. Try again later.",
}
```

### Studio / pose prompt call site (`render.py`, inside `/render/poses`)

```python
    async def generate(pid: str, local_only: bool = False):
        words = pose.studio_words(who) if pid == "studio" else pose.pose_words(pid, sex)
        prompt = (prompts.studio_model(words, m, head_covering=dress.hijab, face_image=2 if face_refs else None,
                                       who=who, build=build, face_count=len(face_refs), head=head) if studio
                  else pose.pose_prompt(pid, m, sex))
```

