import { lookup as dnsLookup } from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import type { LookupFunction } from 'node:net';
import ipaddr from 'ipaddr.js';
import { env } from '../config/env.js';

export class FetchBlockedError extends Error {}
/** Security-policy violation (bad scheme, credentials, private/internal destination). Always a hard 400. */
export class UrlRejectedError extends FetchBlockedError {}
const testHosts = () => new Set(env().NODE_ENV === 'test' ? env().IMPORT_TEST_ALLOW_HOSTS.split(',').filter(Boolean) : []);

export interface SafeFetchOptions {
  maxBytes: number;
  timeoutMs?: number;
  accept: string;
  allowedTypes: RegExp;
  maxRedirects?: number;
}
export interface SafeFetchResult {
  finalUrl: URL;
  status: number;
  contentType: string;
  body: Buffer;
}

/** Only public unicast addresses. Blocks loopback, RFC1918, link-local (cloud metadata), CGNAT, ULA, multicast, reserved. */
export function isPublicAddress(addr: string): boolean {
  if (!ipaddr.isValid(addr)) return false;
  let ip = ipaddr.parse(addr);
  if (ip.kind() === 'ipv6' && (ip as ipaddr.IPv6).isIPv4MappedAddress()) ip = (ip as ipaddr.IPv6).toIPv4Address();
  return ip.range() === 'unicast';
}

export function validateUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new UrlRejectedError('Invalid URL');
  }
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const allowHttp = testHosts().has(host); // exact-host test allowlist only
  if (u.protocol !== 'https:' && !(allowHttp && u.protocol === 'http:')) throw new UrlRejectedError('Only https URLs are allowed');
  if (u.username || u.password) throw new UrlRejectedError('Credentials in URL are not allowed');
  if (u.port && !allowHttp && u.port !== '443') throw new UrlRejectedError('Non-standard ports are not allowed');
  if (raw.length > 2048) throw new UrlRejectedError('URL too long');
  if (ipaddr.isValid(host) && !allowHttp && !isPublicAddress(host)) throw new UrlRejectedError('Destination not allowed');
  if (!allowHttp && (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')))
    throw new UrlRejectedError('Destination not allowed');
  return u;
}

/** Resolve + check in the same lookup the socket uses (no DNS-rebinding TOCTOU gap). */
const guardedLookup: LookupFunction = (hostname, options, cb) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addrs) => {
    if (err) return cb(err, '', 4);
    const list = addrs as unknown as { address: string; family: number }[];
    if (!testHosts().has(hostname) && (list.length === 0 || list.some((a) => !isPublicAddress(a.address))))
      return cb(new UrlRejectedError('Destination not allowed'), '', 4);
    if ((options as { all?: boolean }).all) return (cb as unknown as (e: null, a: typeof list) => void)(null, list);
    cb(null, list[0].address, list[0].family);
  });
};

function once(url: URL, o: SafeFetchOptions, signal: AbortSignal): Promise<SafeFetchResult & { location?: string }> {
  return new Promise((resolve, reject) => {
    const mod = url.protocol === 'https:' ? https : http;
    const req = mod.request(
      url,
      {
        method: 'GET',
        lookup: guardedLookup,
        signal,
        headers: {
          'User-Agent': 'IStylesImporter/0.1 (+personal wardrobe import; respects robots.txt)',
          Accept: o.accept,
          'Accept-Encoding': 'identity',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          return resolve({ finalUrl: url, status, contentType: '', body: Buffer.alloc(0), location: res.headers.location });
        }
        const contentType = String(res.headers['content-type'] ?? '').toLowerCase();
        if (status >= 200 && status < 300 && !o.allowedTypes.test(contentType)) {
          res.destroy();
          return reject(new FetchBlockedError(`Unexpected content type: ${contentType.slice(0, 60)}`));
        }
        const declared = Number(res.headers['content-length'] ?? 0);
        if (declared > o.maxBytes) {
          res.destroy();
          return reject(new FetchBlockedError('Response too large'));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (c: Buffer) => {
          size += c.length;
          if (size > o.maxBytes) {
            res.destroy();
            reject(new FetchBlockedError('Response too large'));
          } else chunks.push(c);
        });
        res.on('end', () => resolve({ finalUrl: url, status, contentType, body: Buffer.concat(chunks) }));
        res.on('error', reject);
      },
    );
    req.on('error', reject);
    req.end();
  });
}

export async function safeFetch(raw: string, o: SafeFetchOptions): Promise<SafeFetchResult> {
  const signal = AbortSignal.timeout(o.timeoutMs ?? 8000);
  let url = validateUrl(raw);
  for (let i = 0; i <= (o.maxRedirects ?? 3); i++) {
    const r = await once(url, o, signal).catch((e: Error) => {
      if (e instanceof FetchBlockedError) throw e;
      if (e.name === 'TimeoutError' || e.name === 'AbortError') throw new FetchBlockedError('Request timed out');
      throw new FetchBlockedError(`Fetch failed: ${(e as { code?: string }).code ?? e.message}`.slice(0, 120));
    });
    if (!r.location) return r;
    url = validateUrl(new URL(r.location, url).toString()); // re-validate every hop
  }
  throw new FetchBlockedError('Too many redirects');
}

/** Minimal robots.txt check for our UA and '*'. Missing/unreadable robots => allowed. */
export async function robotsAllows(url: URL): Promise<boolean> {
  try {
    const r = await safeFetch(`${url.origin}/robots.txt`, {
      maxBytes: 256_000, accept: 'text/plain', allowedTypes: /text\/plain|^$/, timeoutMs: 4000,
    });
    if (r.status !== 200) return true;
    let applies = false;
    const rules: string[] = [];
    for (const line of r.body.toString('utf8').split(/\r?\n/)) {
      const [k, ...rest] = line.split('#')[0].split(':');
      const key = k?.trim().toLowerCase();
      const val = rest.join(':').trim();
      if (key === 'user-agent') applies = val === '*' || val.toLowerCase().includes('istyles');
      else if (applies && key === 'disallow' && val) rules.push(val);
    }
    return !rules.some((p) => url.pathname.startsWith(p));
  } catch {
    return true;
  }
}
