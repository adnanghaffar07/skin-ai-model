// Downloads the photo from the signed link Clara sends (Option 2). Guarded: https only, no redirects, size and type limits.
import type { ScanInput } from '../types.ts';

const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|metadata\.google\.internal)$/i;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

export function checkImageUrl(raw: string, allowedHosts: string[] = []): URL {
  let u: URL;
  try { u = new URL(raw); } catch { throw new Error('photo link is not a valid URL'); }
  if (u.protocol !== 'https:') throw new Error('photo link must be https');
  const h = u.hostname;
  if (PRIVATE_HOST.test(h) || IPV4.test(h) || h.includes(':') || u.username || u.password) throw new Error('photo link host is not allowed');
  if (allowedHosts.length && !allowedHosts.some((a) => h === a || h.endsWith(`.${a}`))) throw new Error('photo link host is not on the allowed list');
  return u;
}

export function makeFetchImage(allowedHosts: string[] = [], maxBytes = 8_000_000, fetchFn: typeof fetch = fetch) {
  return async (raw: string): Promise<ScanInput> => {
    const u = checkImageUrl(raw, allowedHosts);
    const r = await fetchFn(u, { redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { accept: 'image/jpeg,image/png,image/webp' } });
    if (!r.ok) throw new Error(`photo download failed (${r.status})`);
    const type = (r.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (type !== 'image/jpeg' && type !== 'image/png' && type !== 'image/webp') throw new Error('photo must be jpeg, png or webp');
    const len = Number(r.headers.get('content-length') ?? 0);
    if (len > maxBytes) throw new Error('photo is too large');
    const bytes = new Uint8Array(await r.arrayBuffer());
    if (bytes.length === 0 || bytes.length > maxBytes) throw new Error('photo is empty or too large');
    return { imageBytes: bytes, mimeType: type };
  };
}
