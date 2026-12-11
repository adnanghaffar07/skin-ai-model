import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HYDRATION_POOL, TIP_POOLS, WELLNESS_REMINDER, buildWellness, pick } from '../src/service/wellness.ts';
import { CONCERN_CODES } from '../src/service/contract.ts';
import { customSource, body, open, post, withService, randomUUID } from './helpers/service.ts';

// Words that promise whitening, lightening, clearing, curing or a guaranteed result must never appear.
const BANNED = /\b(whiten\w*|lighten\w*|bleach\w*|fairer|fair skin|white skin|clear skin|clears?\b|cure[sd]?|treat\w*|heal(s|ed|ing)?|remove[sd]? (spots|marks|scars)|eliminat\w*|erase[sd]?|guarantee\w*|permanent\w*|100%|you will|will (be|become|get)|diagnos\w*|disease\w*)\b/i;

test('every wellness line (all variants) is short, hedged and makes no promise', async () => {
  const mod = await import('../src/service/wellness.ts');
  const lines: [string, string][] = [];
  for (const [k, pool] of Object.entries(TIP_POOLS)) pool.forEach((t) => lines.push([k, t]));
  HYDRATION_POOL.forEach((t) => lines.push(['hydration', t]));
  const dummy = CONCERN_CODES.map((code) => ({ code, level: 'moderate' as const, source: 'photo' as const, note: '' }));
  for (let i = 0; i < 40; i++) {
    const w = mod.buildWellness(dummy, [], `seed-${i}`)!;
    lines.push(['intro', w.intro]);
    w.notes.forEach((n) => { lines.push([n.concern_code, n.note]); lines.push([n.concern_code + ':habit', n.habit]); });
  }
  const all = [...new Set(lines.map((l) => l[1]))];
  assert.ok(all.length > 60, 'many different lines exist');
  for (const [k, t] of lines) {
    assert.ok(t.length > 10 && t.length <= 260, `${k} length: ${t}`);
    assert.ok(!BANNED.test(t), `${k}: banned wording in "${t}"`);
    assert.ok(/\b(help|helps|can|support|supports)\b/i.test(t), `${k}: must be hedged: "${t}"`);
  }
  assert.ok(!BANNED.test(WELLNESS_REMINDER));
});

test('pick: same seed gives the same line, different seeds give different lines', () => {
  const pool = ['a', 'b', 'c', 'd'];
  assert.equal(pick(pool, 'x', 's'), pick(pool, 'x', 's'));
  const seen = new Set(Array.from({ length: 40 }, (_, i) => pick(pool, `req-${i}`, 's')));
  assert.ok(seen.size >= 3);
});

test('every concern has pools, and four notes at most, strongest first, with the products that target it', () => {
  const concerns = [
    { code: 'dark_spots' as const, level: 'mild' as const, source: 'photo' as const, note: '' },
    { code: 'dryness_dehydration' as const, level: 'high' as const, source: 'questionnaire' as const, note: '' },
    { code: 'acne_breakouts' as const, level: 'moderate' as const, source: 'photo' as const, note: '' },
    { code: 'redness_sensitivity' as const, level: 'mild' as const, source: 'photo' as const, note: '' },
    { code: 'fine_lines' as const, level: 'mild' as const, source: 'photo' as const, note: '' },
  ];
  const products = [{ external_id: 'P1', concern_codes: ['dryness_dehydration'] }, { external_id: 'P2', concern_codes: ['dark_spots', 'acne_breakouts'] }] as any;
  const w = buildWellness(concerns, products, 'r1')!;
  assert.equal(w.notes.length, 4);
  assert.equal(w.notes[0]!.concern_code, 'dryness_dehydration');
  assert.deepEqual(w.notes[0]!.product_external_ids, ['P1']);
  assert.match(w.notes[0]!.note, /dryness/i);
  assert.match(w.notes.find((n) => n.concern_code === 'acne_breakouts')!.note, /scan|photo/i);
  assert.equal(buildWellness([], products, 'r1'), null);
  for (const c of CONCERN_CODES) assert.ok(buildWellness([{ code: c, level: 'mild', source: 'photo', note: '' }], [], 's')!.notes[0]!.habit.length > 10);
});

test('API: products have wellness_tip, the answer has wellness notes, words differ between requests but not for the same request_id', async () => {
  await withService({ productSourceFor: () => customSource([{ price: 12, fit: true }]) }, async (url) => {
    const mk = (id: string) => body({ request_id: id }, { ...open, concerns: ['dryness_dehydration', 'dark_spots'], skin_type: 'dry', primary_goal: 'hydrate', product_interests: ['moisturizers', 'cleansers', 'sunscreens', 'serums'] });
    const a = await post(url, mk(randomUUID()));
    assert.equal(a.status, 200);
    const m = a.json.products.find((p: any) => p.category === 'moisturizers');
    assert.ok(m, 'a moisturizer is returned');
    assert.ok(HYDRATION_POOL.includes(m.wellness_tip), 'dry customer gets a hydration line');
    const w = a.json.analysis.wellness;
    assert.ok(w && w.notes.length >= 1 && w.reminder === WELLNESS_REMINDER);
    for (const n of w.notes) for (const t of [n.note, n.habit]) assert.ok(!BANNED.test(t));
    for (const p of a.json.products) assert.ok(!p.wellness_tip || !BANNED.test(p.wellness_tip));
    // Different request_ids: more than one wording appears.
    const texts = new Set<string>();
    for (let i = 0; i < 12; i++) { const r = await post(url, mk(randomUUID())); texts.add(JSON.stringify(r.json.analysis.wellness.notes.map((n: any) => n.note)) + r.json.products.map((p: any) => p.wellness_tip).join('|')); }
    assert.ok(texts.size > 3, `expected variety, got ${texts.size}`);
    // Same request_id again: identical.
    const id = randomUUID();
    const r1 = await post(url, mk(id)); const r2 = await post(url, mk(id));
    assert.equal(r1.text, r2.text);
  });
});

test('API: analysis.routine lists morning and evening steps in order, each linked to its picked products', async () => {
  await withService({ productSourceFor: () => customSource([{ price: 12, fit: true }, { price: 20 }]) }, async (url) => {
    const r = await post(url, body({}, { ...open, concerns: ['acne_breakouts'], product_interests: ['cleansers', 'serums', 'moisturizers', 'sunscreens'] }));
    assert.equal(r.status, 200);
    const rt = r.json.analysis.routine;
    assert.ok(rt && rt.morning.length > 0 && rt.evening.length > 0);
    const ids = new Set(r.json.products.map((p: any) => p.external_id));
    for (const list of [rt.morning, rt.evening]) {
      list.forEach((s: any, i: number) => {
        assert.equal(s.order, i + 1);
        assert.ok(s.label && s.item_code && s.product_external_ids.length > 0);
        for (const id of s.product_external_ids) assert.ok(ids.has(id));
      });
    }
    // sunscreen is morning only
    assert.ok(rt.morning.some((s: any) => /sunscreen/.test(s.item_code)));
    assert.ok(!rt.evening.some((s: any) => /sunscreen/.test(s.item_code)));
    // the cleanser comes first in both
    assert.match(rt.morning[0].item_code, /cleanser/);
    assert.match(rt.evening[0].item_code, /cleanser/);
    // a step's products agree with their own routine.periods
    for (const s of rt.morning) for (const id of s.product_external_ids) assert.ok(r.json.products.find((p: any) => p.external_id === id).routine.periods.includes('morning'));
    for (const s of rt.evening) for (const id of s.product_external_ids) assert.ok(r.json.products.find((p: any) => p.external_id === id).routine.periods.includes('evening'));
  });
});

test('products of the same step get different tip lines when the step has several lines', async () => {
  await withService({ productSourceFor: () => customSource([{ price: 10, fit: true }, { price: 12 }, { price: 14 }]) }, async (url) => {
    for (let i = 0; i < 5; i++) {
      const r = await post(url, body({}, { ...open, concerns: ['acne_breakouts'], product_interests: ['cleansers'] }));
      const tips = r.json.products.filter((p: any) => p.category === 'cleansers').map((p: any) => p.wellness_tip);
      assert.ok(tips.length >= 2);
      assert.equal(new Set(tips).size, tips.length, `same tip twice: ${tips.join(' | ')}`);
    }
  });
});
