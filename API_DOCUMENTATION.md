# API documentation

- Base URL (dev): `http://127.0.0.1:3000`, routes under `/v1` (except `/health`).
- Interactive docs: `/docs` (Swagger UI, non-production only). Machine-readable spec: `docs/openapi.json`
  (export again with `curl -s http://127.0.0.1:3000/docs-json -o docs/openapi.json`).
- Auth: `Authorization: Bearer <opaque session token>` from `/v1/auth/login`. Every route requires it except
  `/health`, `/v1/auth/register` and `/v1/auth/login`.
- Ownership: resources owned by another user return **404** (never 403), so their existence is not revealed.
- Errors: `400` validation or rejected URL, `401` no or invalid session, `402` quota exhausted or a Premium feature (body has `premium: true`),
  `404` not found or not owned, `403` missing consent, `409` email already registered, `413` file too large, `429` rate limited.
- Async work: AI endpoints return `{ jobId }`. Poll `GET /v1/jobs/{id}` until the status is `SUCCEEDED`, `FAILED`,
  `CANCELLED` or `TIMED_OUT`. Send a client-generated body `idempotencyKey` so a retried request
  returns the same job and is charged once.

| Area | Routes |
|---|---|
| Health | `GET /health` |
| Auth | `POST /v1/auth/{register,login,logout,logout-all}` |
| Assets (encrypted images) | `POST /v1/assets` (multipart `file`, `kind`), `GET /v1/assets`, `GET /v1/assets/{id}/content`, `DELETE /v1/assets/{id}` |
| Me | `GET/DELETE /v1/me` (delete needs `password` + `confirm:"DELETE"`), `PUT /v1/me/profile` (also try-on dress rules: `baseLayer` `boxers`/`bra_briefs`/null, `hijab` bool/null; `GET /v1/me` → `profile.styleHints` {hijab, baseLayer, assetId, at} is the local AI's suggestion from the last try-on photo, shown for the user to confirm), `PUT /v1/me/preferences`, `GET/POST /v1/me/measurements` (encrypted at rest), `GET/POST /v1/me/consents` |
| Billing | `GET /v1/me/quota`, `GET /v1/me/plan` {code, name, premium}, `GET /v1/me/ai-usage` |
| Jobs | `GET /v1/jobs/{id}`, `POST /v1/jobs/{id}/cancel` |
| Wardrobe | `GET /v1/wardrobe/categories`, `GET/POST /v1/wardrobe/items`, `GET/PATCH/DELETE /v1/wardrobe/items/{id}`, `PUT/DELETE /v1/wardrobe/items/{id}/favorite` |
| Retailer import | `POST /v1/wardrobe/import` (`{url}` gives a preview or `{fallback}`), `POST /v1/wardrobe/import/{sourceUrlId}/confirm` |
| Outfits & looks | `GET/POST /v1/outfits`, `GET/PATCH/DELETE /v1/outfits/{id}`, `GET/POST /v1/looks`, `DELETE /v1/looks/{id}` |
| Try-on | `POST /v1/tryon` (1 garment, needs consent), `GET /v1/tryon`, `GET /v1/tryon/{id}` (`isMock`, `disclaimer`) |
| Stylist | `POST /v1/recommendations` |
| Pose suggestions | `POST /v1/poses` {personAssetId, poses?} -> job; result.suggestions [{assetId, pose, label, identityScore}]; `POST /v1/poses/:assetId/keep` (becomes a try-on photo); discard with `DELETE /v1/assets/:id`. Unkept suggestions are removed after 24 h. |
| Studio photo | Automatic on every `BODY_PHOTO_TRYON` upload when the user has local consent; the upload response gains `studioJobId` (null = not started). Job result: `{studioAssetId, originalAssetId, pose, identityScore, label}` or `{studioAssetId: null, reason, rejected}`. The studio photo becomes the try-on photo, with `sourceAssetId` set (meaning AI-generated). The upload becomes `BODY_PHOTO_ORIGINAL`: not listed under try-on photos, and shredded when the studio photo is deleted. Re-run by hand: `POST /v1/poses/studio` {personAssetId}: deduplicated only while a studio job for that photo is queued or running; each later call is a new attempt with another seed. A failed job's result has `reasons: [{pose, reason}]`, where reason is `pose`, `identity`, `facial_hair` (comma-joined) or `no_model`. Turn off with `STUDIO_MODEL_ON_UPLOAD=off`. |
| Try-on dress rules | Each try-on sends `rules` {base_layer, hijab} (confirmed profile values, else the suggestion; an unconfirmed hijab suggestion applies). Underwear never comes off (only a garment that covers it replaces it); hijab users keep their head covering, and revealing pieces get a matching high-neck long-sleeve layering top and/or opaque leggings underneath (FLUX path; FASHN is used only when no layering is needed). Each result is checked by the local vision model (nudity, hair, bare skin); a failing result is never stored: the job fails with `This outfit can't be shown on your photo.` and the credit is refunded. Suggestions on upload: `DRESS_HINTS_ON_UPLOAD` (on). |
| Today | `GET /v1/today` (today's outfit and its try-on on the newest photo; null while none exists), `POST /v1/today/prerender` (render today's look now; idempotent per day) |
| Picture changes (AI edits) | `GET/POST /v1/changes/item/{itemId}`, `/v1/changes/tryon/{resultId}`, `/v1/changes/photo/{assetId}`: GET gives {used, limit, remaining, tip}; POST {instruction} gives {jobId, deduplicated, ...}; `402` when the picture's changes are used up |
| Couple dressing (Premium) | `GET /v1/couple` {code, premium {me, partner}, access, partner, pending}, `POST /v1/couple/code` (new code; the old one stops working), `POST /v1/couple/link` {code} (rate-limited), `DELETE /v1/couple` (either partner, any time; waiting suggestions go, saved outfits stay), `GET /v1/couple/closet`, `GET/POST /v1/couple/suggestions` {itemIds (partner's pieces), withItemIds?, saveMine?, name?, occasion?, note?}, `POST /v1/couple/suggestions/{id}/accept` (becomes the recipient's outfit; safe to repeat), `POST /v1/couple/suggestions/{id}/decline`, `DELETE /v1/couple/suggestions/{id}` (sender takes back a waiting one), `POST /v1/couple/looks` {mode `matching`/`coordinated`, occasion?, season?, count 1-8}. Closet, suggestions and looks need one premium partner, else `402`. A partner sees closet pieces only: never body photos, studio photos, measurements or try-ons. |
| Mannequin (no AI) | `GET/PUT /v1/me/mannequin` {base `feminine`/`masculine`, tone, height, weight, muscle, shoulders, bust, waist, belly, hips, butt, thighs, calves, arms, legs (each 0-1), preset?} (encrypted at rest, owner only; `shape: null` until saved). `GET /v1/assets/{id}/fit?kind=top\|outer\|dress\|bottom\|skirt\|shoes`: where a closet piece's shoulders, sleeves, hem, waist and legs are in its picture (plain image measuring; `measured: false` means template proportions). `GET /v1/assets/{id}/content?cutout=1`: the piece alone on transparency (PNG, ETag/304). Fit and cutout: the owner, or their connected partner for a closet piece. |
