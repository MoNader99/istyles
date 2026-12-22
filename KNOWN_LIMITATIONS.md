# Known limitations (honest status)

## Product / AI
- Try-on: the default `.env` provider is **mock** (labelled "MOCK PREVIEW" on the image and `isMock` in the API).
  The real local model (FASHN VTON, `AI_PROVIDER=local`) works but takes ~1 min per image on the M5. It handles
  1 garment, flat-lay/product garment photos only, at 576x864, and tops/outerwear/bottoms/dresses only. Logos and
  text on garments come out garbled. It uses ~7.5 GB of memory.
- Try-on is a visual approximation. It does not show physical fit, size or drape. Every result carries this disclaimer.
- Garment analysis (colour, pattern, category) uses simple heuristics, not a trained model. Users can correct it, and
  the AI never overwrites fields the user set.
- Background removal is not adopted yet (licence-clean candidate: BiRefNet, MIT, not yet evaluated).
- The stylist is rule-based (colour harmony, category, weather/occasion tags), not an LLM. No paid API is used.
- Body measurements are user-entered or skipped. There is no automatic estimation from photos.

## Security / privacy
- Encryption is application-level: the master key is in `apps/api/.env` on the same disk. Anyone with access to
  the Mac and that file can decrypt. This is **not** zero-knowledge.
- No admin UI exists. Database access (psql) can still see metadata, but not image contents without the key.
- Single machine, no TLS, loopback only. Not suitable for real users beyond the two founder test accounts.

## Platform
- iOS / iPadOS builds are not yet verified (blocked on the founder accepting the Xcode licence).
- Physical devices are not tested. See docs/DEVICES.md.
- `pnpm audit --prod`: 3 advisories in Expo build tooling (minimatch via @expo/fingerprint, plist). They are dev/build
  time only and not in the API runtime. They are left unpatched to avoid breaking Expo; revisit on the next Expo SDK.
- Retailer import parses OpenGraph / JSON-LD only. Sites that need JavaScript or block bots fall back to manual entry.
