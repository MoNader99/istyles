# Database schema
Source of truth: `apps/api/prisma/schema.prisma`; migrations in `apps/api/prisma/migrations`.

- Identity: User, Session (hashed tokens).
- Profile: Profile (bodySetupMode, child, mannequinEnc = encrypted mannequin shape, owner only), BodyMeasurement (encrypted payload, history via isCurrent), UserPreference.
- Assets: Asset (kind, sha256, storageKey, wrappedKey, isSynthetic, status/tombstone).
- Wardrobe: GarmentCategory (tree), WardrobeItem (original + processed asset, aiLabels separate from user fields, userCorrected),
  GarmentSourceUrl, ProductVariant, FavoriteItem.
- Outfits: Outfit, OutfitItem (ordered), SavedLook.
- AI: AiJob (queue; unique userId+idempotencyKey), TryOnRequest, TryOnResult (isMock, disclaimer), AiUsage (cost micros).
- Billing prep: SubscriptionPlan, UserEntitlement, CreditLedger (unique jobId = one charge per job).
- Couple dressing: PartnerCode (one per user, normalized), Couple + CoupleMember (two members), PartnerSuggestion
  (a look from the partner's closet, optional matching half for the sender; PENDING, ACCEPTED or DECLINED; outfitId once accepted).
- Privacy: ConsentRecord (append-only, latest wins), SecurityEvent (metadata only), DataDeletionRequest (no FK; survives deletion).
- Future: Retailer, RetailProduct.
All user-owned tables cascade on user delete.
