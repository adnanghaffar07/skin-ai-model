import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ingredientFlags } from '../src/service/flags.ts';
import { ShopifyCatalogSource } from '../src/products/shopify-source.ts';
import { parseCheck } from '../src/service/contract.ts';
import { createService } from '../src/service/server.ts';
import type { AddressInfo } from 'node:net';

test('flags from a full ingredient list', () => {
  const r = ingredientFlags(['Water', 'Glycerin', 'Retinol', 'Glycolic Acid', 'Lavandula Angustifolia (Lavender) Oil', 'Parfum'], 'Serum', null);
  assert.deepEqual(r.flags.sort(), ['essential_oil', 'exfoliating_acid', 'fragrance', 'retinol']);
  assert.equal(r.basis, 'ingredient_list');
  const clean = ingredientFlags(['Water', 'Glycerin', 'Citric Acid', 'Niacinamide', 'Sodium Hyaluronate', 'Phenoxyethanol'], 'Serum', null);
  assert.deepEqual(clean.flags, [], 'citric acid is a pH adjuster, not an exfoliating acid');
});

test('flags from name and description when no list is known; fragrance-free is not flagged', () => {
  const a = ingredientFlags(null, 'Retinol Night Cream', 'Scented with essential oils. Contains salicylic acid.');
  assert.deepEqual(a.flags.sort(), ['essential_oil', 'exfoliating_acid', 'fragrance', 'retinol']);
  assert.equal(a.basis, 'name_and_description');
  assert.deepEqual(ingredientFlags(null, 'Gentle Cleanser', 'Fragrance-free and unscented. Free from fragrance, dyes.').flags, []);
  assert.deepEqual(ingredientFlags(null, 'Tea Tree Spot Gel', 'Made with tea tree oil.').flags, ['essential_oil']);
});

test('parseCheck validates ids', () => {
  const id = '11111111-2222-4333-8444-555555555555';
  assert.deepEqual(parseCheck({ request_id: id, external_ids: ['1', '1', '2'] }).external_ids, ['1', '2']);
  assert.throws(() => parseCheck({ request_id: id, external_ids: [] }));
  assert.throws(() => parseCheck({ request_id: id, external_ids: Array.from({ length: 51 }, (_, i) => String(i)) }));
  assert.throws(() => parseCheck({ request_id: 'x', external_ids: ['1'] }));
});

const variant = (id: number, amount: number, available: boolean) => ({ id: `gid://shopify/ProductVariant/${id}`, price: { amount, currency: 'USD' }, availability: { available }, url: `https://brand.test/products/p?variant=${id}&_gsid=fresh` });
const lookupJson = { result: { structuredContent: { products: [{ id: 'p1', variants: [variant(111, 1400, true), variant(222, 2000, false)] }] } } };

test('lookup returns fresh price, stock, link; unknown and non-numeric ids are not_found', async () => {
  let sent = '';
  const fetchFn = (async (url: string, init?: RequestInit) => {
    if (String(url).includes('access_token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }), { status: 200 });
    sent = String(init?.body); return new Response(JSON.stringify(lookupJson), { status: 200 });
  }) as unknown as typeof fetch;
  const src = new ShopifyCatalogSource({ fetchFn, clientId: 'lookup-client', clientSecret: 's', catalogId: 'c', profileUrl: 'https://p', questionnaire: {} as never, paceMs: 0 });
  const out = await src.lookup(['111', '222', '333', 'url-abc']);
  assert.match(sent, /lookup_catalog/); assert.match(sent, /ProductVariant\/111/); assert.doesNotMatch(sent, /url-abc/);
  assert.deepEqual(out.map((o) => [o.external_id, o.status, o.in_stock]), [['111', 'ok', true], ['222', 'out_of_stock', false], ['333', 'not_found', false], ['url-abc', 'not_found', false]]);
  assert.deepEqual(out[0]!.price, { amount: '14.00', currency: 'USD' });
  assert.match(out[0]!.url!, /_gsid=fresh/);
});

test('POST /v1/product-check: auth, shape, and upstream failure', async () => {
  const KEY = 'k'.repeat(24);
  const mk = (productCheck?: (ids: string[]) => Promise<unknown[]>) => createService({ modelVersion: 't', productCheck } as never, { apiKey: KEY, requireHttps: false });
  const call = async (s: ReturnType<typeof mk>, body: unknown, key = KEY) => {
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    const port = (s.address() as AddressInfo).port;
    const r = await fetch(`http://127.0.0.1:${port}/v1/product-check`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify(body) });
    const j = await r.json(); s.close(); return { status: r.status, j: j as any };
  };
  const id = '11111111-2222-4333-8444-555555555555';
  const ok = await call(mk(async (ids) => ids.map((i) => ({ external_id: i, status: 'ok' }))), { request_id: id, external_ids: ['1'] });
  assert.equal(ok.status, 200); assert.equal(ok.j.items[0].external_id, '1'); assert.ok(ok.j.checked_at);
  assert.equal((await call(mk(async () => []), { request_id: id, external_ids: ['1'] }, 'wrong-key-wrong-key-xx')).status, 401);
  assert.equal((await call(mk(async () => []), { request_id: id, external_ids: [] })).status, 400);
  assert.equal((await call(mk(async () => { throw new Error('x'); }), { request_id: id, external_ids: ['1'] })).status, 502);
  assert.equal((await call(mk(), { request_id: id, external_ids: ['1'] })).status, 503);
});
