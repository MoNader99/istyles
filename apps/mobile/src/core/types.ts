// Mirrors API responses used by the app. Kept UI-agnostic.
export type JobStatus = 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'TIMED_OUT' | 'CANCELLED';
export interface Job { id: string; type: string; status: JobStatus; result?: any; error?: string | null }
export interface Category { slug: string; name: string }
export interface WardrobeItem {
  id: string; name: string; brand?: string | null; colors: string[]; pattern?: string | null; status: 'PROCESSING' | 'READY' | 'FAILED';
  originalAssetId?: string | null; processedAssetId?: string | null; category?: Category | null; isFavorite?: boolean;
  aiLabels?: { isMock?: boolean; provider?: string; confidence?: number } | null; userCorrected: boolean; priceMinor?: number | null; currency?: string | null;
}
export interface Outfit { id: string; name: string; occasion?: string | null; season?: string | null; isFavorite: boolean; items: { wardrobeItemId: string; item: Piece }[] }
export interface ImportPreview {
  supported: boolean; sourceUrlId: string; reason?: string; fallback?: 'image_upload'; name?: string; brand?: string; category?: string;
  priceMinor?: number; currency?: string; imageUrls?: string[]; variants?: { id: string; name?: string; color?: string; size?: string; imageUrls: string[] }[];
}
export interface TryOnResult { id: string; assetId: string; isMock: boolean; disclaimer: string; provider: string; editOfId?: string | null; instruction?: string | null }
export interface TryOnRequest { id: string; status: 'PENDING' | 'COMPLETED' | 'FAILED'; results: TryOnResult[] }
export interface Piece { id: string; name: string; processedAssetId?: string | null; originalAssetId?: string | null; category?: Category | null }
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
