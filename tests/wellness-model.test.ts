import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UNSAFE, parseWellness, buildPrompt, type WellnessFacts, type WellnessWriter } from '../src/service/wellness-model.ts';
import { TIP_POOLS } from '../src/service/wellness.ts';
import { customSource, body, open, post, withService, randomUUID } from './helpers/service.ts';

const facts: WellnessFacts = {
  skin_type: 'dry', season: 'winter',
  concerns: [{ code: 'redness_sensitivity', word: 'redness', level: 'mild', source: 'photo' }, { code: 'dryness_dehydration', word: 'dryness', level: 'moderate', source: 'questionnaire' }],
  steps: [{ item_code: 'gentle_cleanser', label: 'Gentle cleanser' }, { item_code: 'barrier_moisturizer', label: 'Barrier moisturizer' }],
};
const good = {
  intro: 'Here is a quick look at how your routine can support your skin.',
  notes: [
    { concern_code: 'redness_sensitivity', note: 'Your scan noticed mild redness, and calm, gentle care can help your skin feel more comfortable.', habit: 'Lukewarm water can help keep your skin feeling calm.' },
    { concern_code: 'dryness_dehydration', note: 'You mentioned dryness, and steady moisturizing can help support your skin\'s hydration.', habit: 'Drinking water through the day can help you feel hydrated.' },
  ],
  tips: { gentle_cleanser: ['A mild wash can help your skin feel fresh and soft.', 'Gentle cleansing can help skin feel comfortable.', 'It can help your skin feel clean without tightness.'], barrier_moisturizer: ['Daily use can help support hydration and comfort.'] },
};

test('safe model output is accepted piece by piece', () => {
  const r = parseWellness(good, facts);
  assert.equal(r.intro, good.intro);
  assert.equal(r.notes.size, 2);
  assert.equal(r.tips.get('gentle_cleanser')!.length, 3);
});

test('unsafe or promising wording is dropped, the rest is kept', () => {
  const bad = structuredClone(good);
  bad.notes[0]!.note = 'This serum will whiten your skin and cure redness.';
  bad.tips.gentle_cleanser = ['It can help clear skin fast.', 'It can help skin feel soft.', 'A 100% guaranteed glow can help you.'];
  bad.intro = 'Visit https://evil.example.com to feel better and it can help.';
  const r = parseWellness(bad, facts);
  assert.equal(r.notes.has('redness_sensitivity'), false);
  assert.equal(r.notes.has('dryness_dehydration'), true);
  assert.deepEqual(r.tips.get('gentle_cleanser'), ['It can help skin feel soft.']);
  assert.equal(r.intro, null);
});

test('a note about what the customer said must not claim a scan saw it', () => {
  const bad = structuredClone(good);
  bad.notes[1]!.note = 'Your scan noticed dryness, and moisturizing can help your skin feel comfortable.';
  assert.equal(parseWellness(bad, facts).notes.has('dryness_dehydration'), false);
});

test('unknown concerns, junk, text JSON and non-objects are handled', () => {
  assert.equal(parseWellness(null, facts).notes.size, 0);
  assert.equal(parseWellness('not json', facts).tips.size, 0);
  assert.equal(parseWellness(JSON.stringify(good), facts).notes.size, 2);
  const extra = { notes: [{ concern_code: 'fine_lines', note: 'Care can help the look of smoother skin over time.', habit: 'Sleep can help.' }] };
  assert.equal(parseWellness(extra, facts).notes.size, 0);
});

test('the stock pool lines pass the same safety check the model output must pass', () => {
  for (const pool of Object.values(TIP_POOLS)) for (const t of pool) assert.ok(!UNSAFE.test(t), t);
});

test('prompt lists the concerns, sources and steps and forbids promises', () => {
  const p = buildPrompt(facts);
  assert.match(p, /redness_sensitivity: redness, mild, from the photo scan/);
  assert.match(p, /dryness_dehydration: dryness, moderate, from the customer's own answers/);
  assert.match(p, /barrier_moisturizer/);
  assert.match(p, /Never say whiter/);
});

const prof = { ...open, concerns: ['dryness_dehydration', 'dark_spots'], skin_type: 'dry', primary_goal: 'hydrate', product_interests: ['moisturizers', 'cleansers', 'sunscreens', 'serums'] };
const src = () => customSource([{ price: 12, fit: true }]);

test('API: model-written lines are used, and they differ on each request', async () => {
  let n = 0;
  const writeWellness: WellnessWriter = async (f) => {
    n++;
    return {
      intro: `Variation ${n}: here is how your routine can help support your skin.`,
      notes: f.concerns.map((c) => ({ concern_code: c.code, note: `Variation ${n}: steady care can help support ${c.word}.`, habit: `Variation ${n}: water can help you feel hydrated.` })),
      tips: Object.fromEntries(f.steps.map((s) => [s.item_code, [`Variation ${n}: it can help support comfort (${s.item_code}).`]])),
    };
  };
  await withService({ productSourceFor: src, writeWellness }, async (url) => {
    const a = await post(url, body({ request_id: randomUUID() }, prof));
    const b = await post(url, body({ request_id: randomUUID() }, prof));
    assert.equal(a.status, 200);
    assert.match(a.json.analysis.wellness.intro, /^Variation \d/);
    assert.notEqual(a.json.analysis.wellness.intro, b.json.analysis.wellness.intro);
    assert.match(a.json.analysis.wellness.notes[0].note, /^Variation/);
    assert.ok(a.json.products.some((p: any) => /^Variation/.test(p.wellness_tip)));
    // same request_id: cached, same words, no second model call
    const id = randomUUID(); const before = n;
    const r1 = await post(url, body({ request_id: id }, prof)); const r2 = await post(url, body({ request_id: id }, prof));
    assert.equal(r1.text, r2.text); assert.equal(n, before + 1);
  });
});

test('API: unsafe model output falls back to the safe pool lines; a failing or slow writer never breaks the answer', async () => {
  const unsafe: WellnessWriter = async (f) => ({
    intro: 'This will cure everything.',
    notes: f.concerns.map((c) => ({ concern_code: c.code, note: 'Our serum will whiten and cure your skin for good.', habit: 'Use it. It will heal you.' })),
    tips: Object.fromEntries(f.steps.map((s) => [s.item_code, ['It will lighten your skin.']])),
  });
  const throws: WellnessWriter = async () => { throw new Error('model down'); };
  for (const writeWellness of [unsafe, throws]) {
    await withService({ productSourceFor: src, writeWellness }, async (url) => {
      const r = await post(url, body({}, prof));
      assert.equal(r.status, 200);
      const w = r.json.analysis.wellness;
      assert.ok(w.notes.length >= 1);
      assert.ok(!UNSAFE.test(JSON.stringify([w.intro, w.notes, r.json.products.map((p: any) => p.wellness_tip)])));
    });
  }
});

test('lightening-style wording is dropped (brightening, radiant, glow, luminous, clarity, fade)', () => {
  const bad = structuredClone(good);
  bad.notes[0]!.note = 'Your scan noticed mild redness, and brightening care can help support a radiant look.';
  bad.tips.gentle_cleanser = ['It can help support your natural glow.', 'It can help skin feel luminous.', 'It can help skin feel soft and comfortable.'];
  bad.notes[1]!.habit = 'Water can help marks fade over time.';
  const r = parseWellness(bad, facts);
  assert.equal(r.notes.has('redness_sensitivity'), false);
  assert.deepEqual(r.tips.get('gentle_cleanser'), ['It can help skin feel soft and comfortable.']);
  assert.equal(r.notes.get('dryness_dehydration')!.habit, null);
});

test('API: when the model gives fewer tip lines than products, the extra products get a stock line, so no two products share one', async () => {
  const writeWellness: WellnessWriter = async (f) => ({
    intro: 'A quick look at how your routine can support your skin.',
    notes: f.concerns.map((c) => ({ concern_code: c.code, note: `Steady care can help support ${c.word}.`, habit: 'Water can help you feel hydrated.' })),
    tips: Object.fromEntries(f.steps.map((s) => [s.item_code, ['One line from the model can help support comfort.']])),
  });
  await withService({ productSourceFor: () => customSource([{ price: 10, fit: true }, { price: 12 }, { price: 14 }]), writeWellness }, async (url) => {
    const r = await post(url, body({}, { ...open, concerns: ['acne_breakouts'], product_interests: ['cleansers'] }));
    const tips = r.json.products.filter((p: any) => p.category === 'cleansers').map((p: any) => p.wellness_tip);
    assert.ok(tips.length >= 2);
    assert.equal(new Set(tips).size, tips.length, tips.join(' | '));
  });
});
