// Team-lead requests: shine and dark circles count as concerns, each product has its own reason, owned products are respected.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONCERN_CODES } from '../src/service/contract.ts';
import { ownedConflict } from '../src/service/owned.ts';
import type { ProductNeed } from '../src/products/types.ts';
import { body, customSource, groupByNeed, open, post, withService } from './helpers/service.ts';

const src = () => customSource([{ price: 12, fit: true }, { price: 25 }]);

test('shine and dark circles from the scan become photo concerns with matching products', async () => {
  await withService({ productSourceFor: src }, async (url) => {
    const r = await post(url, body({ scan: { shine: 'moderate', darkCircles: 'mild' } }, { ...open, product_interests: ['cleansers', 'serums', 'moisturizers', 'sunscreens'], concerns: [], skin_type: 'normal', primary_goal: 'maintain' }));
    assert.equal(r.status, 200);
    const c = r.json.analysis.concerns;
    const shine = c.find((x: any) => x.code === 'oiliness_shine');
    const dark = c.find((x: any) => x.code === 'dark_circles');
    assert.ok(shine && shine.source === 'photo' && shine.level === 'moderate');
    assert.ok(dark && dark.source === 'photo' && dark.level === 'mild');
    assert.ok(CONCERN_CODES.includes('oiliness_shine') && CONCERN_CODES.includes('dark_circles'));
    assert.doesNotMatch(r.json.analysis.summary, /no clear concerns/i);
    const cats = new Set(r.json.products.map((p: any) => p.category));
    assert.ok(cats.has('eye_care'), 'dark circles lead to eye-area care');
    const eye = r.json.products.find((p: any) => p.category === 'eye_care');
    assert.ok(eye.concern_codes.includes('dark_circles'));
    const shineBacked = r.json.products.filter((p: any) => p.concern_codes.includes('oiliness_shine'));
    assert.ok(shineBacked.length >= 1, 'oil-control step chosen for shine');
  });
});

test('every product gets a specific reason, not the two old fixed lines', async () => {
  await withService({ productSourceFor: src }, async (url) => {
    const r = await post(url, body({ scan: { shine: 'moderate', darkCircles: 'mild', blemishes: 'mild' } }, open));
    const reasons = new Map<string, string>();
    for (const [need, g] of groupByNeed(r)) reasons.set(need, g[0].reason);
    assert.ok(reasons.size >= 3);
    for (const [need, why] of reasons) {
      assert.doesNotMatch(why, /^Chosen for your \w+( and \w+)*\.$/); assert.notEqual(why, 'A basic step in a simple routine.');
      assert.ok(why.length > 40 && why.length <= 300, need);
      assert.doesNotMatch(why, /\b(cure|treat|heal|diagnos)\w*/i);
    }
    assert.ok(new Set(reasons.values()).size === reasons.size, 'each step has its own wording');
  });
});

test('owned products: a covered basic step is skipped with a plain note; old requests without the field still work', async () => {
  await withService({ productSourceFor: src }, async (url) => {
    const r = await post(url, body({}, { ...open, owned_products: [{ name: 'Daily Gentle Cleanser', brand: 'Acme', category: 'cleanser', catalogue_product_id: null }] }));
    assert.equal(r.status, 200);
    assert.ok(!r.json.products.some((p: any) => p.category === 'cleansers'));
    assert.ok(r.json.limitations.some((l: string) => /already own a cleanser/i.test(l)));
    assert.ok(r.json.products.some((p: any) => p.category === 'moisturizers'));
    const none = await post(url, body({}, open));
    assert.ok(none.json.products.some((p: any) => p.category === 'cleansers'));
    const badOwned = await post(url, body({}, { ...open, owned_products: [{ brand: 'x' }] }));
    assert.equal(badOwned.status, 400);
  });
});

test('owned products: same active is not doubled and retinol/BHA clash is respected', () => {
  const need = (item_code: string, type: any, label: string): ProductNeed => ({ item_code, type, label, ingredients: [], reason: '', search_text: label });
  const own = (name: string) => [{ name, brand: null, category: null, catalogue_product_id: null }];
  assert.match(ownedConflict(own('10% Niacinamide Serum'), need('niacinamide_serum', 'treatment_serum', 'Niacinamide serum'), 'serums')!, /same active/);
  assert.match(ownedConflict(own('Night Retinol Cream'), need('bha_serum', 'treatment_serum', 'Salicylic acid (BHA) leave-on'), 'exfoliants')!, /not combined/);
  assert.equal(ownedConflict(own('Night Retinol Cream'), need('niacinamide_serum', 'treatment_serum', 'Niacinamide serum'), 'serums'), null);
  assert.equal(ownedConflict([], need('gentle_cleanser', 'cleanser', 'Gentle cleanser'), 'cleansers'), null);
});

import { claimFree } from '../src/service/products.ts';
test('long store text is cut at a sentence end, not in the middle of a word', () => {
  const long = 'A lightweight gel cream. ' + 'It absorbs quickly and feels fresh on the skin all day long. '.repeat(12);
  const out = claimFree(long)!;
  assert.ok(out.length <= 400 && /[.!?…]$/.test(out), out.slice(-30));
});
test('a missing eye cream is reported in plain words', async () => {
  await withService({ productSourceFor: () => ({ name: 'none-for-eyes', async find(need) { return need.type === 'eye_care' ? { cards: [], rejected: [] } : customSource([{ price: 12, fit: true }, { price: 25 }]).find(need, 'US'); } }) }, async (url) => {
    const r = await post(url, body({ scan: { darkCircles: 'moderate' } }, { ...open, product_interests: ['cleansers', 'serums'] }));
    assert.ok(r.json.limitations.some((l: string) => /No eye cream could be verified/.test(l)), JSON.stringify(r.json.limitations));
  });
});

import { candidate } from '../src/service/products.ts';
import type { ProductCard } from '../src/products/types.ts';
test('products that speak to the scan concerns rank higher, and stronger concerns count more', () => {
  const need: ProductNeed = { item_code: 'light_moisturizer', type: 'moisturizer', label: 'Lightweight oil-free moisturizer', ingredients: [], reason: '', search_text: '' };
  const card = (name: string, description: string): ProductCard => ({ need_code: 'x', name, brand: 'B', price: 10, currency: 'USD', image_url: 'https://i.test/a.jpg', description, in_stock: true, source_url: 'https://s.test/p', source_domain: 's.test', fetched_at: '', ingredients_verified: false, detected_ingredients: [] });
  const q = { age: 28, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [] };
  const oilControl = card('Matte Gel Cream', 'Oil-free and mattifying, keeps shine away.');
  const plain = card('Rich Cream', 'A thick cream.');
  assert.ok(candidate(oilControl, need, q, { oiliness_shine: 2 }).fit > candidate(plain, need, q, { oiliness_shine: 2 }).fit);
  assert.ok(candidate(oilControl, need, q, { oiliness_shine: 3 }).fit > candidate(oilControl, need, q, { oiliness_shine: 1 }).fit);
  assert.equal(candidate(oilControl, need, q).fit, candidate(plain, need, q).fit, 'no concerns: no change');
});
