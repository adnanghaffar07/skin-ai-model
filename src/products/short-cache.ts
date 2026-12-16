// A very short memory for Shopify search results, OFF unless SHOPIFY_CACHE_SECONDS is set (more than 0, at most 600).
// Why: every customer needs 5 to 6 store searches and Shopify allows about 5 searches a second, so the searches queue up.
// Most customers need the same searches ("gentle face cleanser", "face sunscreen SPF 30"), so remembering an answer for a few minutes removes most of the waiting.
// Safety: the key holds everything the safety checks used (the ingredients this customer must avoid, out-of-stock choice, the step and the search words),
// so a customer never gets a card that was checked for someone with a different avoid list. Empty answers and errors are never remembered.
// Cards keep their original fetched_at time. Fresh price and stock are still available from /v1/product-check.
// Before turning it on, confirm that Shopify's terms allow keeping search results for this long (they allow prices to be kept for up to 10 minutes).
import type { Questionnaire } from '../types.ts';
import { avoidIngredients } from './check.ts';
import { queryFor } from './shopify-source.ts';
import type { FindResult, Market, ProductNeed, ProductSource } from './types.ts';

export const MAX_CACHE_SECONDS = 600;

export class ShortCache {
  readonly entries = new Map<string, { at: number; value: FindResult }>();
  readonly pending = new Map<string, Promise<FindResult>>();
  readonly ttlMs: number;
  readonly max: number;
  constructor(ttlSeconds: number, max = 300) {
    this.ttlMs = Math.max(0, Math.min(MAX_CACHE_SECONDS, ttlSeconds)) * 1000;
    this.max = max;
  }
  get on(): boolean { return this.ttlMs > 0; }
}

export class ShortCachedSource implements ProductSource {
  readonly name: string;
  private readonly inner: ProductSource;
  private readonly q: Questionnaire;
  private readonly cache: ShortCache;
  private readonly now: () => number;
  constructor(inner: ProductSource, q: Questionnaire, cache: ShortCache, now: () => number = Date.now) {
    this.inner = inner; this.q = q; this.cache = cache; this.now = now; this.name = `short-cache(${inner.name})`;
  }
  async find(need: ProductNeed, market: Market): Promise<FindResult> {
    const c = this.cache;
    if (!c.on) return this.inner.find(need, market);
    const key = [market, need.item_code, queryFor(need), need.include_out_of_stock ? 'oos' : '', [...avoidIngredients(this.q)].sort().join(',')].join('|');
    const hit = c.entries.get(key);
    if (hit && this.now() - hit.at < c.ttlMs) return structuredClone(hit.value);
    if (hit) c.entries.delete(key);
    // The same search already running for another customer: wait for it instead of asking Shopify again.
    const running = c.pending.get(key);
    if (running) return structuredClone(await running);
    const p = this.inner.find(need, market);
    c.pending.set(key, p);
    try {
      const value = await p;
      if (value.cards.length > 0) {
        c.entries.set(key, { at: this.now(), value: structuredClone(value) });
        while (c.entries.size > c.max) c.entries.delete(c.entries.keys().next().value as string);
      }
      return value;
    } finally {
      if (c.pending.get(key) === p) c.pending.delete(key);
    }
  }
}
