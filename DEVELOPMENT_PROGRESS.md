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
- Tests: see TESTING.md (API e2e 33/33, AI service 23 pass + 1 heavy opt-in test run separately and passed).
- `scripts/verify-persistence.sh` → PASS: fresh migrations, worker in live server, restart persistence, backup/restore.
- Seed: categories, plans (free, founder), founder@istyles.local + partner@istyles.local (passwords in .local/test-accounts.txt, 0600).

- Mobile (Expo 58): Android phone (pixel_8) + tablet (pixel_tablet), API 36, verified manually: login, add item via
  photo picker, encrypted upload, background job, catalog image, profile photo, consent, mock try-on with labels,
  cold-restart session, partner account isolation. Dev networking: docs/DEVICES.md.
- Local try-on (2026-12-23): FASHN VTON v1.5, Apache-only path (NC parser stubbed), MPS bf16 63 s/image, 7.5 GB peak.
  Live end to end through API → queue → AI service → encrypted result PASS (throwaway account, deleted afterwards).
- Fixed: Expo 58 FormData upload; the AI overwrote user-set fields; Metro host check; try-on/catalog output was stored
  unsanitized with a hard-coded MIME type (now re-encoded).
- Docs: README, API_DOCUMENTATION (+docs/openapi.json), TESTING, KNOWN_LIMITATIONS, docs/DEVICES.md.

- iOS (2026-12-23): Xcode 27.3 + iOS 26.5 runtime; iPhone 17 + iPad Pro 11" builds; Maestro e2e PASS on both.
  Maestro e2e also PASS on Android phone + tablet (all 4 device types).
  Fixed: iOS 26 translucent header overlapped content (contentInsetAdjustmentBehavior).

## In progress
- Extend Maestro flows (import-link fallback, outfits, try-on).
## Blockers
- none. (Android Studio's optional "Google Play" system image download failed with a network EOF. It is not needed; we use google_apis.)
## Decisions
- Try-on: FASHN VTON v1.5 adopted (Apache-2.0). Rejected for licence: CatVTON, IDM-VTON, OOTDiffusion, FitDiT, OmniTry, RMBG-2.0, FASHN parser.
- `.env` keeps AI_PROVIDER=mock (light, deterministic). Use `scripts/ai.sh start` + `AI_PROVIDER=local` for real try-on.
- pnpm audit: 3 advisories in Expo build tooling only; not patched (risk of breaking Expo); revisit on the next SDK.
- Native Homebrew Postgres 17 binaries + separate data dir instead of Docker (saves RAM); Docker Compose file kept for VPS stage.

## 2026-12-23 — Stylist sentences from the local model (8f97d15)
- The rules still pick the looks. Qwen3-VL-2B (Apache-2.0, PC GPU, text-only "chat" job) rewrites each reason as one "you" sentence that names real pieces and colours and fits the weather. Endpoint: AI `/stylist/reasons`.
- API: `writeReasons` in `apps/api/src/ai/stylist-reasons.ts`. RECOMMEND accepts optional `weather`; each suggestion carries `reason`, `ruleReason` and `reasonSource`. It falls back to the rule reasons when the PC is offline, on an error, or after 25 s. Skipped when NODE_ENV is test or AI_PROVIDER is mock.
- Guard: temperature is given to the model as a word (cold/cool/mild/hot), and sentences that contradict it are dropped.
- Measured: ~8–9 s for 3 looks on the founder's wardrobe. Tests: AI 55 passed / 1 skipped, API vitest 15 passed, tsc clean.
- Known limit: the 2B model may call a warm look fine for hot weather if the rules ever choose one.

## 2026-12-23 — AI model upgrade (4d266a3, 7f2ecb2, c003f89)
- Provider chains, set in services/ai/.env (`AI_CLASSIFY`, `AI_RECOMMEND`, `AI_VERIFY`, `AI_PRODUCT_PHOTO`, `AI_BODY_POSES`, `AI_TRYON`). Status at `GET :8100/ai/providers`.
- Claude Haiku 5.5 is first in every chain, but the key has no credit, so it is skipped and rested for 6 h. Gemini 3.5 Flash-Lite is active; local models are the fallback.
- Spending cap: $18 (`AI_SPEND_LIMIT_USD`), across all paid providers. The ledger is `.local/ai-spend.json` and survives restarts. When the cap is reached, the local models take over.
- Nano Banana 2.1 makes product photos. Gemini checks that each shot is the same garment before it is used; if the check fails, FLUX on the PC is tried, then the local cutout.
- Body photos never go to external providers (`AI_PERSONAL_EXTERNAL` is off).
- Try-on uses FASHN VTON 1.5 (`AI_TRYON=fashn`): 20 steps, guidance on 6, no caching and no compile. That is about 26 s per garment; the first run after a cold start adds a 46 s model load. Shoes and accessories are skipped and reported. FLUX is used when FASHN is unavailable.
- LICENCE: FASHN's human parser is non-commercial (NVIDIA SegFormer). It must be replaced before any commercial launch.
- Pending:
  - PC worker changes (keep FASHN loaded beside the small models, preload it at start) are in `.local/worker-fashn-app.patch`. They are not deployed, because the PC could not fetch new code over Tailscale (gateway fix in c003f89).
  - Not built yet: MediaPipe pose detection, body-pose generation, and the local try-on check.

## 2026-12-23 — Pose detection and pose suggestions (f5f13f7 + API)
- `services/ai/istyles_ai/pose.py`, running on the Mac:
  - MediaPipe Pose Landmarker (Apache-2.0, `weights/mediapipe`) at 15 ms per photo.
  - OpenCV SFace (Apache-2.0, `weights/sface`) for the identity check.
- `POST /pose/detect` returns facing, arms and full-body data.
- `/render/check-photo` now adds pose advice: side-on, back turned, arms crossed or raised.
- `POST /render/poses`:
  - generates up to 5 suggestions and skips poses the photo already shows;
  - keeps each image only if MediaPipe sees the requested pose AND SFace scores it ≥ 0.363 against the photo.
  - Generation uses FLUX on the PC, with the real face restored. Nano Banana is used only with the user's `BODY_PHOTO_EXTERNAL_AI` consent and the paid tier.
- Measured on the founder's photo: 4 poses in 68 s, 3 kept, identity 0.87–0.93. "Straight on" failed, because FLUX kept the hands in the pockets.
- API: `POST /v1/poses` (job `POSE_SUGGEST`) and `POST /v1/poses/:assetId/keep`.
  - New asset kind `BODY_POSE_SUGGESTION`; migration `20261223160000_pose_suggestions` adds two enum values.
- Tests: AI 77 passed and 1 skipped; API unit tests 18 passed; e2e 39 passed. Database backup: `.local/backups/pre-pose-202612231758.dump`.
- Mobile screen `tryon/poses`:
  - Reached from "New poses" on the fitting-room photo row.
  - Picks the source photo, makes poses (shows progress while the job runs, up to about 70 s), and lists suggestions under "Waiting for you" with Keep and Discard on each.
  - Kept poses become try-on photos.
- Maestro flow `tests/e2e/mobile/poses.yaml` passed on the iOS simulator: login → Try On → New poses → grid → Keep (toast; asset becomes BODY_PHOTO_TRYON) → Discard (asset soft-deleted). It ran on a synthetic SCENARIO account; Maestro needs `JAVA_HOME=/opt/homebrew/opt/openjdk@17`.
- Not yet tested in the app: the "Make poses" job, end to end from the phone. The API side of it was tested.

## 2026-12-23 — Studio photo on upload (founder request)
- Every try-on upload now gets an automatic `STUDIO_MODEL` job:
  - It makes a full-length studio photo of the same person and clothes: hands in pockets, or standing straight if that fails.
  - Pipeline: FLUX on the PC with the real face restored, then MediaPipe pose and SFace identity checks.
  - Runs locally unless the user has `BODY_PHOTO_EXTERNAL_AI` consent.
  - If it passes, it becomes the try-on photo (`sourceAssetId` marks it AI-generated) and the upload is kept as `BODY_PHOTO_ORIGINAL`. If not, the upload stays as it is.
  - Charges one AI_REQUEST credit.
  - Migration `20261223190000_studio_model` (additive). Backup: `.local/backups/pre-studio-202612231920.dump`.
- Measured: about 19 s per photo on the RTX 3060.
  - The fallback pose is rendered only when the first fails.
  - Yasmine's two uploads were processed locally: both hands-in-pockets, identity 0.92 and 0.79.
  - A synthetic upload with no face was rejected correctly, so the upload was kept.
- Tests: API e2e 41 passed, including `studio.e2e-spec.ts`; unit tests 18 passed.
- The asset e592c5e9 (the founder's reference) is a 1024x1536 PNG uploaded at 03:55 local time, before any person-generation code existed. Our pipeline didn't make it.
- Mobile: not done. It should show an "AI-generated" label when `sourceAssetId` is set, and progress from `studioJobId`.

## 2026-12-23 — Fix: beards on women in pose and studio photos
- Cause: the pose prompt (pose.py) asked for the "identical face, hairstyle, beard…" — tuned on the founder — and FLUX
  added beards to clean-shaven faces. The face restore stops at the chin and SFace compares the inner face, so the
  identity check passed them (0.67–0.92). Reproduced on a fictional FLUX-generated woman: 3 of 3 poses bearded.
- Fix: no facial-hair words in any generation prompt (also removed "facial hair" from the try-on prompt);
  new check `pose.facial_hair_kept` (chin vs cheek lightness, YuNet landmarks) rejects any result that gains or loses
  facial hair. After the fix: woman 0 beards, founder keeps his beard, both pass. AI tests 79 passed, 1 skipped.
- `STUDIO_MODEL_ON_UPLOAD=off` in apps/api/.env until the founder re-enables it. Yasmine's bearded studio photos were
  hidden by the mobile session; her originals are her try-on photos again.

## 2026-12-23 — Try-on dress rules; studio retry fix
- Dress rules (founder's spec): underwear always stays on (boxers / bra and briefs) unless a listed piece covers it;
  stripping is never done. Hijab: never hair or a revealing look; a revealing piece gets a matching layering top
  (high neck, long sleeves) and/or opaque leggings, as in the founder's reference, not a catsuit.
  - AI: `modesty.py` (classification, layering colours, local style hints, result check), outfit_prompt + render
    (rules field, FLUX for layering, check + one forced-cover retry, 422 when still failing), `/render/style-hints`.
  - API: Profile `baseLayer`, `hijab`, `styleHints` (migration `20261223210000_dress_rules`, additive; backup
    `.local/backups/dev-before-dress-rules.dump`); suggestions after a consented try-on upload; rules + piece details
    sent with each try-on; 422 → final job failure with the message.
  - Not yet: a real render on a revealing garment with hijab rules (needs a garment image); the mobile profile
    toggles (contract sent to the mobile session).
- Studio retry: `/v1/poses/studio` deduped forever on `studio:<asset>`. Now only while queued/running; each attempt
  gets a new FLUX seed (`/render/poses` `seed`). Yasmine's be52420d: attempt 2 rejected on pose (feet cut,
  hands at hips; identity 0.87), attempt 3 passed (17f52748, identity 0.847, checked by eye).
- Tests: AI 99 passed, 1 skipped; API unit 19, e2e 42 (new `dress-rules.e2e-spec.ts`), tsc clean.

## 2026-12-23 — One request per picture; user-asked picture changes; whole-outfit try-on requests
- Prompts: `services/ai/istyles_ai/prompts.py` holds every image prompt in one form (subject, keep, change, frame,
  finish); product, pose/studio and edit prompts use it.
- One paid request per picture: product photos no longer make a paid "same garment" check or a second generation;
  the studio photo tries one pose. Gemini spend before this: $4.92 (mostly Nano Banana product photos for 135 pieces).
- Picture changes: `/v1/changes/item/:itemId` and `/v1/changes/photo/:assetId` (GET status, POST {instruction});
  `/render/edit` makes one request, person changes keep face/facial-hair/dress checks, requests to remove underwear are
  refused before any request. Limits per picture: free 2, plus 5, pro 10 (founder = 10); a tip after 3 changes.
  Failed changes don't count. Migration `20261223230000_image_edit` (enum value; backup `dev-before-image-edit.dump`).
  Real check: product change "deep navy blue" via Nano Banana, 11.5 s, clean.
- Try-on accepts a whole outfit (≤30 pieces): renders the 6 that shape the look, returns `notShown` (fixes
  "Validation failed" on Yasmine's 7-piece outfit). Outfits hold up to 30 items.
- Known bad: FASHN try-on of Date Night (skirt pasted over trousers, boots skipped, trench cut short, pose unchanged).
  FASHN is a per-garment inpainter: no shoes, no silhouette or pose change. Decision pending with the founder:
  FLUX whole-outfit re-render (free) or Nano Banana try-on (paid, consent) for outfits FASHN can't do.
- Tests: AI 107 passed, 1 skipped; API unit 19, e2e 45, tsc clean.

## 2026-12-24: real build, studio base, try-on result changes, ~35 s try-on (ce4519b, e860e30)
- Saved measurements (`/v1/me/measurements`) now shape the body in every person prompt (try-on, studio, poses, changes) via `prompts.body()`: a BMI build word plus the numbers. Local GPU only. Without measurements, the prompt reads the body from the face, neck, wrists and ankles, not from loose fabric.
- Studio photo = the standard base: same face, real build, plain fitted white tee + grey trousers (long sleeves + head covering for hijab), eyes clear; one request; face match >= 0.75 (`STUDIO_MIN_IDENTITY`). `STUDIO_MODEL_ON_UPLOAD=on`. Limit: when the upload hides the eyes (sunglasses) the restored face keeps them, so ask for a photo without sunglasses.
- `/v1/changes/tryon/:resultId`: a change to a try-on result is added to the same try-on (`TryOnResult.editOfId`, `instruction`; migration 20261224030000); the original stays; counted per try-on.
- Try-on: `RENDER_SEEDS=1` + `retry=true`. Measured live: 37.6 s end to end (8 earlier runs: seed 1 always passed every check).
- Poses: an offline PC worker returns 503 (refunded, retryable), never "pose not possible". Job claim/reaper SQL in UTC.
- After a Mac restart, start: `scripts/db.sh start`, `scripts/ai.sh start`, the API, and the PC gateway (`/Library/Frameworks/Python.framework/Versions/3.13/bin/python3 services/ai/pc_worker/lan_gateway.py`).

## 2026-12-24 (evening): studio photo quality: native 1024, each person's own build, extra-leg check (d86a108..2ff6618)
- Lab (`services/ai/lab`, local only, fictional SCENARIO-* people and items): 25 people (men, women, hijabi women,
  boys, girls, hijabi girls; slim to plus-size), 75 phone-style photos, 21 garments; metrics: SFace identity, face
  detail, hip height/height, body width, legs counted. `PYTHONPATH=. .venv/bin/python -m lab.exp_studio <config> ...`.
- Studio photo is drawn at 1024x1536 (face detail 1214 vs 476 with the old 768 + 2x upscale). Children keep their age
  (who/age wording). Women's and men's poses differ; feet flat (a bent knee kicked a leg up; weight on one leg gave a
  third leg).
- Build per person (`physique.py`): the fixed figure per sex is gone. Qwen3-VL-2B answers "overweight?" reliably
  (6/6 plus-size, 0 false alarms); its 5-way build answer was "average" for nearly everyone, so only that is used.
  Measurements win (one BMI scale with `prompts.build_word`; a man at BMI 27-32 is "solid, sturdy"). A heavy body is
  never slimmed (no leg stretch, no loose-clothes hint). Build/width rank agreement: adults 0.64 -> 0.79, all 0.37 -> 0.68.
- `pose.legs_seen`: 3+ legs rejects a studio/pose picture; try-on draws one more version. 1/74 caught, 0 false alarms.
- Child profile (`Profile.child`, migration 20261224170000, backup `.local/backups/pre-child-202612241652.dump`): always
  fully dressed, revealing items/requests refused before any image, never sent externally; suggested from the photo.
- PC worker: QuickEdit is switched off at start (a click in its console froze it 16:37-16:59); lab LoRA training jobs.
- Verified: founders' own photos through `/render/poses` (local only, nothing changed in their accounts); app flow end
  to end on the test account (upload -> studio job -> result, 42 s). Yasmine's night photo is rejected (face 0.37).
- Tests: AI 137 passed, 1 skipped; API unit 20, e2e 48; tsc clean. One AI test is occasionally flaky under load.

## 2026-12-24 (night): try-on for all six groups, hijab check, paid check (a42fc33, d6cf8a9)
- Try-on lab (11 fictional people, 6 groups, 15 outfits, real `/render/tryon`): every piece present, builds kept, no
  extra legs, 16-20 s each. Report: `.local/lab/report/index.html` (local only; steps, studio, try-on, items, paid check).
- Hijab rule: Qwen3-VL-2B said "hair visible" for every covered hijab (0/28), so every hijabi try-on was blocked and the
  hijab hint never suggested. Now `pose.hair_shown`: MediaPipe selfie multiclass segmenter (Apache-2.0,
  `weights/mediapipe/selfie_multiclass_256x256.tflite`, SOURCE/SHA256 recorded) on a head crop, hair/face-skin >= 0.10
  (covered 0-0.05, hair showing >= 0.17; 41/41). No face found: the vision model's answer stands.
- Prompt fixes: a dress is the inner layer under a cardigan (the cardigan was called "innermost"); a hijab in the outfit
  replaces the photo's head covering (the prompt contradicted itself); a child's overall/pinafore gets a plain white tee.
- Item photos stay flat: the ghost-mannequin variant added tops to skirts, trousers and a tutu.
- Try-on stays 768x1152: 1024 took ~40 s and faces were not closer (`size` is now a lab parameter).
- Paid check (Nano Banana, fictional people, $0.24, total $5.37 of $18): item photos faithful; studio photo kept a heavy
  man's build (face 0.82). Fixed: the paid call now gets the face close-up its prompt names; a paid picture that fails a
  check is redrawn on the PC (verified: 2 drifted faces -> PC photos, ~50 s). Live app: product photos and studio photos
  with consent use Nano Banana first (unchanged).
- `/lab/tryon` (local only): try-on images with the dress-rule verdict, for fictional lab subjects; the app endpoint
  still never returns a blocked result.
- Tests: AI 148 passed, 1 skipped.

## 2026-12-25: premium redesign, couple dressing, mannequin without AI (branch `redesign/premium-couple`)
- App redesign ("quiet luxury": ivory, olive, champagne; dark mode): four tabs Today / Closet / Try on / Couple; item,
  look, result and profile screens open over the tabs, the profile from one button. While the studio photo is made,
  the photo shows a moving studio light and four steps, with a note that it can take a while (`studio-stage.tsx`).
- Couple dressing (Premium, one premium partner covers both): connect with a partner code, see the partner's closet
  pieces (never photos, measurements or try-ons), send them a look, accept or decline, matching/coordinated looks for
  both. Couple tab shows how many looks wait. API in `apps/api/src/couple`, `402 {premium: true}` without Premium.
- Mannequin (`packages/mannequin`, no AI): MakeHuman CC0 body, feminine and masculine bases, 13 calibrated shape
  sliders (height in cm), 12 body-type presets, 5 finishes; 4 poses (relaxed, easy, hand on hip, stride) fitted to each
  body at runtime (arms clear of the body, hip hand on the waist, both feet on the floor); three.js viewer with a
  turntable. Bone frames come from the feminine base (`src/rig-frames.ts`), because Blender's roll is unstable for
  forward-pointing bones (toes flipped on the male body). `scripts/build-viewer.mjs` writes `assets/viewer.html`
  and a local playground (`dist/playground`).
- API for the mannequin: `GET/PUT /v1/me/mannequin` (encrypted), `GET /v1/assets/{id}/fit?kind=` (plain image
  measuring of a closet piece), `GET /v1/assets/{id}/content?cutout=1` (piece on transparency). Migration
  `20261224204224_mannequin`.
- (Later the same day: the mannequin is in the app and wears the pieces; see the next section.)
- Tests: mannequin 52 (bodies parse, sliders, presets, subdivision, frames, 10 bodies x 4 poses); API unit 44, e2e 62;
  API and mannequin tsc clean; mobile typecheck and lint clean.

## 2026-12-25 (night): the mannequin wears the real pieces; Today full of suggestions (branch `redesign/premium-couple`)
- Today (`apps/api/src/today/feed*.ts`, `GET /v1/today/feed`): today's look ready to wear, more looks, pieces to pair,
  partner looks, without a tap. A saved look asks which of your photos to try it on.
- Mannequin clothes are the pieces' own photos (`packages/mannequin/viewer/photos.ts`, reading in `src/photo-fit.ts`):
  each photo laid over the body as a front and a back sheet, body and sleeves skinned to the bones, sleeves shortened
  to the wrist, inner layers hidden under outer ones. Tops end at their labelled length (no label: the hip).
  Shoes stay 3D shells textured with their photo.
- Front views: `AssetKind.GARMENT_FRONT` + `WardrobeItem.frontAssetId` (migration `20261225040000_garment_front`).
  The owner and a connected partner can read them; they are deleted with the piece and cleared by an AI photo change.
  The app sends `front` (`?w=960`, WebP with alpha) and falls back to the cut-out. No automatic paid call: making
  fronts on upload (the fork's `POST /garment/front`, ~$0.034 a piece) waits for founder approval.
- A cut-out of a person wearing the piece, a set or trousers on braces is left off, with a note ("Left off: not
  photographed alone"). This is told from the outline only. A model cropped at the hips is not caught: skin colour
  could not tell faces from warm cloth fairly for every skin tone, so it is not used. Sets and headwear are never
  worn (`src/closet.ts`).
- Preview copy only: the 17 lab fronts and their shape labels were imported with `.local/tools/import-fronts.mjs`
  (undo data in `.local/fronts-undo-2026-12-25.json`).
- Tests: mannequin 110; API unit 93, e2e 69; mobile tsc and lint clean; `smoke --ios` passed (running app, 0 errors).

## 2026-12-25 (late): mannequin hidden from the app (founder: it still looks bad)
- The app no longer shows or names it: the Fitting room is the photo try-on only (no Mannequin/Your photo switch,
  poses or body button), Today has no "Wear it on your mannequin", and the `/mannequin` body editor is not a screen.
- A look tapped on Today opens the Fitting room with that look chosen ("From Today", first among the looks) to try on
  with your photo; the card's mark is the try-on sparkle.
- The app's mannequin code is parked, imported by nothing, in `apps/mobile/src/features/mannequin` (README there;
  the wiring to bring it back is in e9e3c35). `packages/mannequin`, its API and the data are unchanged. Front views
  (paid AI) are not needed by the app now; nothing was turned on.
- Tests: mobile tsc and lint clean; a Maestro tap-through on the iOS simulator (Today, a look, the Fitting room: no
  mannequin anywhere, "From Today" chosen, "Try the look on" ready); `smoke --ios` passed (0 errors).

## 2026-12-25 (late): a studio face that does not match asks for a better photo (from main 13add8c)
- API (main's change and test, applied here): a studio rejected for the face returns `retake: true` and the AI
  service's tip as `reason`; other failures `retake: false` and the old reason. The AI service now draws once.
- App: the capture screen then says "We couldn’t get your face right" with the tip under it, Retake first and "Use my
  photo as it is" second (no "Try again" with the same photo). When the screen is closed, a short toast says the same.
- Tests: API unit 93, e2e 70 (with the retake test); mobile tsc and lint clean; the tip text checked on 4 cases; the
  screen looked at in the simulator (shown by a temporary local edit, removed); `smoke --ios` passed (0 errors).
- Later (from main 946c617): a studio request also sends up to 3 of the user's other real photos ("others": ACTIVE
  try-on photos and originals, never AI-made or deleted ones, never another user's) for the clearest face, under the
  same external-AI consent flag. For the founder these are his 4 phone photos (875142a7 is AI-made, e592c5e9 deleted).
  API unit 93, e2e 71.
