// Reads the full ingredient list from a brand's own product page (Shopify gives none).
// Rules kept from the page reader: robots.txt respected, a list must be complete (6+ items, clear end) or we return null.
import { parseProductPage } from './parse.ts';

export type IngredientReader = (pageUrl: string) => Promise<string | null>;

/** Cached for a day (ingredient lists rarely change); misses are remembered for an hour so a blocked site is not hit on every request. */
export function makeIngredientReader(fetchHtml: (url: string) => Promise<string>, now: () => number = Date.now, hitMs = 24 * 3600_000, missMs = 3600_000): IngredientReader {
  const cache = new Map<string, { at: number; ttl: number; value: string | null }>();
  const inflight = new Map<string, Promise<string | null>>();
  return async (pageUrl) => {
    const key = pageUrl.split('?')[0]!;
    const hit = cache.get(key);
    if (hit && now() - hit.at < hit.ttl) return hit.value;
    let p = inflight.get(key);
    if (!p) {
      p = (async () => {
        let value: string | null = null;
        try { value = parseProductPage(await fetchHtml(key), key).ingredients_text; } catch { value = null; }
        cache.set(key, { at: now(), ttl: value ? hitMs : missMs, value });
        return value;
      })().finally(() => inflight.delete(key));
      inflight.set(key, p);
    }
    return p;
  };
}
