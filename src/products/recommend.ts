import type { Routine } from '../types.ts';
import { routineToNeeds } from './needs.ts';
import type { FindResult, Market, ProductCard, ProductNeed, ProductSource } from './types.ts';

export interface ProductSuggestion {
  need: ProductNeed;
  /** Best card first. Empty when nothing safe and verifiable was found. */
  cards: ProductCard[];
  rejected: FindResult['rejected'];
}

/** For each routine need, find real products. Ranking is simple for now (has stock info, then lowest price). */
export async function suggestProducts(
  routine: Routine, source: ProductSource, market: Market, perNeed = 2,
): Promise<ProductSuggestion[]> {
  const out: ProductSuggestion[] = [];
  for (const need of routineToNeeds(routine)) {
    const r = await source.find(need, market);
    const cards = [...r.cards]
      .sort((a, b) => Number(b.in_stock === true) - Number(a.in_stock === true) || a.price - b.price)
      .slice(0, perNeed);
    out.push({ need, cards, rejected: r.rejected });
  }
  return out;
}
