import { File } from 'expo-file-system';
import { API_URL } from './config';

export class ApiError extends Error {
  constructor(public status: number, message: string, public body?: unknown) {
    super(message);
  }
}

let token: string | null = null;
let onUnauthorized: (() => void) | undefined;
export const setApiToken = (t: string | null) => { token = t; };
export const setUnauthorizedHandler = (fn: () => void) => { onUnauthorized = fn; };
export const authHeaders = (): Record<string, string> => (token ? { Authorization: `Bearer ${token}` } : {});

async function handle<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  const body = text ? JSON.parse(text) : undefined;
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized?.();
    const msg = typeof body?.message === 'string' ? body.message : Array.isArray(body?.issues) ? body.issues.map((i: { path: string; message: string }) => `${i.path}: ${i.message}`).join(', ') : `Request failed (${res.status})`;
    throw new ApiError(res.status, msg, body);
  }
  return body as T;
}

export async function api<T>(path: string, init: { method?: string; body?: unknown; timeoutMs?: number } = {}): Promise<T> {
  const res = await fetch(`${API_URL}/v1${path}`, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: init.body ? JSON.stringify(init.body) : undefined,
    signal: AbortSignal.timeout(init.timeoutMs ?? 20_000),
  });
  return handle<T>(res);
}

export async function uploadImage<T>(path: string, file: { uri: string; mimeType?: string; name?: string }): Promise<T> {
  const fd = new FormData();
  // Expo SDK 58 fetch needs a Blob-like part; expo-file-system File implements Blob (RN's {uri,name,type} is unsupported).
  fd.append('file', new File(file.uri) as unknown as Blob, file.name ?? 'upload.jpg');
  const res = await fetch(`${API_URL}/v1${path}`, { method: 'POST', headers: authHeaders(), body: fd, signal: AbortSignal.timeout(60_000) });
  return handle<T>(res);
}

/** `w` asks the server for a WebP thumbnail that wide (160, 320, 480, 640 or 960); omit it for the full image. */
export const assetUrl = (id: string, w?: number) => `${API_URL}/v1/assets/${id}/content${w ? `?w=${w}` : ''}`;

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function base64(b: Uint8Array): string {
  const parts: string[] = [];
  let out = '';
  let i = 0;
  for (; i + 2 < b.length; i += 3) {
    const v = (b[i] << 16) | (b[i + 1] << 8) | b[i + 2];
    out += B64[v >> 18] + B64[(v >> 12) & 63] + B64[(v >> 6) & 63] + B64[v & 63];
    if (out.length >= 1 << 16) { parts.push(out); out = ''; }
  }
  if (i < b.length) {
    const two = i + 1 < b.length;
    const v = (b[i] << 16) | ((two ? b[i + 1] : 0) << 8);
    out += B64[v >> 18] + B64[(v >> 12) & 63] + (two ? B64[(v >> 6) & 63] : '=') + '=';
  }
  parts.push(out);
  return parts.join('');
}

/** A signed-in image as a data: URL, for a WebView page (it cannot send the session header itself). */
export async function imageDataUrl(path: string): Promise<string> {
  const res = await fetch(`${API_URL}/v1${path}`, { headers: authHeaders(), signal: AbortSignal.timeout(30_000) });
  if (!res.ok) {
    if (res.status === 401 && token) onUnauthorized?.();
    throw new ApiError(res.status, `Picture failed (${res.status})`);
  }
  const type = res.headers.get('content-type')?.split(';')[0] || 'image/png';
  return `data:${type};base64,${base64(new Uint8Array(await res.arrayBuffer()))}`;
}
