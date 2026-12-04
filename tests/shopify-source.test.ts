// Shopify Catalog source, tested on real responses saved from the Dev Dashboard (no live calls).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ShopifyCatalogSource, ChainSource } from '../src/products/shopify-source.ts';
import type { Questionnaire } from '../src/types.ts';
import type { ProductNeed, ProductSource } from '../src/products/types.ts';

const fx = (n: string) => JSON.parse(readFileSync(new URL(`./fixtures/${n}`, import.meta.url), 'utf8'));
const q: Questionnaire = { age: 28, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [] };
const niacin: ProductNeed = { item_code: 'niacinamide_serum', type: 'treatment_serum', label: 'Niacinamide serum', ingredients: ['niacinamide'], reason: 'x', search_text: 'niacinamide serum' };
const spf: ProductNeed = { item_code: 'spf30_sunscreen', type: 'sunscreen', label: 'Broad-spectrum sunscreen SPF 30+', ingredients: ['uv_filters'], reason: 'x', search_text: 'mineral sunscreen SPF 30' };
const mk = (over = {}) => new ShopifyCatalogSource({ paceMs: 0, clientId: 'id', clientSecret: 's', catalogId: 'cat', profileUrl: 'https://p.test/a.json', questionnaire: q, allowUnverifiedIngredients: true, ...over });

test('real niacinamide response: only true face serums, USD dollars, links unchanged, no HTML', () => {
  const raw = fx('shopify-niacinamide.json');
  const r = mk().map(raw, niacin, 'US');
  assert.ok(r.cards.length >= 1);
  assert.ok(!r.cards.some((c) => /body wash/i.test(c.name)), 'body wash must not be offered as a serum');
  const all = raw.result.structuredContent.products.flatMap((p: any) => p.variants.map((v: any) => v.url));
  for (const c of r.cards) {
    assert.equal(c.currency, 'USD'); assert.ok(c.price > 5 && c.price < 100, `price in dollars, got ${c.price}`);
    assert.ok(all.includes(c.source_url), 'link must be exactly as Shopify returned it');
    assert.match(c.image_url, /^https:\/\/cdn\.shopify\.com\//);
    assert.ok(!/[<>]/.test(c.description ?? ''), 'no HTML');
    assert.ok(c.brand);
  }
  assert.ok(r.cards.every((c) => /niacinamide/i.test(c.name)), 'title must name the active');
  const nat = r.cards.find((c) => /Niacinamide Serum 12%/.test(c.name));
  if (nat) assert.equal(nat.price, 34);
  assert.ok(r.rejected.length > 0);
});

test('unfiltered sunscreen response: skips sets, wrong-currency or out-of-stock items', () => {
  const r = mk().map(fx('shopify-sunscreen-unfiltered.json'), spf, 'US');
  assert.ok(r.cards.length >= 1, 'sunscreens are not rejected for lacking an "active" in the title');
  for (const c of r.cards) { assert.equal(c.currency, 'USD'); assert.ok(c.in_stock); assert.ok(!/\b(set|kit|bundle|duo)\b/i.test(c.name)); }
});

test('seller allowlist rejects other stores', () => {
  const r = mk({ allowedSellerDomains: ['example-only.test'] }).map(fx('shopify-niacinamide.json'), niacin, 'US');
  assert.equal(r.cards.length, 0);
  assert.ok(r.rejected.some((x) => /not on our list/.test(x.reason)));
});

test('unreadable ingredients are rejected when the customer has an avoid list and the demo switch is off', () => {
  const strict = { ...q, allergies: ['fragrance'] };
  const r = mk({ questionnaire: strict, allowUnverifiedIngredients: false }).map(fx('shopify-niacinamide.json'), niacin, 'US');
  assert.equal(r.cards.length, 0);
});

test('find() gets a token, sends catalog_id + US filters, and retries once on 401', async () => {
  const calls: any[] = [];
  let searches = 0;
  const fetchFn = (async (url: string, init: any) => {
    calls.push({ url, body: init.body ? JSON.parse(init.body) : null, auth: init.headers.authorization });
    if (url.includes('auth/access_token')) return new Response(JSON.stringify({ access_token: `t${calls.length}`, expires_in: 3600 }), { status: 200 });
    searches++;
    if (searches === 1) return new Response('{}', { status: 401 });
    return new Response(JSON.stringify(fx('shopify-niacinamide.json')), { status: 200 });
  }) as unknown as typeof fetch;
  const r = await mk({ fetchFn, clientId: 'unique-client-1' }).find(niacin, 'US');
  assert.ok(r.cards.length >= 1);
  const s = calls.find((c) => c.url.includes('catalog.shopify.com'));
  const a = s.body.params.arguments.catalog;
  assert.equal(a.catalog_id, 'cat'); assert.equal(a.context.address_country, 'US'); assert.equal(a.filters.available, true);
  assert.deepEqual(a.filters.ships_from, [{ country: 'US' }]);
  assert.equal(calls.filter((c) => c.url.includes('auth/access_token')).length, 2, 'token refreshed after 401');
});

test('Canada market is not served by this source; chain falls back when a source fails or is empty', async () => {
  assert.equal((await mk().find(niacin, 'CA')).cards.length, 0);
  const bad: ProductSource = { name: 'bad', find: async () => { throw new Error('boom'); } };
  const good: ProductSource = { name: 'good', find: async () => ({ cards: [{ need_code: 'x' } as any], rejected: [] }) };
  const r = await new ChainSource([bad, good]).find(niacin, 'US');
  assert.equal(r.cards.length, 1);
  assert.ok(r.rejected.some((x) => x.url === 'bad'));
});

import { queryFor } from '../src/products/shopify-source.ts';
test('search words are plain store words, not ingredient codes', () => {
  assert.equal(queryFor({ ...niacin, item_code: 'gentle_cleanser', search_text: 'Gentle cleanser surfactants mild' }), 'gentle face cleanser');
  assert.equal(queryFor({ ...niacin, item_code: 'something_new', search_text: 'abc' }), 'abc');
});

test('several searches at once share one token request, and a 429 is retried once', async () => {
  let tokens = 0; let searches = 0;
  const fetchFn = (async (url: string) => {
    if (url.includes('auth/access_token')) { tokens++; await new Promise((r) => setTimeout(r, 20)); return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }), { status: 200 }); }
    searches++;
    if (searches === 1) return new Response('slow down', { status: 429, headers: { 'retry-after': '0' } });
    return new Response(JSON.stringify(fx('shopify-niacinamide.json')), { status: 200 });
  }) as unknown as typeof fetch;
  const s = mk({ fetchFn, clientId: 'unique-client-2' });
  const all = await Promise.all([s.find(niacin, 'US'), s.find(niacin, 'US'), s.find(niacin, 'US')]);
  assert.equal(tokens, 1, 'one shared token request');
  assert.ok(all.every((r) => r.cards.length >= 1));
  assert.equal(searches, 4, 'three searches plus one retry');
});

test('a failed search is reported to the debug log with the reason', async () => {
  const seen: any[] = [];
  const fetchFn = (async (url: string) => url.includes('auth/access_token')
    ? new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }), { status: 200 }) : new Response('nope', { status: 500 })) as unknown as typeof fetch;
  await assert.rejects(mk({ fetchFn, clientId: 'unique-client-3', debug: (d) => seen.push(d) }).find(niacin, 'US'), /500/);
  assert.match(String(seen[0].error), /500/);
});

test('"Vitamin C" in a title counts as the vitamin C active', () => {
  const eye: ProductNeed = { item_code: 'vitamin_c_eye_care', type: 'eye_care', label: 'Vitamin C eye care', ingredients: ['ascorbic_acid'], reason: '', search_text: '' };
  const raw = { result: { structuredContent: { products: [{ id: 'p1', title: 'Brightening Vitamin C + Caffeine Eye Cream', variants: [{ id: 'gid://shopify/ProductVariant/1', price: { amount: 1499, currency: 'USD' }, availability: { available: true }, url: 'https://shop.test/p?_gsid=x', seller: { name: 'Advanced Clinicals', url: 'https://advancedclinicals.com' }, media: [{ type: 'image', url: 'https://cdn.shopify.com/a.png' }] }] }] } } };
  const r = mk().map(raw, eye, 'US');
  assert.equal(r.cards.length, 1, JSON.stringify(r.rejected));
  assert.equal(r.cards[0]!.price, 14.99);
});

import { makeIngredientReader } from '../src/products/ingredients.ts';
const PAGE = (list: string) => `<html><body><h1>Caffeine Eye Cream</h1><div class="accordion"><h3>Ingredients</h3><p>${list}</p><h3>How to use</h3><p>Apply daily.</p></div></body></html>`;
const LIST = 'Water (Aqua/Eau), Isododecane, Pentylene Glycol, Cetearyl Olivate, Glycerin, Phenoxyethanol, Caffeine, Sodium Hyaluronate, Xanthan Gum';

test('ingredient reader: reads a full list from a brand page, caches it, and returns null for pages without one', async () => {
  let fetches = 0;
  const read = makeIngredientReader(async (u) => { fetches++; return u.includes('none') ? '<html><body>No list here</body></html>' : PAGE(LIST); });
  const a = await read('https://brand.test/products/eye?x=1');
  assert.match(a!, /Caffeine/); assert.match(a!, /Glycerin/);
  await read('https://brand.test/products/eye?x=2');
  assert.equal(fetches, 1, 'cached by page, tracking ignored');
  assert.equal(await read('https://brand.test/products/none'), null);
  const failing = makeIngredientReader(async () => { throw new Error('blocked by robots.txt'); });
  assert.equal(await failing('https://brand.test/products/x'), null);
});

test('with the ingredient reader, a customer with an avoid list now gets products whose ingredients were read, and fragrance is caught', async () => {
  const strict = { age: 17, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [] as string[] };
  const eye: ProductNeed = { item_code: 'caffeine_eye_care', type: 'eye_care', label: 'Caffeine eye care', ingredients: ['caffeine'], reason: '', search_text: '' };
  const prod = (id: number, title: string) => ({ id: `p${id}`, title, handle: `h${id}`, variants: [{ id: `gid://shopify/ProductVariant/${id}`, price: { amount: 1400, currency: 'USD' }, availability: { available: true }, url: `https://brand.test/products/h${id}?_gsid=z`, seller: { name: 'Brand', url: 'https://brand.test' }, media: [{ type: 'image', url: 'https://cdn.shopify.com/a.png' }] }] });
  const raw = { result: { structuredContent: { products: [prod(1, 'Caffeine Eye Cream'), prod(2, 'Caffeine Eye Serum')] } } };
  const pages: Record<string, string> = { 'https://brand.test/products/h1': PAGE(LIST), 'https://brand.test/products/h2': PAGE(`${LIST}, Parfum`) };
  const fetchFn = (async (url: string) => url.includes('auth/access_token')
    ? new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }), { status: 200 }) : new Response(JSON.stringify(raw), { status: 200 })) as unknown as typeof fetch;
  const noReader = await mk({ fetchFn, clientId: 'unique-client-4', questionnaire: strict, allowUnverifiedIngredients: false }).find(eye, 'US');
  assert.equal(noReader.cards.length, 0, 'without ingredients an avoid list hides everything');
  const withReader = await mk({ fetchFn, clientId: 'unique-client-4', questionnaire: strict, allowUnverifiedIngredients: false, readIngredients: makeIngredientReader(async (u) => pages[u]!) }).find(eye, 'US');
  assert.equal(withReader.cards.length, 2);
  assert.ok(withReader.cards.every((c) => c.ingredients_verified && (c.ingredients_inci ?? []).length >= 6));
  assert.ok(withReader.cards[1]!.ingredients_inci!.includes('Parfum'), 'the list is kept whole, so the fragrance rule can see it');
});

test('brand-store mode: sends the shop ids and no catalog_id (they would narrow twice)', async () => {
  const calls: any[] = [];
  const fetchFn = (async (url: string, init: any) => {
    calls.push({ url, body: init.body ? JSON.parse(init.body) : null });
    if (url.includes('auth/access_token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }), { status: 200 });
    return new Response(JSON.stringify(fx('shopify-niacinamide.json')), { status: 200 });
  }) as unknown as typeof fetch;
  const ids = ['gid://shopify/Shop/1', 'gid://shopify/Shop/2'];
  await mk({ fetchFn, clientId: 'unique-client-brands', catalogId: undefined, shopIds: ids }).find(niacin, 'US');
  const a = calls.find((c) => c.url.includes('catalog.shopify.com')).body.params.arguments.catalog;
  assert.deepEqual(a.filters.shops, ids);
  assert.ok(!('catalog_id' in a));
  assert.equal(a.filters.available, true);
});

test('stores.json: one file, unique shop ids, each with a scope, none from wholesale sellers', () => {
  const list = JSON.parse(readFileSync(new URL('../src/products/stores.json', import.meta.url), 'utf8')) as { id: string; seller: string; scope: string }[];
  assert.ok(list.length >= 50);
  assert.ok(list.every((s) => s.scope === 'skincare' || s.scope === 'other'));
  assert.ok(list.filter((s) => s.scope === 'skincare').length >= 50);
  assert.equal(new Set(list.map((s) => s.id)).size, list.length);
  assert.ok(list.every((s) => /^gid:\/\/shopify\/Shop\/\d+$/.test(s.id)));
  assert.ok(!list.some((s) => /wholesale|b2b|professional|trade/i.test(s.seller)));
});
