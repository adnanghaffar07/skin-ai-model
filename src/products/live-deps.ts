import { clientOptions, noLogs, withRetry, withTimeout, type GeminiAuth } from '../providers/gemini-client.ts';
import type { WebDeps } from './web-source.ts';

/** Pulls https links out of free text. Candidates only: the allow-list check happens later. */
export function extractUrls(text: string): string[] {
  const found = text.match(/https:\/\/[^\s<>()"'\]\[,]+/g) ?? [];
  return [...new Set(found.map((u) => u.replace(/[.;:!?]+$/, '')))];
}


/** Pages the search really found (grounding chunks), as opposed to links the model wrote from memory. Pure: picks the uris. */
export function groundingUris(chunks: unknown, max = 8): string[] {
  const out: string[] = [];
  if (!Array.isArray(chunks)) return out;
  for (const c of chunks) {
    const uri = (c as { web?: { uri?: unknown } })?.web?.uri;
    if (typeof uri === 'string' && uri.startsWith('https://') && !out.includes(uri)) out.push(uri);
    if (out.length >= max) break;
  }
  return out;
}

/** Google gives grounded pages as redirect links; ask the redirect where it leads (no page content is read). */
async function resolveGrounded(uris: string[]): Promise<string[]> {
  const resolved = await Promise.all(uris.map(async (u) => {
    try {
      if (new URL(u).host !== 'vertexaisearch.cloud.google.com') return u;
      const r = await fetch(u, { redirect: 'manual', signal: AbortSignal.timeout(4000) });
      const loc = r.headers.get('location');
      return loc && loc.startsWith('https://') ? loc : null;
    } catch { return null; }
  }));
  return resolved.filter((u): u is string => Boolean(u));
}

/** Very small robots.txt reader: true if `path` is blocked for all bots (User-agent: *). */
export function robotsBlocks(robotsTxt: string, path: string): boolean {
  let applies = false;
  for (const raw of robotsTxt.split(/\r?\n/)) {
    const line = raw.split('#')[0]!.trim();
    const [k, ...rest] = line.split(':');
    const key = k?.trim().toLowerCase();
    const val = rest.join(':').trim();
    if (key === 'user-agent') applies = val === '*';
    else if (applies && key === 'disallow' && val && path.startsWith(val)) return true;
  }
  return false;
}

/** Optional counters so a benchmark can report search cost and failures. */
export interface SearchStats { calls: number; errors: number; promptTokens: number; outputTokens: number; searchQueries: number }
/** Plain https page GET with a clear user agent, robots.txt check, time and size limits. Shared by the web reader and the ingredient reader. */
export function makeFetchHtml(timeoutMs = 15000): (url: string) => Promise<string> {
  const robots = new Map<string, string>();
  return async (url) => {
    const u = new URL(url);
    if (u.protocol !== 'https:') throw new Error('https only');
    if (!robots.has(u.host)) {
      try {
        const rr = await fetch(`${u.origin}/robots.txt`, { signal: AbortSignal.timeout(Math.min(timeoutMs, 10000)) });
        robots.set(u.host, rr.ok ? await rr.text() : '');
      } catch { robots.set(u.host, ''); }
    }
    if (robotsBlocks(robots.get(u.host)!, u.pathname)) throw new Error('blocked by robots.txt');
    const r = await fetch(url, { headers: { 'user-agent': 'ClaraSkinBot/0.1 (demo; product details lookup)', accept: 'text/html' }, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const html = await r.text();
    if (html.length > 2_000_000) throw new Error('page too large');
    return html;
  };
}

export const newSearchStats = (): SearchStats => ({ calls: 0, errors: 0, promptTokens: 0, outputTokens: 0, searchQueries: 0 });

/**
 * Real search + page fetch for WebProductSource.
 * search: Gemini with Google Search grounding. Sends ONLY the product query text, never a photo.
 * fetchHtml: plain https GET with a clear user agent, robots.txt check, 15s and 2 MB limits.
 * UNTESTED against the live web: brand sites may block bots or build pages with JavaScript.
 */
export function liveWebDeps(auth: GeminiAuth & { model: string }, stats?: SearchStats): WebDeps {
  const robots = new Map<string, string>();
  return {
    async search(query, market, hint) {
      // @ts-ignore optional dependency
      const { GoogleGenAI } = await import('@google/genai');
      const ai = new GoogleGenAI(clientOptions(auth));
      const country = market === 'CA' ? 'Canada' : 'the United States';
      let r;
      try {
        r = await withRetry(() => withTimeout(ai.models.generateContent({
          model: auth.model,
          contents: `Find up to 5 direct product pages on the official brand websites (not marketplaces, not articles) for: ${query}. ` +
            `Products must be sold in ${country}. Cosmetic or over-the-counter skincare only. ` +
            (hint?.prefer.length ? `Look only at these websites: ${hint.prefer.join(', ')}. ` : '') +
            (hint?.avoid.length ? `Do not use these websites: ${hint.avoid.join(', ')}. ` : '') +
            `Use only page addresses that you really found in the search results; never guess or build an address. ` +
            `Each page must be a single product page that matches the product type exactly. ` +
            `Reply with only the https URLs, one per line.`,
          config: { ...noLogs(auth), tools: [{ googleSearch: {} }] },
        }), 60000, 'Product search'));
      } catch (e) {
        if (stats) { stats.calls++; stats.errors++; }
        throw e;
      }
      if (stats) {
        stats.calls++;
        const u = r.usageMetadata;
        stats.promptTokens += u?.promptTokenCount ?? 0;
        stats.outputTokens += (u?.candidatesTokenCount ?? 0) + (u?.thoughtsTokenCount ?? 0);
        stats.searchQueries += r.candidates?.[0]?.groundingMetadata?.webSearchQueries?.length ?? 0;
      }
      const grounded = await resolveGrounded(groundingUris(r.candidates?.[0]?.groundingMetadata?.groundingChunks));
      return [...new Set([...grounded, ...extractUrls(r.text ?? '')])];
    },
    async fetchHtml(url) {
      const u = new URL(url);
      if (!robots.has(u.host)) {
        try {
          const rr = await fetch(`${u.origin}/robots.txt`, { signal: AbortSignal.timeout(10000) });
          robots.set(u.host, rr.ok ? await rr.text() : '');
        } catch { robots.set(u.host, ''); }
      }
      if (robotsBlocks(robots.get(u.host)!, u.pathname)) throw new Error('blocked by robots.txt');
      const r = await fetch(url, {
        headers: { 'user-agent': 'ClaraSkinBot/0.1 (demo; product details lookup)', accept: 'text/html' },
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const html = await r.text();
      if (html.length > 2_000_000) throw new Error('page too large');
      return html;
    },
  };
}
