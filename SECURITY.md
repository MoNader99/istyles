# Security & privacy

## Implemented (tested in apps/api/test)
- Passwords: argon2id (19 MiB, t=2). Login does dummy-hash work for unknown emails (timing).
- Sessions: 256-bit opaque bearer tokens; only SHA-256 stored; expiry; logout / logout-all revoke. Mobile stores token in Keychain/Keystore (`expo-secure-store`, WHEN_UNLOCKED_THIS_DEVICE_ONLY).
- Global auth guard (deny by default, `@Public()` opt-out). Every query filters by `userId`; other users' resources return 404 (no existence oracle).
- Uploads: magic-byte type check (jpeg/png/webp/avif), size limit, pixel limit, decode + re-encode (drops EXIF/GPS/XMP and polyglot payloads), max 4096 px.
- Encryption at rest: per-asset random AES-256-GCM data key, wrapped by `STORAGE_MASTER_KEY`. Storage driver only sees ciphertext. Measurements encrypted in DB.
- Deletion: asset delete removes ciphertext and wipes wrapped key (crypto-shred); account delete purges files + cascades all rows; pseudonymous receipt kept.
- URL import (SSRF): https only, no credentials, port 443, blocks loopback/private/link-local (cloud metadata)/CGNAT/ULA/multicast incl. IPv4-mapped IPv6; DNS checked inside the socket lookup (no rebinding gap); every redirect re-validated (max 3); 8 s timeout; size caps; content-type checks; robots.txt honored; confirm step only fetches images from the stored preview (no open proxy).
- Rate limiting: global 300/min/IP; register 5/min; login 10/min; import 20/min.
- Headers: nosniff, no-referrer, frame DENY, `Cache-Control: private, no-store` on images; JSON body 100 kB.
- SQL injection: Prisma parameterized queries; raw SQL only via tagged templates.
- Security events: metadata only (type, hashed IP, ids). Never tokens, passwords, images, measurements.
- No admin UI or endpoint lists or serves other users' images.
- Secrets: `.env` (0600, git-ignored); `.env.example` has no values.

## Honest limits (read this)
- This is **application-level** protection, not zero-access. Whoever controls the server and `STORAGE_MASTER_KEY` (today: the founder's Mac) can technically decrypt images. True zero-access would need client-side encryption with user-held keys, which conflicts with server-side AI processing. Do not market "even we can't see your photos" unless such an architecture is built and audited.
- The master key is in `.env` on the same disk as the data. Stage 2: move to a secret manager / separate key file, enable full-disk encryption, rotate keys (re-wrap data keys).
- Local dev uses HTTP over loopback/adb reverse. Any non-local deployment must be HTTPS only.
- Rate limiting is in-memory (single instance). Multi-instance needs a shared store.

## Dependency scanning
`pnpm audit --prod` (see TESTING.md for latest result).
