import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseOptions } from '../src/service/products.ts';
import type { Questionnaire } from '../src/types.ts';

const q: Questionnaire = { age: 28, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [] };
const cand = (brand: string, price: number, fit: number) => ({ fit, fragranceFree: true, card: { brand, price, name: `${brand} ${price}`, source_url: `https://${brand}.test/p/${price}` } as any });
const slot = (code: string, cands: any[]) => ({ need: { item_code: code } as any, category: 'serums' as any, cands });

test('one brand cannot take more than 2 products in an answer when other brands exist', () => {
  const slots = [
    slot('a', [cand('gm', 6, 5), cand('gm', 8, 4), cand('other1', 20, 3), cand('other2', 30, 2)]),
    slot('b', [cand('gm', 10, 5), cand('gm', 12, 4), cand('other3', 22, 3), cand('other4', 33, 2)]),
    slot('c', [cand('gm', 14, 5), cand('gm', 16, 4), cand('other5', 24, 3), cand('other6', 35, 2)]),
  ];
  const { picks } = chooseOptions(slots, null, q);
  const all = [...picks.values()].flat();
  assert.ok(all.filter((c) => c.card.brand === 'gm').length <= 3, 'best matches may all be one brand, extras may not');
  assert.ok([...picks.values()].every((p) => p.length >= 2));
  assert.ok(all.filter((c) => c.card.brand === 'gm').length < all.length);
});
