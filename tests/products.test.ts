import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseProductPage } from '../src/products/parse.ts';
import { makeCard, avoidIngredients } from '../src/products/check.ts';
import { WebProductSource } from '../src/products/web-source.ts';
import { routineToNeeds } from '../src/products/needs.ts';
import { suggestProducts } from '../src/products/recommend.ts';
import { runPreview } from '../src/pipeline.ts';
import type { Questionnaire } from '../src/types.ts';
import type { ProductNeed, ProductSource } from '../src/products/types.ts';

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8');
const base: Questionnaire = { age: 28, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [] };
const need: ProductNeed = { item_code: 'niacinamide_serum', type: 'treatment_serum', label: 'Niacinamide serum', ingredients: ['niacinamide'], reason: 'x', search_text: 'Niacinamide serum' };
const URL_A = 'https://shop.examplederm.test/p/clear-balance';

test('parses structured data: name, brand, price, absolute image, stock and ingredients', () => {
  const p = parseProductPage(fx('product-jsonld.html'), URL_A);
  assert.equal(p.name, 'Clear Balance Niacinamide Serum 30 ml');
  assert.equal(p.brand, 'Examplederm');
  assert.equal(p.price, 19.99);
  assert.equal(p.currency, 'USD');
  assert.equal(p.image_url, 'https://shop.examplederm.test/img/clear-balance.jpg');
  assert.equal(p.in_stock, true);
  assert.match(p.ingredients_text!, /Niacinamide/);
  assert.equal(p.looks_prescription_only, false);
});

test('falls back to Open Graph and product meta tags', () => {
  const p = parseProductPage(fx('product-og.html'), 'https://www.example-brand.test/spf');
  assert.equal(p.name, 'Daily Shield Mineral SPF 30');
  assert.equal(p.price, 14.5);
  assert.equal(p.currency, 'CAD');
  assert.equal(p.image_url, 'https://cdn.example-brand.test/spf30.png');
});

test('prescription-only pages are rejected', () => {
  const p = parseProductPage(fx('product-rx.html'), 'https://www.example-brand.test/rx');
  const r = makeCard(p, need, 'https://www.example-brand.test/rx', 'US', base);
  assert.deepEqual(r, { ok: false, reason: 'prescription-only product' });
});

test('card is built from page data only and stamped with source and time', () => {
  const now = new Date('2026-11-19T12:00:00Z');
  const r = makeCard(parseProductPage(fx('product-jsonld.html'), URL_A), need, URL_A, 'US', base, now);
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.card.price, 19.99);
    assert.equal(r.card.source_url, URL_A);
    assert.equal(r.card.fetched_at, '2026-11-19T12:00:00.000Z');
    assert.equal(r.card.ingredients_verified, true);
    assert.ok(r.card.detected_ingredients.includes('niacinamide'));
  }
});

test('currency must match the market', () => {
  const r = makeCard(parseProductPage(fx('product-jsonld.html'), URL_A), need, URL_A, 'CA', base);
  assert.ok(!r.ok && /currency/.test(r.reason));
});

test('allergy to an ingredient on the page rejects the card', () => {
  const q = { ...base, allergies: ['niacinamide'] };
  const r = makeCard(parseProductPage(fx('product-jsonld.html'), URL_A), need, URL_A, 'US', q);
  assert.ok(!r.ok && /niacinamide/.test(r.reason));
});

test('retinol on the page is rejected for an under-18 customer', () => {
  const html = fx('product-jsonld.html').replace('Niacinamide, Glycerin', 'Retinol, Glycerin');
  const r = makeCard(parseProductPage(html, URL_A), need, URL_A, 'US', { ...base, age: 16 });
  assert.ok(!r.ok && /retinol/.test(r.reason));
  assert.ok(avoidIngredients({ ...base, age: 16 }).has('retinol'));
});

test('unreadable ingredients are rejected when the customer has things to avoid, allowed otherwise', () => {
  const html = fx('product-jsonld.html').replace(/Ingredients:[^<]*/, '');
  const strict = makeCard(parseProductPage(html, URL_A), need, URL_A, 'US', { ...base, age: 16 });
  assert.ok(!strict.ok && /ingredients not readable/.test(strict.reason));
  const relaxed = makeCard(parseProductPage(html, URL_A), need, URL_A, 'US', base);
  assert.ok(relaxed.ok && relaxed.card.ingredients_verified === false);
});

test('web source only fetches allow-listed https domains and survives failures', async () => {
  const fetched: string[] = [];
  const src = new WebProductSource({
    search: async () => [URL_A, 'https://random-blog.test/best-serums', 'http://shop.examplederm.test/insecure', 'https://shop.examplederm.test/broken'],
    fetchHtml: async (u) => { fetched.push(u); if (u.endsWith('broken')) throw new Error('timeout'); return fx('product-jsonld.html'); },
  }, { allowedDomains: ['examplederm.test'], questionnaire: base });
  const r = await src.find(need, 'US');
  assert.equal(r.cards.length, 1);
  assert.deepEqual(fetched, [URL_A, 'https://shop.examplederm.test/broken']);
  const reasons = r.rejected.map((x) => x.reason);
  assert.ok(reasons.includes('domain not on the verified list'));
  assert.ok(reasons.some((x) => x.startsWith('fetch failed')));
});

test('a failing search returns no cards instead of throwing', async () => {
  const src = new WebProductSource({ search: async () => { throw new Error('quota'); }, fetchHtml: async () => '' },
    { allowedDomains: ['examplederm.test'], questionnaire: base });
  const r = await src.find(need, 'US');
  assert.equal(r.cards.length, 0);
  assert.equal(r.rejected[0].reason, 'quota');
});

test('routine needs are de-duplicated across AM and PM', () => {
  const routine = runPreview({ ...base, self_reported_concerns: ['blemishes'] }).routine!;
  const needs = routineToNeeds(routine);
  assert.equal(new Set(needs.map((n) => n.item_code)).size, needs.length);
  assert.ok(needs.some((n) => n.item_code === 'gentle_cleanser'));
});

test('end to end: preview routine -> real-looking cards, cheapest first, nothing invented', async () => {
  const prices: Record<string, string> = { a: '19.99', b: '12.00' };
  const src: ProductSource = {
    name: 'mock',
    async find(n) {
      const cards = Object.entries(prices).map(([k, price]) => ({
        need_code: n.item_code, name: `${n.label} ${k}`, brand: 'Examplederm', price: Number(price), currency: 'USD' as const,
        image_url: 'https://cdn.examplederm.test/x.jpg', description: null, in_stock: true,
        source_url: `https://shop.examplederm.test/${k}`, source_domain: 'shop.examplederm.test',
        fetched_at: '2026-11-19T12:00:00.000Z', ingredients_verified: true, detected_ingredients: [],
      }));
      return { cards, rejected: [] };
    },
  };
  const routine = runPreview({ ...base, self_reported_concerns: ['blemishes'] }).routine!;
  const out = await suggestProducts(routine, src, 'US', 1);
  assert.ok(out.length >= 3);
  assert.ok(out.every((s) => s.cards.length === 1 && s.cards[0].price === 12));
});

import { extractUrls, robotsBlocks } from '../src/products/live-deps.ts';
test('extractUrls keeps https links only and trims punctuation', () => {
  assert.deepEqual(extractUrls('see https://a.com/p1, and http://b.com/x.\nhttps://c.com/p2.'), ['https://a.com/p1', 'https://c.com/p2']);
});
test('robotsBlocks respects Disallow for all bots', () => {
  const txt = 'User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /cart\n';
  assert.equal(robotsBlocks(txt, '/cart/1'), true);
  assert.equal(robotsBlocks(txt, '/products/x'), false);
});
