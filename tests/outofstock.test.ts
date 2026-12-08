// Out-of-stock products are sent by default (the app has a wishlist), marked in_stock: false, can_add_to_cart: false, and ranked after in-stock ones. limits.include_out_of_stock: false hides them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ShopifyCatalogSource } from '../src/products/shopify-source.ts';
import { parseRequest } from '../src/service/contract.ts';
import type { Questionnaire } from '../src/types.ts';
import type { ProductNeed } from '../src/products/types.ts';
import { body, customSource, open, post, withService } from './helpers/service.ts';

const q: Questionnaire = { age: 28, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [] };
const cleanser: ProductNeed = { item_code: 'gentle_cleanser', type: 'cleanser', label: 'Gentle cleanser', ingredients: [], reason: 'x', search_text: 'gentle face cleanser' };
const mk = (over = {}) => new ShopifyCatalogSource({ paceMs: 0, clientId: 'id', clientSecret: 's', catalogId: 'cat', profileUrl: 'https://p.test/a.json', questionnaire: q, allowUnverifiedIngredients: true, ...over });
const variant = (id: string, available: boolean, amount: number) => ({
  id: `gid://shopify/ProductVariant/${id}`, title: 'Default', price: { amount, currency: 'USD' }, availability: { available },
  url: `https://brand.example.com/products/x?variant=${id}`, seller: { id: 'gid://shopify/Shop/1', name: 'Brand', url: 'https://brand.example.com' },
  media: [{ type: 'image', url: 'https://cdn.shopify.com/a.jpg' }], description: { plain: 'A gentle face cleanser.' },
});
const raw = { result: { structuredContent: { products: [
  { id: 'p1', title: 'Gentle Face Cleanser', handle: 'g1', variants: [variant('1', true, 1500)] },
  { id: 'p2', title: 'Hydrating Face Cleanser', handle: 'g2', variants: [variant('2', false, 1200)] },
] } } };

test('out of stock: dropped by default, kept and marked in_stock false when the caller asks', () => {
  const normal = mk().map(raw, cleanser, 'US');
  assert.deepEqual(normal.cards.map((c) => c.in_stock), [true]);
  const all = mk().map(raw, { ...cleanser, include_out_of_stock: true }, 'US');
  assert.deepEqual(all.cards.map((c) => [c.name, c.in_stock]), [['Gentle Face Cleanser', true], ['Hydrating Face Cleanser', false]]);
});

test('out of stock: the store search drops the "available" filter only when asked', async () => {
  const sent: any[] = [];
  const fetchFn = (async (url: string, init: any) => {
    if (url.includes('auth/access_token')) return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }), { status: 200 });
    sent.push(JSON.parse(init.body).params.arguments.catalog.filters);
    return new Response(JSON.stringify(raw), { status: 200 });
  }) as unknown as typeof fetch;
  const src = mk({ fetchFn });
  await src.find(cleanser, 'US');
  await src.find({ ...cleanser, include_out_of_stock: true }, 'US');
  assert.equal(sent[0].available, true);
  assert.ok(!('available' in sent[1]));
});

test('out of stock: the request flag defaults to true and must be true or false', () => {
  assert.equal(parseRequest(body()).limits.include_out_of_stock, true);
  assert.equal(parseRequest(body({ limits: { max_products: 5 } })).limits.include_out_of_stock, true);
  assert.equal(parseRequest(body({ limits: { include_out_of_stock: false } })).limits.include_out_of_stock, false);
  assert.throws(() => parseRequest(body({ limits: { include_out_of_stock: 'yes' } })), /include_out_of_stock/);
});

test('out of stock: end to end, shown by default after in-stock ones with a note; false hides them', async () => {
  const src = () => customSource([{ price: 30, stock: true }, { price: 8, stock: false }, { price: 20, stock: null }]);
  await withService({ productSourceFor: src }, async (url) => {
    const on = await post(url, body({}, open));
    assert.equal(on.status, 200);
    const oos = on.json.products.filter((p: any) => p.in_stock === false);
    assert.ok(oos.length > 0, 'out-of-stock products are returned');
    assert.ok(oos.every((p: any) => p.can_add_to_cart === false), 'out of stock: wishlist yes, cart no');
    assert.ok(on.json.products.filter((p: any) => p.in_stock).every((p: any) => p.can_add_to_cart === true));
    assert.ok(on.json.limitations.some((l: string) => /out of stock/i.test(l)));
    // Unknown stock is never shown, and an in-stock option comes first for every step.
    const byCode = new Map<string, any[]>();
    for (const p of on.json.products) byCode.set(p.external_id.replace(/-\d$/, ''), [...(byCode.get(p.external_id.replace(/-\d$/, '')) ?? []), p]);
    for (const list of byCode.values()) assert.equal(list[0].in_stock, true, 'best option for each step is in stock');
    assert.ok(!on.json.products.some((p: any) => /-2$/.test(p.external_id)), 'unknown stock is not shown');

    const off = await post(url, body({ limits: { max_products: 12, include_out_of_stock: false } }, open));
    assert.equal(off.status, 200);
    assert.ok(off.json.products.every((p: any) => p.in_stock === true && p.can_add_to_cart === true));
    assert.ok(!JSON.stringify(off.json.limitations).includes('out of stock'));
  });
});
