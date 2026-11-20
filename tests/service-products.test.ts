// Contract: product recommendations (fields, options, budget, avoid list, routine guidance).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIES, CONCERN_CODES } from '../src/service/contract.ts';
import { candidate, toProductOut } from '../src/service/products.ts';
import { routineToNeeds } from '../src/products/needs.ts';
import { runPreview } from '../src/pipeline.ts';
import { toRuleInputs } from '../src/questionnaire.ts';
import type { ProductCard, ProductNeed } from '../src/products/types.ts';
import { NOW, body, customSource, groupByNeed, open, post, start, withService } from './helpers/service.ts';

test('every product has the fields the contract requires, with the store price and no markup', async () => {
  await withService({}, async (url) => {
    const r = await post(url, body({}, open));
    assert.ok(r.json.products.length >= 4);
    for (const p of r.json.products) {
      assert.ok(p.external_id.length > 0);
      assert.ok(p.retailer.name && p.retailer.domain && !p.retailer.domain.startsWith('www.'));
      assert.match(p.url, /^https:\/\//); assert.ok(p.name.length <= 160); assert.ok(p.brand);
      assert.ok(CATEGORIES.includes(p.category));
      assert.match(p.price.amount, /^\d+\.\d{2}$/); assert.equal(p.price.currency, 'USD');
      assert.ok(['8.99', '16.49', '31.00'].includes(p.price.amount), 'price must be the store price, no markup');
      assert.equal(p.compare_at_price, null); assert.equal(typeof p.in_stock, 'boolean');
      assert.ok(!Number.isNaN(Date.parse(p.checked_at)));
      assert.ok(p.image_url === null || /^https:\/\//.test(p.image_url));
      assert.ok(p.ingredients === null || Array.isArray(p.ingredients));
      assert.ok(p.routine.periods.length > 0 && p.routine.periods.every((x: string) => ['morning', 'evening'].includes(x)));
      assert.ok(['daily', 'alternate_days', '2_3_per_week', 'weekly'].includes(p.routine.frequency));
      assert.ok(Array.isArray(p.person_cautions));
      assert.ok(p.concern_codes.every((c: string) => CONCERN_CODES.includes(c as any)));
      assert.ok(p.reason.length > 0 && p.reason.length <= 300);
      assert.ok(p.reason_codes.every((c: string) => /^[a-z_]+:[a-z_]+$/.test(c)));
    }
  });
});

test('2 to 3 options per step at different prices, best fit first', async () => {
  await withService({ productSourceFor: () => customSource([{ price: 40, fit: true }, { price: 9 }, { price: 20 }, { price: 9 }]) }, async (url) => {
    const r = await post(url, body({}, open));
    const groups = groupByNeed(r);
    assert.ok(groups.size >= 3);
    for (const [, g] of groups) {
      assert.ok(g.length >= 2 && g.length <= 3, `got ${g.length}`);
      assert.equal(new Set(g.map((p) => p.price.amount)).size, g.length);
      assert.equal(g[0].price.amount, '40.00', 'best fit comes first');
    }
  });
});

test('max_products and categories limits are respected', async () => {
  await withService({}, async (url) => {
    const a = await post(url, body({ limits: { max_products: 4, categories: [...CATEGORIES] } }, open));
    assert.ok(a.json.products.length <= 4 && a.json.products.length >= 1);
    const b = await post(url, body({ limits: { max_products: 12, categories: ['cleansers'] } }));
    assert.ok(b.json.products.length > 0 && b.json.products.every((p: any) => p.category === 'cleansers'));
  });
});

test('budget: best match shown even above budget, a cheaper option fits, a limitation when nothing fits', async () => {
  await withService({ productSourceFor: () => customSource([{ price: 45, fit: true }, { price: 9 }]) }, async (url) => {
    const r = await post(url, body({}, { ...open, monthly_budget: '20_50' }));
    let cheapestSum = 0;
    for (const [, g] of groupByNeed(r)) {
      assert.equal(g[0].price.amount, '45.00', 'best match regardless of price');
      cheapestSum += Math.min(...g.map((p) => Number(p.price.amount)));
    }
    assert.ok(cheapestSum * 1.085 <= 50, `cheapest picks ${cheapestSum} must fit 50 with markup`);
    assert.ok(!r.json.limitations.some((l: string) => /does not fit/.test(l)));
    const tight = await post(url, body({}, { ...open, monthly_budget: 'under_20' }));
    assert.equal(tight.status, 200);
    assert.ok(tight.json.limitations.some((l: string) => /does not fit your budget/.test(l)));
  });
  await withService({ productSourceFor: () => customSource([{ price: 30 }, { price: 25 }]) }, async (url) => {
    const r = await post(url, body({}, { ...open, monthly_budget: 'under_20' }));
    assert.ok(r.json.limitations.some((l: string) => /No .* found within your budget/.test(l)));
  });
});

test('avoid list: fragrance, essential oils and unknown ingredients are hidden', async () => {
  const mixed = () => customSource([{ price: 10, fragrance: true }, { price: 12, inci: null }, { price: 14, inci: ['Aqua', 'Lavandula Angustifolia Oil'] }, { price: 16 }, { price: 18 }]);
  await withService({ productSourceFor: mixed }, async (url) => {
    const r = await post(url, body({}, { ...open, avoid_codes: ['fragrance', 'essential_oils'] }));
    assert.equal(r.status, 200);
    for (const p of r.json.products) {
      assert.ok(Array.isArray(p.ingredients), 'unknown ingredients must be hidden');
      assert.doesNotMatch(p.ingredients.join(','), /parfum|fragrance|lavandula/i);
      assert.ok(Number(p.price.amount) >= 16);
    }
  });
  await withService({ productSourceFor: mixed }, async (url) => { // the person's own words also count
    const r = await post(url, body({}, { ...open, reaction_history: 'knows_ingredient', reaction_details: 'Fragrance makes my skin sting' }));
    assert.ok(r.json.products.every((p: any) => p.ingredients && !/parfum/i.test(p.ingredients.join(','))));
  });
});

test('avoid retinol: none anywhere. Under 18: no strong actives', async () => {
  await withService({}, async (url) => {
    const adult = { ...open, age_range: 'age_35_44', skin_type: 'normal', concerns: ['fine_lines', 'dark_spots', 'uneven_texture', 'acne_breakouts'], primary_goal: 'fine_lines', current_routine: 'multiple', product_interests: ['not_sure'] };
    const a = await post(url, body({}, { ...adult, avoid_codes: ['retinol'] }));
    assert.equal(a.status, 200);
    assert.ok(!/retinol/i.test(JSON.stringify(a.json.products)));
    const young = await post(url, body({}, { ...adult, age_range: 'under_18' }));
    assert.equal(young.status, 200);
    assert.ok(!/retinol|salicylic|exfoliants/i.test(JSON.stringify(young.json.products.map((p: any) => [p.external_id, p.category, p.ingredients]))));
  });
});

test('strong actives are evening only and start 2-3 times a week; the caution mentions the active', () => {
  const q = toRuleInputs({ age_range: '35_44', skin_type: 'normal', concerns: [], sensitivity: 'rarely', goal: 'maintain', routine: 'multiple', reactions: 'none', product_interests: ['not_sure'], scan_choice: 'no' }).questionnaire;
  const base = routineToNeeds(runPreview(q).routine!)[0]!;
  const need: ProductNeed = { ...base, item_code: 'retinol_serum', type: 'treatment_serum', ingredients: ['retinol'] };
  const card: ProductCard = { need_code: 'retinol_serum', name: 'R', brand: 'B', price: 10, currency: 'USD', image_url: 'https://a.example.com/i.jpg', description: null, in_stock: true,
    source_url: 'https://shop.example.com/p/1', source_domain: 'shop.example.com', fetched_at: NOW().toISOString(), ingredients_verified: true, detected_ingredients: ['retinol'], ingredients_inci: ['Aqua', 'Retinol'] };
  const routine = { am: [], pm: [{ order: 1, item_code: 'retinol_serum', label: 'Retinol serum', type: 'treatment_serum' as const, ingredients: ['retinol'], reason: '' }], excluded: [] };
  const out = toProductOut(candidate(card, need, q), need, 'serums', routine, q, [], false);
  assert.deepEqual(out.routine.periods, ['evening']);
  assert.equal(out.routine.frequency, '2_3_per_week');
  assert.ok(out.person_cautions.some((c) => /active/i.test(c)));
});

test('sensitive skin gets a fragrance-free option where one exists', async () => {
  await withService({ productSourceFor: () => customSource([{ price: 10, fragrance: true, fit: true }, { price: 12, fragrance: true, fit: true }, { price: 40, fragrance: false }]) }, async (url) => {
    const r = await post(url, body({}, { ...open, sensitivity_level: 'very_sensitive' }));
    for (const [, g] of groupByNeed(r)) assert.ok(g.some((p) => !/parfum/i.test(p.ingredients.join(','))), 'needs a fragrance-free option');
  });
});

test('unknown stock and missing brand are dropped; store medical claims are not passed on', async () => {
  await withService({ productSourceFor: () => customSource([{ price: 10, stock: null }, { price: 11, brand: null }, { price: 12, desc: 'Treats acne fast and cures redness' }, { price: 13, desc: 'Gentle daily step.' }]) }, async (url) => {
    const r = await post(url, body({}, open));
    assert.equal(r.status, 200);
    for (const p of r.json.products) {
      assert.ok(Number(p.price.amount) >= 12);
      assert.ok(p.description === null || !/treat|cure/i.test(p.description));
      assert.equal(p.in_stock, true);
    }
    assert.ok(r.json.products.some((p: any) => p.description === 'Gentle daily step.'));
  });
});

test('every product has a picture, and a picture link that does not open is removed', async () => {
  const good = await start({ checkImage: async () => true });
  const g = await post(good.url, body({}, open));
  await good.close();
  assert.equal(g.status, 200);
  assert.ok(g.json.products.length > 0 && g.json.products.every((p: any) => typeof p.image_url === 'string' && p.image_url.startsWith('https://')));

  const bad = await start({ checkImage: async (u) => !u.endsWith('-1.jpg') });
  const b = await post(bad.url, body({}, open));
  await bad.close();
  assert.equal(b.status, 200);
  assert.ok(b.json.products.some((p: any) => p.image_url === null), 'a broken picture link is dropped');
  assert.ok(b.json.products.some((p: any) => p.image_url), 'working pictures stay');
});

test('demo switch: products with unreadable ingredients are shown with a warning; by default they stay hidden', async () => {
  const unknown = customSource([{ price: 12, inci: null }]);
  const safe = await start({ productSourceFor: () => unknown });
  const a = await post(safe.url, body({}, { avoid_codes: ['fragrance'] }));
  await safe.close();
  assert.equal(a.status, 502);

  const demo = await start({ productSourceFor: () => unknown, allowUnverifiedIngredients: true });
  const b = await post(demo.url, body({}, { avoid_codes: ['fragrance'] }));
  await demo.close();
  assert.equal(b.status, 200);
  assert.ok(b.json.products.length > 0 && b.json.products.every((p: any) => p.ingredients === null));
  assert.ok(b.json.limitations.some((l: string) => /could not be read.*not checked/i.test(l)));
});

test('demo switch still removes a product whose readable ingredients contain fragrance', async () => {
  const src = customSource([{ price: 12, fragrance: true }, { price: 14, inci: null }]);
  const demo = await start({ productSourceFor: () => src, allowUnverifiedIngredients: true });
  const r = await post(demo.url, body({}, { avoid_codes: ['fragrance'] }));
  await demo.close();
  assert.equal(r.status, 200);
  assert.ok(r.json.products.every((p: any) => p.ingredients === null), 'the fragrance product is gone');
});
