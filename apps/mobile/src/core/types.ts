// Mirrors API responses used by the app. Kept UI-agnostic.
export type JobStatus = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'TIMED_OUT' | 'CANCELLED';
export interface Job { id: string; type: string; status: JobStatus; result?: any; error?: string | null }
export interface Category { slug: string; name: string }
export interface WardrobeItem {
  id: string; name: string; brand?: string | null; colors: string[]; pattern?: string | null; status: 'PROCESSING' | 'READY' | 'FAILED';
  originalAssetId?: string | null; processedAssetId?: string | null; category?: Category | null; isFavorite?: boolean;
  /** The piece on an invisible mannequin, seen from the front (transparent background): what the mannequin wears. */
  frontAssetId?: string | null;
  aiLabels?: { isMock?: boolean; provider?: string; confidence?: number; attributes?: { type?: string | null } | null; shape?: Record<string, unknown> | null } | null; userCorrected: boolean; priceMinor?: number | null; currency?: string | null;
}
export interface Outfit {
  id: string; name: string; occasion?: string | null; season?: string | null; isFavorite: boolean; items: { wardrobeItemId: string; item: Piece }[];
  /** PARTNER: a look the user's partner put together for them (notes = the partner's note). */
  source?: 'MANUAL' | 'AI_SUGGESTION' | 'PARTNER' | string; notes?: string | null; createdAt?: string;
}
export interface ImportPreview {
  supported: boolean; sourceUrlId: string; reason?: string; fallback?: 'image_upload'; name?: string; brand?: string; category?: string;
  priceMinor?: number; currency?: string; imageUrls?: string[]; variants?: { id: string; name?: string; color?: string; size?: string; imageUrls: string[] }[];
}
export interface TryOnResult { id: string; assetId: string; isMock: boolean; disclaimer: string; provider: string; editOfId?: string | null; instruction?: string | null }
export interface TryOnRequest { id: string; status: 'PENDING' | 'COMPLETED' | 'FAILED'; results: TryOnResult[] }
export interface Piece { id: string; name: string; processedAssetId?: string | null; originalAssetId?: string | null; frontAssetId?: string | null; category?: Category | null; colors?: string[]; status?: string; brand?: string | null }
/** One entry of the try-on history: the request, its results and the pieces that were tried on. */
export interface TryOnEntry extends TryOnRequest { personAssetId: string; garmentItemIds: string[]; outfitId?: string | null; outfitName?: string | null; createdAt: string; archivedAt?: string | null; pieces: Piece[] }
export interface Me {
  id: string; email: string;
  profile: {
    displayName?: string | null; bodySetupMode: string; unitSystem: string;
    /** Try-on dress rules the user confirmed (null = not confirmed yet). */
    baseLayer?: BaseLayer | null; hijab?: boolean | null; child?: boolean | null;
    /** What the local AI suggested from the last try-on photo; confirmed values win. */
    styleHints?: { hijab?: boolean; child?: boolean; baseLayer?: BaseLayer | ''; assetId?: string; at?: string } | null;
  };
  preference: { styles: string[]; favoriteColors: string[]; avoidColors: string[]; occasions: string[] };
  measurements: { values: Record<string, number>; updatedAt: string } | null;
}
export interface Suggestion { itemIds: string[]; reason: string; score: number }
export interface Quota { kind: string; limit: number; used: number }
export type PoseId = 'front_relaxed' | 'three_quarter' | 'hands_in_pockets' | 'hands_on_hips' | 'walking';
/** One AI pose of the user's photo, waiting to be kept (as a try-on photo) or discarded. */
export interface PoseSuggestion { assetId: string; pose: PoseId; label: string; identityScore: number | null; provider: string | null }
export interface PoseResult { suggestions: PoseSuggestion[]; notPossible: { pose: string; label: string }[]; disclaimer: string }
export type BaseLayer = 'boxers' | 'bra_briefs';

/** The active plan. premium unlocks couple dressing (one premium partner covers both). */
export interface Plan { code: string; name: string; premium: boolean }

/** Couple dressing. The partner is shown by the name they chose, never by email. */
export interface CoupleStatus {
  /** My code to share, as XXXX-XXXX. It works once: connecting spends it. */
  code: string;
  premium: { me: boolean; partner: boolean };
  /** Connected and at least one of the two is premium. */
  access: boolean;
  partner: { name: string | null; since: string } | null;
  /** Looks from my partner waiting for my answer. */
  pending: number;
}
export type SuggestionStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED';
export interface PartnerSuggestion {
  id: string; status: SuggestionStatus; name: string; occasion?: string | null; note?: string | null; createdAt: string; respondedAt?: string | null;
  /** Set for the recipient once kept: the look in their closet. */
  outfitId: string | null;
  /** The look the recipient is asked to wear (their own pieces). */
  pieces: Piece[];
  /** What the sender wears with it, for a matching look (the sender's pieces). */
  withPieces: Piece[];
}
export type CoupleMode = 'matching' | 'coordinated';
/** A look for both: my pieces, my partner's pieces, the colours they share and why they go together. */
export interface CoupleLook { mine: string[]; theirs: string[]; shared: string[]; reason: string; score: number }
export interface CoupleLooks { mode: CoupleMode; looks: CoupleLook[]; missing: ('mine' | 'theirs')[] }

/** Today's ready-made looks (GET /v1/today/feed): by occasion, around the newest piece, unworn pieces, matching a partner. */
export interface FeedLook { itemIds: string[]; reason: string }
export interface FeedPair { mine: FeedLook; theirs: FeedLook; reason: string }
export interface FeedSection { id: 'work' | 'weekend' | 'dinner' | 'date' | 'new' | 'unworn' | 'couple' | (string & {}); title: string; looks: FeedLook[]; pairs?: FeedPair[] }
/** A piece of a feed look as the app draws it; mine = false for the partner's closet pieces. */
export interface FeedCard { id: string; name: string; processedAssetId: string | null; originalAssetId: string | null; category: Category | null; mine: boolean }
export interface TodayFeed { day: number; season: string; sections: FeedSection[]; pieces: Record<string, FeedCard>; partner: { name: string | null } | null }
