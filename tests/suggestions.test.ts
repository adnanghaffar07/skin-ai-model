import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UNSAFE, parseWellness, buildPrompt, type WellnessFacts, type WellnessWriter } from '../src/service/wellness-model.ts';
import { GOAL_POOL, SUGGESTION_POOLS, buildSuggestions, lifestyleOrder, type SuggestCtx } from '../src/service/suggestions.ts';
import { customSource, body, open, post, withService, randomUUID } from './helpers/service.ts';

const facts: WellnessFacts = {
  skin_type: 'dry', season: 'winter',
  concerns: [{ code: 'redness_sensitivity', word: 'redness', level: 'mild', source: 'photo' }, { code: 'dryness_dehydration', word: 'dryness', level: 'moderate', source: 'questionnaire' }],
  steps: [{ item_code: 'gentle_cleanser', label: 'Gentle cleanser' }],
  profile: { goal: 'dark_spots', age: '25_34', routine: 'cleanser_only' },
  climate: { season: 'winter', heat: 'cold', air: 'dry', uv: 'low', country: 'US' },
};
const sg = (topic: string, title: string, text: string) => ({ topic, title, text });
const modelOut = (suggestions: unknown[]) => ({ suggestions });

test('every fallback suggestion line passes the safety check, is hedged and does not repeat a concern word', () => {
  const WORDS = /\b(breakouts?|acne|dark spots?|dryness|fine lines?|redness|uneven texture|shine|dark circles?|blackheads?|pores?|pigmentation)\b/i;
  const all = [...Object.values(GOAL_POOL).flat(), ...Object.values(SUGGESTION_POOLS.SEASON_POOL).flat(), ...Object.values(SUGGESTION_POOLS.LIFE_POOL).flat()];
  assert.ok(all.length >= 40);
  for (const l of all) {
    assert.ok(!UNSAFE.test(l.title) && !UNSAFE.test(l.text), `${l.title} | ${l.text}`);
    assert.match(l.text, /\b(help|helps|can|may|support|supports|could)\b/i, l.text);
    assert.ok(!WORDS.test(l.title) && !WORDS.test(l.text), `concern word: ${l.text}`);
    assert.ok(l.title.length >= 8 && l.title.length <= 60 && l.text.length <= 260);
  }
});

test('the even tone goal uses the safe wording and never whitening, lightening or brightening', () => {
  for (const l of GOAL_POOL.dark_spots) assert.match(l.title + l.text, /even/i);
  assert.ok(!UNSAFE.test('For a more even-looking tone'));
  for (const bad of ['For a lighter tone', 'Whiter skin', 'A brighter look', 'Brightening care', 'Skin lightening']) assert.ok(UNSAFE.test(bad), bad);
});

test('suggestions the model wrote are kept when they pass; unsafe, concern-repeating, scan-claiming and unknown-topic ones are dropped', () => {
  const r = parseWellness(modelOut([
    sg('goal', 'For a more even-looking tone', 'Daily sunscreen and steady care can help support a more even-looking tone over time.'),
    sg('sleep', 'Rest and your skin', 'Regular, restful sleep can help your skin look more rested.'),
    sg('diet', 'Eating well', 'Adding foods that lighten skin can help you.'),          // lightening wording
    sg('stress', 'Winding down', 'A calm evening can help your redness settle.'),         // repeats a concern
    sg('hydration', 'Water', 'Your scan showed that water can help your skin.'),           // claims a scan
    sg('weather', 'Cold days', 'Cold days can help nothing at all really.'),               // unknown topic
    sg('sun', 'Whiter skin', 'Sunscreen can help support your skin every morning.'),       // unsafe title
  ]), facts);
  assert.deepEqual(r.suggestions!.map((s) => s.topic), ['goal', 'sleep']);
});

test('at most 4 suggestions and one per topic', () => {
  const t = ['goal', 'season', 'sleep', 'sun', 'diet'];
  const r = parseWellness(modelOut([...t, 'goal', 'sleep'].map((x, i) => sg(x, `Heading number ${i}`, `Steady habits can help support your skin, idea ${i}.`))), facts);
  assert.equal(r.suggestions!.length, 4);
  assert.equal(new Set(r.suggestions!.map((s) => s.topic)).size, 4);
});

test('prompt carries the goal phrase, the age, the weather and the rules for suggestions, and never the raw goal text', () => {
  const p = buildPrompt(facts);
  assert.match(p, /main goal: a more even-looking tone/);
  assert.match(p, /age range 25_34/);
  assert.match(p, /winter, cold, dry air, low UV, country US/);
  assert.match(p, /"suggestions"/);
  assert.match(p, /BEYOND the concern notes/);
});

const ctx = (over: Partial<SuggestCtx> = {}): SuggestCtx => ({ goal: 'dark_spots', goalConcern: 'dark_spots', age: '25_34', skin_type: 'oily', season: 'winter', ...over });
const prod = (id: string, category: string, codes: string[] = []) => ({ external_id: id, category, concern_codes: codes } as any);

test('buildSuggestions always gives 3 to 4 items, always covers the goal and the season, and is the same for the same seed', () => {
  const a = buildSuggestions(ctx(), [], 'seed-1');
  assert.equal(a.length, 4);
  assert.equal(a[0]!.topic, 'goal'); assert.equal(a[1]!.topic, 'season');
  assert.deepEqual(a, buildSuggestions(ctx(), [], 'seed-1'));
  assert.equal(new Set(a.map((x) => x.topic)).size, a.length);
  const titles = new Set<string>();
  for (let i = 0; i < 12; i++) buildSuggestions(ctx(), [], `s${i}`).forEach((x) => titles.add(x.title));
  assert.ok(titles.size > 6, 'different requests read differently');
});

test('a goal of maintaining or a healthy routine has no goal item; the list is still filled', () => {
  for (const goal of ['maintain', 'healthy_routine', null] as const) {
    const a = buildSuggestions(ctx({ goal, goalConcern: null }), [], 'x');
    assert.equal(a.length, 4); assert.ok(!a.some((x) => x.topic === 'goal'));
  }
});

test('model items fill first; missing goal and season are added from the safe pools', () => {
  const a = buildSuggestions(ctx(), [], 'x', [{ topic: 'sleep', title: 'Rest and your skin', text: 'Regular sleep can help your skin look rested.' }]);
  assert.deepEqual(a.map((x) => x.topic).slice(0, 2), ['goal', 'season']);
  assert.ok(a.some((x) => x.topic === 'sleep' && x.title === 'Rest and your skin'));
});

test('the age range and skin type choose the everyday topics first', () => {
  assert.equal(lifestyleOrder('18_24', 'oily')[0], 'sleep');
  assert.equal(lifestyleOrder('35_44', 'oily')[0], 'stress');
  assert.equal(lifestyleOrder('55_plus', 'oily')[0], 'sun');
  assert.equal(lifestyleOrder('25_34', 'dry')[0], 'hydration');
});

test('products are linked only when they fit: goal by concern, sun and hydration by category, at most 3', () => {
  const products = [prod('s1', 'sunscreens'), prod('m1', 'moisturizers', ['dark_spots']), prod('v1', 'serums', ['dark_spots']), prod('v2', 'serums', ['dark_spots']), prod('v3', 'serums', ['dark_spots']), prod('c1', 'cleansers')];
  const a = buildSuggestions(ctx({ skin_type: 'dry' }), products, 'x', [
    { topic: 'sun', title: 'Daily sun habits', text: 'Sunscreen every morning can help protect your skin.' },
    { topic: 'sleep', title: 'Sleep and skin', text: 'Restful sleep can help your skin look rested.' },
  ]);
  const goal = a.find((x) => x.topic === 'goal')!;
  assert.equal(goal.product_external_ids.length, 3);
  assert.ok(!goal.product_external_ids.includes('c1') && !goal.product_external_ids.includes('s1'));
  assert.deepEqual(a.find((x) => x.topic === 'sun')!.product_external_ids, ['s1']);
  assert.deepEqual(a.find((x) => x.topic === 'sleep')!.product_external_ids, []);
  assert.deepEqual(a.find((x) => x.topic === 'season')!.product_external_ids, ['m1']); // winter: a moisturizer
});

const prof = { ...open, concerns: ['redness_sensitivity'], skin_type: 'oily', primary_goal: 'even_tone', age_range: 'age_25_34', product_interests: ['moisturizers', 'cleansers', 'sunscreens', 'serums'] };
const src = () => customSource([{ price: 12, fit: true }]);

test('API: wellness.suggestions is there with 3 to 4 safe items even when no scan or concern covers the goal, and the reminder is always sent', async () => {
  await withService({ productSourceFor: src }, async (url) => {
    const r = await post(url, body({ request_id: randomUUID() }, prof));
    assert.equal(r.status, 200);
    const w = r.json.analysis.wellness;
    assert.ok(w.suggestions.length >= 3 && w.suggestions.length <= 4);
    assert.equal(w.suggestions[0].topic, 'goal');
    assert.match(w.suggestions[0].title + w.suggestions[0].text, /even/i);
    for (const s of w.suggestions) {
      assert.deepEqual(Object.keys(s).sort(), ['product_external_ids', 'text', 'title', 'topic']);
      assert.ok(!UNSAFE.test(s.title + ' ' + s.text), s.text);
      assert.ok(s.product_external_ids.length <= 3);
    }
    assert.ok(w.reminder.length > 20);
    // suggestions do not repeat the concern note
    assert.ok(!w.suggestions.some((s: any) => /redness/i.test(s.title + s.text)));
  });
});

test('API: a customer with no concerns still gets wellness (empty notes, suggestions filled); same request_id gives the same words', async () => {
  await withService({ productSourceFor: src }, async (url) => {
    const id = randomUUID();
    const a = await post(url, body({ request_id: id }, { ...prof, concerns: [], skin_type: 'normal', primary_goal: 'maintain' }));
    const b = await post(url, body({ request_id: id }, { ...prof, concerns: [], skin_type: 'normal', primary_goal: 'maintain' }));
    assert.equal(a.status, 200);
    assert.deepEqual(a.json.analysis.wellness.notes, []);
    assert.ok(a.json.analysis.wellness.suggestions.length >= 3);
    assert.equal(a.text, b.text);
  });
});

test('API: model-written suggestions are used and differ per request; unsafe ones fall back to the safe pools', async () => {
  let n = 0;
  const writeWellness: WellnessWriter = async () => { n++; return modelOut([
    sg('goal', `Idea ${n} for a more even-looking tone`, `Version ${n}: daily sunscreen can help support a more even-looking tone.`),
    sg('season', `Cold season ${n}`, `Version ${n}: a richer moisturizer can help your skin feel comfortable in cold air.`),
    sg('sleep', `Sleep ${n}`, `Version ${n}: regular sleep can help your skin look rested.`),
  ]); };
  await withService({ productSourceFor: src, writeWellness }, async (url) => {
    const a = await post(url, body({ request_id: randomUUID() }, prof));
    const b = await post(url, body({ request_id: randomUUID() }, prof));
    assert.match(a.json.analysis.wellness.suggestions[0].title, /^Idea \d/);
    assert.notEqual(a.json.analysis.wellness.suggestions[0].title, b.json.analysis.wellness.suggestions[0].title);
  });
  const evil: WellnessWriter = async () => modelOut([
    sg('goal', 'Whiter skin fast', 'This can help whiten your skin and fade marks.'),
    sg('season', 'Brightening winter', 'A glow can help you all winter.'),
  ]);
  await withService({ productSourceFor: src, writeWellness: evil }, async (url) => {
    const r = await post(url, body({ request_id: randomUUID() }, prof));
    const w = r.json.analysis.wellness;
    assert.ok(w.suggestions.length >= 3);
    assert.ok(!UNSAFE.test(JSON.stringify(w.suggestions)));
  });
});

test('the goal item links products of the goal concern (feature code pigmentation = concern dark_spots), not nothing', async () => {
  await withService({ productSourceFor: src }, async (url) => {
    const r = await post(url, body({ request_id: randomUUID() }, { ...prof, concerns: ['dark_spots'], primary_goal: 'even_tone' }));
    const goal = r.json.analysis.wellness.suggestions.find((s: any) => s.topic === 'goal');
    assert.ok(goal && goal.product_external_ids.length > 0, JSON.stringify(goal));
  });
});

test('prompt: no greeting in the intro, no goal item for a general goal, no compliments, no age wording', () => {
  const p = buildPrompt({ ...facts, profile: { goal: 'maintain', age: '25_34', routine: null } });
  assert.match(p, /Do not start with a greeting/);
  assert.match(p, /ONLY when it is a specific goal/);
  assert.match(p, /No compliments/);
  assert.ok(UNSAFE.test('Daily use keeps your pores free of buildup'));
});

test('body-health claims are blocked in suggestions (vitality, immunity, hormones, detox, inflammation)', () => {
  for (const bad of ['Quality rest supports long-term vitality', 'Foods that support immunity', 'Balances your hormones', 'A gentle detox for your skin', 'Helps lower inflammation'])
    assert.ok(UNSAFE.test(bad), bad);
  assert.ok(!UNSAFE.test('Sipping water through the day can help your skin feel comfortable'));
});

test('function claims and mood talk are blocked (elasticity, collagen, renewal, demeanor, mindset)', () => {
  for (const bad of ['Can support skin elasticity', 'Boosts collagen', 'Regular renewal cycles', 'Supports a calm demeanor', 'A steady mindset'])
    assert.ok(UNSAFE.test(bad), bad);
});

test('a customer who says dark circles is a concern gets an eye cream, with no scan at all', async () => {
  const eyeSrc = () => customSource([{ price: 12, fit: true }]);
  await withService({ productSourceFor: eyeSrc }, async (url) => {
    const r = await post(url, body({ request_id: randomUUID() }, { ...open, concerns: ['dark_circles'], skin_type: 'normal', primary_goal: 'maintain', product_interests: ['not_sure'] }));
    assert.equal(r.status, 200);
    assert.ok(r.json.analysis.concerns.some((c: any) => c.code === 'dark_circles' && c.source === 'questionnaire'));
    assert.ok(r.json.products.some((p: any) => p.category === 'eye_care'), r.json.products.map((p: any) => p.category).join(','));
    const n = r.json.analysis.wellness.notes.find((x: any) => x.concern_code === 'dark_circles');
    assert.ok(n && n.product_external_ids.length > 0 && !/\b(scan|photo)\b/i.test(n.note));
  });
});
