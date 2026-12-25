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

## 2026-12-25: garment shape labels and full-size cutout (for the mannequin)
- `/garment/analyze` also returns `shape` {sleeve, length, fit, neckline, legs, silhouette, rise} from the same
  classify call (prompt + JSON schema; every key present, null = not applicable or not one of the words). Keys that do
  not fit the piece (sleeves of trousers, legs of a skirt) are nulled; shoes, bags and head coverings have none. Stored
  as `WardrobeItem.aiLabels.shape` (the API already keeps the whole analysis; type `GarmentShape` added).
- Measured on the 21 fictional lab items (labels written by eye first): Gemini 3.5 Flash-Lite (the live classifier;
  Claude Haiku is out of API credit) 143/147 = 97.3% on product photos and on the original photos; misses are a step
  off in length and one polo collar read as crew. Local Qwen3-VL-2B: 121/126 without length, length 8/21 ("floor" for
  t-shirts), so a local answer's length is null.
- Qwen sometimes looped in "details" until the token limit (the item fell back to heuristics): details is now asked
  last and a cut-off answer keeps its finished keys (needs name + category).
- New `POST /garment/cutout`: RGBA PNG at the photo's own size, alpha = soft BiRefNet mask, pieces >= 15% of the largest
  kept; PC GPU else Mac (`X-Cutout-Source`), 422 when nothing is found. 0.2-1.6 s on the PC up to 12 MP, 0.6 s on the Mac
  at 768x960.
- Gemini checks: about 150 calls, $0.15 (spend file $5.37 -> $5.52 of $18). Tests: AI 166 passed, 1 skipped; API unit 20, e2e 49; tsc clean.

## 2026-12-25: garment front views for the mannequin; shape + cutout + front for 10 items per account
- New `POST /garment/front` (image, kind = top|outer|dress|bottom|skirt): the garment isolated on white (BiRefNet) is
  sent to Nano Banana 2.1 (chain `garment_front`, no local fallback: FLUX klein invented garments in the lab) with one
  fixed prompt (invisible ghost mannequin, straight front view, 2:3), then cut out again. Returns an RGBA PNG with
  `X-Front-Source`, `X-Cost-USD`, `X-Cached` (memory cache per photo + kind + prompt). 422 = wrong kind or a person in
  the photo, 503 = no image provider, 502 = no garment in the result (cost still reported).
- Person check before anything is sent: a face at >= 0.85 (YuNet). Measured: 0/149 lab garments flagged, 75/75 lab
  people caught. Limit: a mirror selfie with the face hidden is not caught (pose and skin checks flagged garments).
- `services/ai/lab/mannequin_assets.py`: for 10 items per account (founder, Yasmine) writes
  `.local/lab/mannequin/<acct>/<itemId>/{cutout.png, front.png, item.json}` and, with `--write-db`, stores
  `aiLabels.shape` on the main DB (backup first in `.local/backups/`). Run: 20/20 items, 17 front views (16 paid,
  $0.547; shoes have none), shape written 20/20 and returned by the API. The fronts keep prints, buttons and belts;
  sleeves hang closer to the body than the prompt's 20 degrees.
- TripoSG (3D) was looked at and not adopted: the founder declined a new model.
- The founder's old body photo e592c5e9 is retired (his words: never use it again); his new phone photos from the
  preview app are exported to `.local/founder-media/phone-1225/` for checks.
- Founder's photos on main, at his request: his 4 real phone photos uploaded as try-on photos with no studio version
  (API run once with STUDIO_MODEL_ON_UPLOAD=off, then restarted normally). Night street is the newest, so it's the default.
  The old photo e592c5e9, its studio photo 2875c97e and 3 pose suggestions were deleted with the app's delete
  (crypto-shred) after the other sessions confirmed none used them.
- Tests: AI 175 passed, 1 skipped (heavy, opt-in). Spend file $6.59 of $18 (includes other sessions' calls).

## 2026-12-25 (night): studio and try-on quality before speed; why the founder's studio photo looked chunky
- Beard check (pose.facial_hair_kept): the chin/cheek ratio is compared only when both cheeks are in view (CHEEK_MIN
  0.12 of the face width; 0.18-0.34 on front-on faces, 0.02-0.10 on mirror selfies). A turned or covered face is not
  compared: a man's profile (boxers, not a child) passes, any other face must not read bearded (NO_BEARD_MIN 0.68).
  His bearded gym selfie had read clean-shaven (0.82), so his real beard was rejected as "added" in every studio photo.
- Build: his height and weight are in the BMI 27-32 band, so the studio and try-on prompts said "solid, sturdy ...
  a slightly thick waist" and drew him chunky (studio 875142a7, retired). A man in that band whose photo clearly
  reads not overweight (the one reliable reading) is now "fit, athletic" (physique.muscular). "Muscular arms" drew a
  bodybuilder, so it's now "toned". A studio drawing that reads overweight when the photo did not is rejected.
- Studio: 3 drawings per request on the PC (STUDIO_DRAWS), the usable one with the closest face kept. One seed gave
  0.82 and the next 0.43 on the same photo. ~95-140 s per request, within the API's 540 s.
- Studio, optional `others` (up to 4 of the same account's photos, confirmed the same person by SFace): front-on faces
  among them become the face close-ups, and the face must match the person across all photos (mean >= 0.42,
  STUDIO_MIN_ACROSS). The API does not send `others` yet.
- Try-on: visible accessories are now checked too (bags, hats, caps, beanies, scarves, belts, glasses, gloves, ties).
  Jewellery, watches and perfume are not. Versions are drawn until one passes every check, up to TRYON_MAX_TRIES (4);
  only passing versions are returned, else the single best.
- Measured on his 4 real phone photos (local only, nothing saved to any DB), 12 studio requests x 3 drawings: the
  body now matches him, but FLUX.2 klein 4B draws a generic bearded man. Its faces match him 0.24-0.38 across his
  photos; his real photos match each other 0.54-0.66. 1 of 4 passes the single-photo check (night street, 0.54 on
  that photo, 0.35 mean over all four); 0 of 4 pass the check across all photos. Tried and dropped: a 768 px face
  redraw pass (no change: 0.404 -> 0.404, 0.584 -> 0.585). A "make him the same person" prompt copied the reference
  selfie, phone and all. Next levers: one clear front-on daylight photo, or a paid model for the studio step only
  (needs the founder's OK).
- Lab switch STUDIO_DEBUG_DIR (unset in the app) saves each studio drawing with its face score.
- Tests: AI 174 passed, 1 skipped (heavy, opt-in).

## 2026-12-25 (afternoon): the studio photo is drawn once; a face that does not match asks for a better photo
- The founder: three drawings took ~2 min, too long. `STUDIO_DRAWS` now defaults to 1 (~35 s on the PC); the env var
  still allows best-of-N for lab runs.
- A studio face below the threshold is rejected with `tip` (render.FACE_TIP): the face isn't clear, take a new photo
  facing the camera, in good light, nothing in front of the face. The API's STUDIO_MODEL result then carries
  `retake: true` and that sentence as `reason` (other rejections: `retake: false`, the old reason).
- Tests: services/ai 183 passed, 1 skipped (new: one drawing + tip; best-of-3 test pins STUDIO_DRAWS=3);
  apps/api e2e 50/50 (new: face rejection asks for a retake), unit 20/20, tsc clean.
- The phone app (redesign worktree) still has to show `reason` and offer Retake first when `retake` is true.

## 2026-12-25 (evening): studio face from all of the person's photos, and a prompt for a real person
- Lab on the founder's gym, fitting-room and beach photos (same seed; mean face match over his 4 photos):
  A today's prompt 0.35 / 0.38 / 0.29; B prompt words only 0.37 / 0.32 / 0.29; C words + his night photo's face as a
  second close-up 0.45 / 0.45 / 0.47 (his real photos match each other at 0.54-0.66). C: curly hair and his fuller
  beard instead of a slicked-back generic model; skin still drawn lighter. The founder: "acceptable so far".
- AI: the studio prompt asks for "a real person", "not a fashion model: do not beautify", ignores a mirror selfie's
  phone, keeps the skin tone never lighter, and names hair/facial hair voted over the person's photos by the local
  vision model (physique.head_words; skin is not read: the 2B model called him fair twice and dark twice). Face
  close-ups: the photo's own first, then the clearest front-on face from their other photos.
- API: runStudio sends up to 3 of the same user's other real photos (ACTIVE, sourceAssetId null) as `others`; the
  same external_consent flag covers them (no consent: nothing leaves the PC).
- Tests: services/ai 184 passed, 1 skipped; apps/api e2e 51/51 (others: never a studio photo, another user's photo
  or the photo itself; mutation-checked), unit 20/20, tsc clean.
- Real flow on :8100 (946c617, his other 3 photos as others, seed 43): gym OK (mean 0.45, 54 s), beach OK (0.429,
  47 s), fitting room rejected (its face was pasted back at 0.438 < 0.75), night rejected (mean 0.351; none of his
  other photos is front-on, so it has only its own close-up). The reject reason now says "pasted face match" when
  that is the cause (it read "0.438 below 0.42").
