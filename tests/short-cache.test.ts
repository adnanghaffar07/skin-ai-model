// Short Shopify cache: off by default, safe key, no empty or failed answers kept, one search shared by customers who ask at the same time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ShortCache, ShortCachedSource, MAX_CACHE_SECONDS } from '../src/products/short-cache.ts';
import type { Questionnaire } from '../src/types.ts';
import type { FindResult, ProductCard, ProductNeed, ProductSource } from '../src/products/types.ts';

const q = (over: Partial<Questionnaire> = {}): Questionnaire => ({ age: 30, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [], ...over }) as Questionnaire;
const need = (item_code: string, over: Partial<ProductNeed> = {}): ProductNeed => ({ item_code, type: 'cleanser', label: item_code, ingredients: [], reason: 'x', search_text: 'same words', ...over }) as ProductNeed;
const card = (name: string): ProductCard => ({ need_code: 'c', name, brand: 'B', price: 10, currency: 'USD', image_url: 'https://x.test/a.jpg', description: null, in_stock: true, source_url: 'https://x.test/p', source_domain: 'x.test', fetched_at: '2026-12-16T00:00:00Z', ingredients_inci: null } as unknown as ProductCard);
function inner(make: () => FindResult | Promise<FindResult> = () => ({ cards: [card('A')], rejected: [] })) {
  const s = { calls: 0, name: 'fake', find: async () => { s.calls++; return make(); } };
  return s as ProductSource & { calls: number };
}

test('short cache: off by default (0 seconds), every search goes to the store; the limit is 10 minutes', async () => {
  assert.equal(new ShortCache(0).on, false);
  assert.equal(new ShortCache(Number('abc') || 0).on, false);
  assert.equal(new ShortCache(5000).ttlMs, MAX_CACHE_SECONDS * 1000);
  const i = inner(); const src = new ShortCachedSource(i, q(), new ShortCache(0));
  await src.find(need('gentle_cleanser'), 'US'); await src.find(need('gentle_cleanser'), 'US');
  assert.equal(i.calls, 2);
});

test('short cache: the same search is answered from memory until the time is over', async () => {
  let t = 1000; const i = inner(); const cache = new ShortCache(60);
  const src = new ShortCachedSource(i, q(), cache, () => t);
  await src.find(need('gentle_cleanser'), 'US'); t += 59_000; await src.find(need('gentle_cleanser'), 'US');
  assert.equal(i.calls, 1);
  t += 2_000; await src.find(need('gentle_cleanser'), 'US');
  assert.equal(i.calls, 2);
});

test('short cache: a different avoid list, step or out-of-stock choice never shares an answer', async () => {
  const i = inner(); const cache = new ShortCache(60);
  await new ShortCachedSource(i, q(), cache).find(need('gentle_cleanser'), 'US');
  await new ShortCachedSource(i, q({ allergies: ['niacinamide'] }), cache).find(need('gentle_cleanser'), 'US');
  await new ShortCachedSource(i, q({ age: 15 }), cache).find(need('retinol_serum'), 'US'); // different step
  await new ShortCachedSource(i, q(), cache).find(need('spf30_sunscreen'), 'US');            // same search_text, different step
  await new ShortCachedSource(i, q(), cache).find(need('gentle_cleanser', { include_out_of_stock: true }), 'US');
  assert.equal(i.calls, 5);
  await new ShortCachedSource(i, q(), cache).find(need('gentle_cleanser'), 'US'); // first one again: remembered
  assert.equal(i.calls, 5);
});

test('short cache: an under 18 customer and an adult use different keys when the avoid list differs', async () => {
  const i = inner(); const cache = new ShortCache(60);
  await new ShortCachedSource(i, q({ age: 30 }), cache).find(need('bha_serum'), 'US');
  await new ShortCachedSource(i, q({ age: 15 }), cache).find(need('bha_serum'), 'US');
  assert.equal(i.calls, 2);
});

test('short cache: empty answers and errors are not kept', async () => {
  let mode: 'empty' | 'error' | 'ok' = 'empty';
  const i = inner(() => { if (mode === 'error') throw new Error('Shopify down'); return mode === 'empty' ? { cards: [], rejected: [] } : { cards: [card('A')], rejected: [] }; });
  const src = new ShortCachedSource(i, q(), new ShortCache(60));
  await src.find(need('gentle_cleanser'), 'US');
  mode = 'error'; await assert.rejects(() => src.find(need('gentle_cleanser'), 'US'), /Shopify down/);
  mode = 'ok'; const r = await src.find(need('gentle_cleanser'), 'US');
  assert.equal(r.cards.length, 1); assert.equal(i.calls, 3);
});

test('short cache: customers asking the same thing at the same moment share one search', async () => {
  let release!: () => void; const gate = new Promise<void>((r) => { release = r; });
  const i = inner(async () => { await gate; return { cards: [card('A')], rejected: [] }; });
  const cache = new ShortCache(60);
  const calls = [1, 2, 3].map(() => new ShortCachedSource(i, q(), cache).find(need('gentle_cleanser'), 'US'));
  release();
  const all = await Promise.all(calls);
  assert.equal(i.calls, 1);
  assert.ok(all.every((r) => r.cards[0]!.name === 'A'));
});

test('short cache: changing a returned card does not change what is remembered', async () => {
  const i = inner(); const cache = new ShortCache(60);
  const src = new ShortCachedSource(i, q(), cache);
  const a = await src.find(need('gentle_cleanser'), 'US');
  const b = await src.find(need('gentle_cleanser'), 'US');
  b.cards[0]!.name = 'CHANGED'; b.cards.pop();
  const c = await src.find(need('gentle_cleanser'), 'US');
  assert.equal(c.cards[0]!.name, 'A'); assert.equal(a.cards.length, 1);
});

test('short cache: the memory has a size limit', async () => {
  const i = inner(); const cache = new ShortCache(60, 3);
  const src = new ShortCachedSource(i, q(), cache);
  for (const c of ['a', 'b', 'c', 'd', 'e']) await src.find(need(c), 'US');
  assert.equal(cache.entries.size, 3);
});
