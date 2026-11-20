// Search hints and the one-time retry when a site blocks us.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WebProductSource, resetSiteHealth, type SearchHint } from '../src/products/web-source.ts';
import type { Questionnaire } from '../src/types.ts';
import type { ProductNeed } from '../src/products/types.ts';

const html = readFileSync(new URL('./fixtures/product-jsonld.html', import.meta.url), 'utf8');
const q: Questionnaire = { age: 28, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [] };
const need: ProductNeed = { item_code: 'niacinamide_serum', type: 'treatment_serum', label: 'x', ingredients: ['niacinamide'], reason: 'x', search_text: 'Niacinamide serum' };
const BAD = 'https://www.blockedbrand.test/p/a', GOOD = 'https://shop.examplederm.test/p/clear-balance';
const opts = { allowedDomains: ['blockedbrand.test', 'examplederm.test'], questionnaire: q };

test('a 403 site is skipped, the search is repeated without it, and later searches avoid it', async () => {
  resetSiteHealth();
  const hints: SearchHint[] = [];
  const src = new WebProductSource({
    search: async (_q, _m, h) => { hints.push(h!); return hints.length === 1 ? [BAD] : [GOOD]; },
    fetchHtml: async (u) => { if (u === BAD) throw new Error('HTTP 403'); return html; },
  }, opts);
  const r = await src.find(need, 'US');
  assert.equal(r.cards.length, 1);
  assert.equal(hints.length, 2);
  assert.deepEqual(hints[0]!.avoid, []);
  assert.deepEqual(hints[1]!.avoid, ['blockedbrand.test']);
  assert.deepEqual(hints[1]!.prefer, ['examplederm.test']);
  await src.find(need, 'US');
  assert.deepEqual(hints[2]!.avoid, ['blockedbrand.test']);
});

test('no second search when nothing new was learned, and a blocked site is not fetched again', async () => {
  resetSiteHealth();
  let searches = 0; const fetched: string[] = [];
  const src = new WebProductSource({
    search: async () => { searches++; return [BAD]; },
    fetchHtml: async (u) => { fetched.push(u); throw new Error('HTTP 404'); },
  }, opts);
  await src.find(need, 'US');
  assert.equal(searches, 1);
  assert.deepEqual(fetched, [BAD]);
  resetSiteHealth();
});

import { groundingUris } from '../src/products/live-deps.ts';
test('grounding chunks give the pages the search really found', () => {
  const chunks = [{ web: { uri: 'https://a.test/p/1', title: 'a.test' } }, { web: { uri: 'http://insecure.test/x' } }, { web: {} }, { web: { uri: 'https://a.test/p/1' } }, { web: { uri: 'https://b.test/p/2' } }];
  assert.deepEqual(groundingUris(chunks), ['https://a.test/p/1', 'https://b.test/p/2']);
  assert.deepEqual(groundingUris(undefined), []);
  assert.equal(groundingUris(Array.from({ length: 20 }, (_, i) => ({ web: { uri: `https://s.test/${i}` } }))).length, 8);
});

test('curated pages are used first and live search is skipped when 3 products are found', async () => {
  const { WebProductSource } = await import('../src/products/web-source.ts');
  const html = (n: string) => `<script type="application/ld+json">{"@type":"Product","name":"${n} Niacinamide Serum","brand":"B","image":"https://a.example.com/i.jpg","description":"A serum","offers":{"price":"9","priceCurrency":"USD","availability":"InStock"}}</script>`;
  let searched = 0;
  const urls = ['https://a.example.com/1', 'https://a.example.com/2', 'https://a.example.com/3'];
  const src = new WebProductSource(
    { search: async () => { searched++; return []; }, fetchHtml: async (u) => html(u.slice(-1)) },
    { allowedDomains: ['a.example.com'], curated: { niacinamide_serum: urls }, questionnaire: { allergies: [] } as never, allowUnverifiedIngredients: true },
  );
  const r = await src.find({ item_code: 'niacinamide_serum', type: 'treatment_serum', label: 'Niacinamide serum', ingredients: ['niacinamide'], reason: '', search_text: 'x' }, 'US');
  assert.equal(r.cards.length, 3);
  assert.equal(searched, 0);
});
