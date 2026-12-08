import type { Questionnaire } from '../types.ts';
import { avoidIngredients } from '../products/check.ts';
import type { FindResult, Market, ProductNeed, ProductSource } from '../products/types.ts';

/**
 * Remembers store results for a few hours so similar customers do not each pay for a search.
 * Contract: prices older than 24 h are stale, so keep the time well under that (default 6 h).
 * The key includes everything the safety checks depended on.
 */
export class CachedSource implements ProductSource {
  readonly name: string;
  private readonly inner: ProductSource;
  private readonly q: Questionnaire;
  private readonly store: Map<string, { at: number; value: FindResult }>;
  private readonly ttlMs: number;
  private readonly now: () => number;
  constructor(inner: ProductSource, q: Questionnaire, store: Map<string, { at: number; value: FindResult }>, ttlMs = 6 * 3600_000, now = Date.now) {
    this.inner = inner; this.q = q; this.store = store; this.ttlMs = ttlMs; this.now = now; this.name = `cached(${inner.name})`;
  }
  async find(need: ProductNeed, market: Market): Promise<FindResult> {
    const key = [market, need.search_text, [...avoidIngredients(this.q)].sort().join(','), this.q.sensitive_skin, need.include_out_of_stock ? 'oos' : ''].join('|');
    const hit = this.store.get(key);
    if (hit && this.now() - hit.at < this.ttlMs) return hit.value;
    const value = await this.inner.find(need, market);
    if (value.cards.length > 0) this.store.set(key, { at: this.now(), value });
    return value;
  }
}
