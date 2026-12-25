import * as Crypto from 'expo-crypto';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import type { Shape, WornKind } from '@istyles/mannequin';
import { api, imageDataUrl, uploadImage } from './api';
import type { BaseLayer, Category, CoupleLooks, CoupleMode, CoupleStatus, ImportPreview, Job, Me, Outfit, PartnerSuggestion, Piece, Plan, PoseId, Quota, TodayFeed, TryOnEntry, TryOnRequest, WardrobeItem } from './types';

export type Picked = { uri: string; mimeType?: string; fileName?: string | null };
const file = (p: Picked) => ({ uri: p.uri, mimeType: p.mimeType, name: p.fileName ?? 'image.jpg' });

/**
 * Downscales a photo before upload: the AI uses at most ~768 px of a piece and ~2000 px of a person, so anything
 * bigger only costs upload time (it matters off the home Wi-Fi). Falls back to the original if resizing fails.
 */
async function shrink(p: Picked, maxSide: number): Promise<Picked> {
  try {
    const first = await ImageManipulator.manipulate(p.uri).renderAsync();
    const big = Math.max(first.width, first.height);
    const ctx = ImageManipulator.manipulate(p.uri);
    if (big > maxSide) ctx.resize(first.width >= first.height ? { width: maxSide } : { height: maxSide });
    const out = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
    return { uri: out.uri, mimeType: 'image/jpeg', fileName: 'photo.jpg' };
  } catch { return p; }
}
export const newIdempotencyKey = () => Crypto.randomUUID();

export const auth = {
  register: (email: string, password: string) => api<{ token: string }>('/auth/register', { body: { email, password } }),
  login: (email: string, password: string) => api<{ token: string }>('/auth/login', { body: { email, password } }),
  logout: () => api<void>('/auth/logout', { method: 'POST' }),
};

export const profile = {
  me: () => api<Me>('/me'),
  update: (b: Partial<{ displayName: string | null; bodySetupMode: string; unitSystem: string; baseLayer: BaseLayer | null; hijab: boolean | null; child: boolean | null }>) => api('/me/profile', { method: 'PUT', body: b }),
  setPreferences: (b: Partial<Me['preference']>) => api('/me/preferences', { method: 'PUT', body: b }),
  setMeasurements: (m: Record<string, number>) => api('/me/measurements', { body: m }),
  uploadBodyPhoto: async (p: Picked, purpose: 'measurement' | 'tryon') =>
    uploadImage<{ id: string; studioJobId?: string | null }>(`/assets?kind=${purpose === 'tryon' ? 'BODY_PHOTO_TRYON' : 'BODY_PHOTO_MEASUREMENT'}`, file(await shrink(p, 2000))),
  /** sourceAssetId set = an AI studio photo made from that upload (the upload itself is kept out of this list). */
  bodyPhotos: () => api<{ id: string; kind: string; sourceAssetId?: string | null }[]>('/assets?kind=BODY_PHOTO_TRYON'),
  consents: () => api<Record<string, { granted: boolean }>>('/me/consents'),
  setConsent: (type: string, granted: boolean) => api('/me/consents', { body: { type, granted } }),
  quota: () => api<Quota[]>('/me/quota'),
  plan: () => api<Plan>('/me/plan'),
  deleteAccount: (password: string) => api('/me', { method: 'DELETE', body: { password, confirm: 'DELETE' } }),
  deleteAsset: (id: string) => api<void>(`/assets/${id}`, { method: 'DELETE' }),
  /** Advisory check of a try-on photo, run on this machine. available=false: checker offline, show tips only. */
  checkGarmentPhoto: async (p: Picked) => uploadImage<{ available: boolean; usable?: boolean; issues: string[]; advice: string[] }>('/assets/garment-photo-check', file(await shrink(p, 1200))),
  checkPhoto: (id: string) => api<{ available: boolean; usable?: boolean; issues: string[]; advice: string[] }>(`/assets/${id}/photo-check`, { method: 'POST' }),
};

export const wardrobe = {
  categories: () => api<Category[]>('/wardrobe/categories'),
  list: (q: { category?: string; favorite?: boolean } = {}) =>
    api<WardrobeItem[]>(`/wardrobe/items?${new URLSearchParams({ ...(q.category ? { category: q.category } : {}), ...(q.favorite ? { favorite: 'true' } : {}) })}`),
  get: (id: string) => api<WardrobeItem>(`/wardrobe/items/${id}`),
  addFromImage: async (p: Picked, fields: { name?: string; categorySlug?: string }) => {
    const asset = await uploadImage<{ id: string }>('/assets?kind=GARMENT_ORIGINAL', file(await shrink(p, 1200)));
    return api<{ item: WardrobeItem; jobId: string }>('/wardrobe/items', { body: { assetId: asset.id, ...fields } });
  },
  update: (id: string, b: Partial<{ name: string; brand: string | null; categorySlug: string | null; colors: string[]; pattern: string | null }>) =>
    api<WardrobeItem>(`/wardrobe/items/${id}`, { method: 'PATCH', body: b }),
  remove: (id: string) => api<void>(`/wardrobe/items/${id}`, { method: 'DELETE' }),
  /** Process a piece that failed again: only when the user asks for it. */
  retry: (id: string) => api<{ jobId: string }>(`/wardrobe/items/${id}/retry`, { method: 'POST' }),
  favorite: (id: string, on: boolean) => api(`/wardrobe/items/${id}/favorite`, { method: on ? 'PUT' : 'DELETE' }),
  importPreview: (url: string) => api<ImportPreview>('/wardrobe/import', { body: { url }, timeoutMs: 30_000 }),
  importConfirm: (sourceUrlId: string, b: { imageUrl: string; variantId?: string; name?: string }) =>
    api<{ item: WardrobeItem; jobId: string }>(`/wardrobe/import/${sourceUrlId}/confirm`, { body: b, timeoutMs: 30_000 }),
};

export const outfits = {
  list: () => api<Outfit[]>('/outfits'),
  create: (b: { name: string; occasion?: string; itemIds: string[] }) => api<Outfit>('/outfits', { body: b }),
  update: (id: string, b: Partial<{ name: string; itemIds: string[]; isFavorite: boolean }>) => api<Outfit>(`/outfits/${id}`, { method: 'PATCH', body: b }),
  remove: (id: string) => api<void>(`/outfits/${id}`, { method: 'DELETE' }),
  saveLook: (b: { outfitId?: string; tryOnResultId?: string }) => api('/looks', { body: b }),
};

export const ai = {
  recommend: (b: { occasion?: string; season?: string; count?: number }) => api<{ jobId: string }>('/recommendations', { body: { ...b, idempotencyKey: newIdempotencyKey() } }),
  tryOn: (b: { personAssetId: string; garmentItemIds: string[]; outfitId?: string; idempotencyKey: string; useMeasurements?: boolean }) =>
    api<{ requestId: string; jobId: string; deduplicated: boolean; notShown?: { id: string; name: string; reason?: string }[] }>('/tryon', { body: b }),
  getTryOn: (id: string) => api<TryOnRequest>(`/tryon/${id}`),
  history: () => api<TryOnEntry[]>('/tryon'),
  archived: () => api<TryOnEntry[]>('/tryon?archived=true'),
  archiveTryOn: (id: string) => api<{ id: string; archivedAt: string | null }>(`/tryon/${id}/archive`, { method: 'POST' }),
  unarchiveTryOn: (id: string) => api<{ id: string; archivedAt: string | null }>(`/tryon/${id}/unarchive`, { method: 'POST' }),
  /** Today's look, picked on the server, and its try-on (rendered ahead of time on the home PC). */
  feed: () => api<TodayFeed>('/today/feed'),
  today: () => api<{ day: number; outfit: { id: string } | null; tryOn: { id: string; status: 'PENDING' | 'COMPLETED' } | null; reason: string | null }>('/today'),
  removeTryOn: (id: string) => api<void>(`/tryon/${id}`, { method: 'DELETE' }),
  job: (id: string) => api<Job>(`/jobs/${id}`),
};

/** Pose suggestions: the same person and clothes in other poses, made from one of the user's try-on photos. */
export const poses = {
  start: (personAssetId: string, idempotencyKey: string, which?: PoseId[]) =>
    api<{ jobId: string; deduplicated: boolean }>('/poses', { body: { personAssetId, idempotencyKey, ...(which?.length ? { poses: which } : {}) } }),
  /** Suggestions not kept or discarded yet (they are removed after a day), newest first. */
  waiting: () => api<{ id: string; createdAt: string }[]>('/assets?kind=BODY_POSE_SUGGESTION'),
  /** (Re)make the AI studio photo from an uploaded photo of you. */
  studio: (personAssetId: string) => api<{ jobId: string; deduplicated: boolean }>('/poses/studio', { body: { personAssetId } }),
  keep: (assetId: string) => api<{ id: string; kind: string }>(`/poses/${assetId}/keep`, { method: 'POST' }),
  discard: (assetId: string) => api<void>(`/assets/${assetId}`, { method: 'DELETE' }),
};

/**
 * Couple dressing (premium): connect with a partner's code, see each other's closet pieces, send looks to each other
 * and get looks made for both. 402 = neither partner is premium; 409 = not connected (or already connected).
 */
export const couple = {
  status: () => api<CoupleStatus>('/couple'),
  /** A new code; the old one stops working. */
  newCode: () => api<{ code: string }>('/couple/code', { method: 'POST' }),
  link: (code: string) => api<CoupleStatus>('/couple/link', { body: { code } }),
  unlink: () => api<void>('/couple', { method: 'DELETE' }),
  /** The partner's closet: pieces only (never body photos, try-ons or measurements). */
  closet: () => api<(Piece & { colors: string[]; status: string })[]>('/couple/closet'),
  suggestions: () => api<{ received: PartnerSuggestion[]; sent: PartnerSuggestion[] }>('/couple/suggestions'),
  suggest: (b: { itemIds: string[]; withItemIds?: string[]; saveMine?: boolean; name?: string; occasion?: string; note?: string }) =>
    api<{ id: string; status: string; name: string; outfitId: string | null }>('/couple/suggestions', { body: b }),
  accept: (id: string) => api<{ outfitId: string }>(`/couple/suggestions/${id}/accept`, { method: 'POST' }),
  decline: (id: string) => api<{ id: string; status: 'DECLINED' }>(`/couple/suggestions/${id}/decline`, { method: 'POST' }),
  withdraw: (id: string) => api<void>(`/couple/suggestions/${id}`, { method: 'DELETE' }),
  looks: (b: { mode: CoupleMode; occasion?: string; season?: string; count?: number }) => api<CoupleLooks>('/couple/looks', { body: b, timeoutMs: 30_000 }),
};

export type ChangeKind = 'item' | 'photo' | 'tryon';
export interface ChangeInfo { used: number; limit: number; remaining: number; tip: string | null }
/** "Change this picture": a limited number of AI edits per product photo or AI studio photo. */
export const changes = {
  info: (kind: ChangeKind, id: string) => api<ChangeInfo>(`/changes/${kind}/${id}`),
  make: (kind: ChangeKind, id: string, instruction: string) =>
    api<ChangeInfo & { jobId: string }>(`/changes/${kind}/${id}`, { method: 'POST', body: { instruction } }),
};

/** Poll a job until it finishes or the client-side deadline passes (server also enforces its own timeout). */
export async function waitForJob(id: string, { intervalMs = 1000, deadlineMs = 330_000 } = {}): Promise<Job> {
  const end = Date.now() + deadlineMs;
  for (;;) {
    const j = await ai.job(id);
    if (!['QUEUED', 'RUNNING'].includes(j.status)) return j;
    if (Date.now() > end) throw new Error('Still processing. Check again later.');
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

/** The user's mannequin body: a shape from the character sliders, and the preset it started from. */
export type MannequinShape = Shape & { preset?: string };

/** The mannequin (no AI): the user's own body shape (private), and closet pieces measured and cut out for it. */
export const mannequin = {
  shape: () => api<{ shape: MannequinShape | null }>('/me/mannequin'),
  setShape: (s: MannequinShape) => api<{ shape: MannequinShape }>('/me/mannequin', { method: 'PUT', body: s }),
  /** Where the piece's shoulders, sleeves, hem, waist and legs are in its picture, for this kind of piece. */
  fit: (assetId: string, kind: WornKind) => api<unknown>(`/assets/${assetId}/fit?kind=${kind}`),
  /** The piece alone on transparency, for the viewer page. */
  cutout: (assetId: string) => imageDataUrl(`/assets/${assetId}/content?cutout=1&w=640`),
  /** The piece's front view on an invisible mannequin (already on transparency). */
  front: (assetId: string) => imageDataUrl(`/assets/${assetId}/content?w=960`),
};
