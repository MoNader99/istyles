import * as Crypto from 'expo-crypto';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { api, uploadImage } from './api';
import type { BaseLayer, Category, ImportPreview, Job, Me, Outfit, PoseId, Quota, TryOnEntry, TryOnRequest, WardrobeItem } from './types';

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
