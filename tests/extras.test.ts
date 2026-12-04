// Dark spots in the scan, and opt-in makeup, hair, body and nail products.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extraMismatch, extraNeeds, EXTRAS } from '../src/rules/extras.ts';
import { RoutedSource } from '../src/products/routed.ts';
import { parseRequest, CATEGORIES } from '../src/service/contract.ts';
import { findingsToAssessment } from '../src/service/map.ts';
import type { ProductNeed, ProductSource } from '../src/products/types.ts';
import { body, customSource, open, post, withService } from './helpers/service.ts';

const facts = { skin_type: 'oily', sensitive: false, concerns: [] as string[] };

test('extras: the product name must say what it is, and sets and tools are refused', () => {
  assert.equal(extraMismatch('Soft Matte Skin Tint', null, 'foundation'), null);
  assert.match(extraMismatch('Face Primer', null, 'foundation')!, /does not look like|another kind/);
  assert.match(extraMismatch('Foundation Brush', null, 'foundation')!, /set, kit or tool/);
  assert.equal(extraMismatch('Repair Shampoo', null, 'shampoo'), null);
  assert.match(extraMismatch('Dry Shampoo', null, 'shampoo')!, /another kind/);
  assert.equal(extraMismatch('Brazilian Bum Bum Cream', 'A body cream', 'body_lotion'), null);
  assert.ok(extraMismatch('Face Cream', 'for your face', 'body_lotion'));
  assert.ok(extraMismatch('Hydrating Body Lotion', null, 'body_lotion') === null);
  assert.match(extraMismatch('Nail Polish Remover', null, 'nail_polish')!, /another kind/);
  assert.equal(extraMismatch('Cuticle Oil', null, 'nail_treatment'), null);
});

test('extras: only categories the caller listed AND the customer picked', () => {
  const codes = (cats: string[], ints: string[]) => extraNeeds(cats, ints, facts).map((n) => n.item_code);
  assert.deepEqual(codes(['makeup', 'hair_care'], ['hair_care']), ['shampoo', 'conditioner', 'hair_mask']);
  assert.deepEqual(codes(['makeup'], ['hair_care']), []);
  assert.deepEqual(codes([...CATEGORIES], ['makeup', 'hair_care', 'body_care', 'nail_care']), []);
  assert.equal(codes(['makeup', 'hair_care', 'body_care', 'nail_care'], ['makeup', 'hair_care', 'body_care', 'nail_care']).length, EXTRAS.length);
});

test('extras: the search words follow the customer (oily skin, dry skin, dark circles)', () => {
  const s = (f: typeof facts, code: string) => extraNeeds(['makeup', 'body_care'], ['makeup', 'body_care'], f).find((n) => n.item_code === code)!.search_text;
  assert.equal(s(facts, 'foundation'), 'oil-free foundation');
  assert.equal(s({ ...facts, skin_type: 'dry' }, 'foundation'), 'hydrating foundation');
  assert.equal(s({ ...facts, concerns: ['dark_circles'] }, 'concealer'), 'brightening under eye concealer');
  assert.equal(s({ ...facts, skin_type: 'dry' }, 'body_lotion'), 'rich body lotion');
});

test('extras: the request check accepts the new categories; the default stays skin care only', () => {
  const base = { schema_version: '1.1', request_id: '11111111-2222-4333-8444-555555555555', market: 'US', currency: 'USD', profile: { age_range: 'age_25_34' } };
  assert.deepEqual(parseRequest({ ...base, limits: { max_products: 10, categories: ['makeup', 'cleansers'] } }).limits.categories, ['makeup', 'cleansers']);
  assert.deepEqual(parseRequest(base).limits.categories, [...CATEGORIES]);
  assert.throws(() => parseRequest({ ...base, limits: { max_products: 10, categories: ['perfume'] } }));
});

test('extras: skin care needs use the skin care stores, the others use the wider list', async () => {
  const seen: string[] = [];
  const mk = (n: string): ProductSource => ({ name: n, async find(need: ProductNeed) { seen.push(`${n}:${need.item_code}`); return { cards: [], rejected: [] }; } });
  const r = new RoutedSource(mk('skin'), mk('wide'));
  await r.find({ item_code: 'gentle_cleanser', type: 'cleanser', label: 'x', ingredients: [], reason: '', search_text: '' }, 'US');
  await r.find({ item_code: 'shampoo', type: 'hair', label: 'x', ingredients: [], reason: '', search_text: '' }, 'US');
  assert.deepEqual(seen, ['skin:gentle_cleanser', 'wide:shampoo']);
});

test('dark spots: the phone reading becomes a photo concern and a brightening pick', () => {
  const a = findingsToAssessment({ kind: 'findings', darkSpots: 'moderate' });
  assert.equal(a.observations.find((o) => o.feature_code === 'pigmentation')?.severity, 'moderate');
});

test('dark spots: end to end, a brightening serum and daily SPF are picked', async () => {
  await withService({ productSourceFor: () => customSource([{ price: 20, fit: true }, { price: 35 }]) }, async (url) => {
    const r = await post(url, body({ scan: { darkSpots: 'moderate' } }, { ...open, concerns: [], skin_type: 'normal', primary_goal: 'maintain', product_interests: ['serums', 'sunscreens', 'not_sure'] }));
    assert.equal(r.status, 200);
    const c = r.json.analysis.concerns.find((x: any) => x.code === 'dark_spots');
    assert.ok(c && c.source === 'photo' && c.level === 'moderate');
    const bright = r.json.products.filter((p: any) => p.concern_codes.includes('dark_spots'));
    assert.ok(bright.some((p: any) => p.category === 'serums'), 'a serum for dark spots');
    assert.ok(bright.some((p: any) => p.category === 'sunscreens'), 'sunscreen helps protect against dark marks');
    assert.doesNotMatch(JSON.stringify(r.json), /whiten|bleach|lighten/i);
  });
});

test('extras: end to end, picked categories appear with their own wording; others do not', async () => {
  const src = () => customSource([{ price: 12 }, { price: 25 }]);
  await withService({ productSourceFor: src }, async (url) => {
    const all = ['cleansers', 'serums', 'moisturizers', 'sunscreens', 'exfoliants', 'eye_care', 'makeup', 'hair_care', 'body_care', 'nail_care'];
    const r = await post(url, body({ limits: { max_products: 40, categories: all } }, { ...open, product_interests: ['makeup', 'hair_care'] }));
    assert.equal(r.status, 200);
    const cats = new Set(r.json.products.map((p: any) => p.category));
    assert.ok(cats.has('makeup') && cats.has('hair_care'));
    assert.ok(!cats.has('body_care') && !cats.has('nail_care'), 'not picked by the customer');
    const shampoo = r.json.products.find((p: any) => /Shampoo/.test(p.name));
    assert.ok(shampoo && shampoo.how_to_use && shampoo.routine.frequency === 'alternate_days');
    assert.doesNotMatch(JSON.stringify(r.json), /\b(cure|diagnos|whiten)\w*/i);
    const plain = await post(url, body({}, { ...open, product_interests: ['makeup'] }));
    assert.ok(plain.json.products.every((p: any) => !['makeup', 'hair_care', 'body_care', 'nail_care'].includes(p.category)), 'default categories stay skin care');
  });
});

test('scan is neutral: it shows only what it assessed, and a clear scan invents nothing', async () => {
  await withService({ productSourceFor: () => customSource([{ price: 12, fit: true }, { price: 25 }]) }, async (url) => {
    const prof = { ...open, concerns: [], skin_type: 'normal', primary_goal: 'maintain', product_interests: ['not_sure'] };
    const clear = await post(url, body({ scan: { redness: 'none', blemishes: 'none', darkCircles: 'none', shine: 'none' } }, prof));
    assert.equal(clear.status, 200);
    assert.deepEqual(clear.json.analysis.scan_results.map((r: any) => r.level), ['none', 'none', 'none', 'none']);
    assert.equal(clear.json.analysis.concerns.length, 0, 'nothing found, nothing listed');
    assert.ok(!clear.json.products.some((p: any) => p.category === 'eye_care' || p.category === 'exfoliants'), 'no eye care or acne step when the scan sees none');

    const one = await post(url, body({ scan: { darkSpots: 'mild' } }, prof));
    assert.deepEqual(one.json.analysis.scan_results.map((r: any) => r.code), ['dark_spots'], 'only what the scan assessed');

    const none = await post(url, body({ scan: null }, prof));
    assert.equal(none.json.analysis.scan_results, undefined, 'no scan, no scan results');
  });
});
