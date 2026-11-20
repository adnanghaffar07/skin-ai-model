// Small parts of the service: model fallback, photo download guards, search cache, profile mapping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FallbackProvider } from '../src/providers/fallback-provider.ts';
import { checkImageUrl, makeFetchImage } from '../src/service/image.ts';
import { CachedSource } from '../src/service/cache.ts';
import { mapProfile } from '../src/service/map.ts';
import { routineToNeeds } from '../src/products/needs.ts';
import { runPreview } from '../src/pipeline.ts';
import { toRuleInputs } from '../src/questionnaire.ts';
import type { AiProvider } from '../src/providers/ai-provider.ts';
import { customSource } from './helpers/service.ts';
import { claimFree } from '../src/service/products.ts';

const IMG = { imageBytes: new Uint8Array(), mimeType: 'image/jpeg' as const };

test('FallbackProvider uses the next model when one fails or is too slow', async () => {
  const bad: AiProvider = { name: 'bad', async analyze() { throw new Error('x'); } };
  const slow: AiProvider = { name: 'slow', analyze: () => new Promise(() => {}) };
  const good: AiProvider = { name: 'good', async analyze() { return { ok: 1 }; } };
  assert.deepEqual(await new FallbackProvider([bad, good]).analyze(IMG), { ok: 1 });
  const fp = new FallbackProvider([slow, good], 100);
  assert.deepEqual(await fp.analyze(IMG), { ok: 1 });
  assert.equal(fp.lastUsed, 'good');
  await assert.rejects(new FallbackProvider([bad]).analyze(IMG));
});

test('photo download guards: https only, no private hosts, no redirects, type and size limits', async () => {
  assert.throws(() => checkImageUrl('http://a.example.com/x.jpg'));
  assert.throws(() => checkImageUrl('https://127.0.0.1/x.jpg'));
  assert.throws(() => checkImageUrl('https://localhost/x.jpg'));
  assert.throws(() => checkImageUrl('https://user:pw@a.example.com/x.jpg'));
  assert.throws(() => checkImageUrl('https://evil.example.org/x.jpg', ['storage.example.com']));
  assert.ok(checkImageUrl('https://files.storage.example.com/x.jpg', ['storage.example.com']));
  const fakeFetch = (status: number, type: string, size: number): typeof fetch => (async () =>
    new Response(new Uint8Array(size), { status, headers: { 'content-type': type } })) as unknown as typeof fetch;
  assert.equal((await makeFetchImage([], 1000, fakeFetch(200, 'image/png', 10))('https://a.example.com/x')).mimeType, 'image/png');
  await assert.rejects(makeFetchImage([], 1000, fakeFetch(302, 'text/html', 0))('https://a.example.com/x'));
  await assert.rejects(makeFetchImage([], 1000, fakeFetch(200, 'text/html', 10))('https://a.example.com/x'));
  await assert.rejects(makeFetchImage([], 1000, fakeFetch(200, 'image/jpeg', 5000))('https://a.example.com/x'));
});

test('CachedSource serves repeat searches from memory and lets them expire', async () => {
  const q = toRuleInputs({ age_range: '25_34', skin_type: 'oily', concerns: [], sensitivity: 'rarely', goal: 'maintain', routine: 'multiple', reactions: 'none', product_interests: ['not_sure'], scan_choice: 'no' }).questionnaire;
  const counter = { n: 0 };
  let t = 0;
  const cs = new CachedSource(customSource([{ price: 5 }], counter), q, new Map(), 1000, () => t);
  const need = routineToNeeds(runPreview(q).routine!)[0]!;
  await cs.find(need, 'US'); await cs.find(need, 'US');
  assert.equal(counter.n, 1);
  t = 2000; await cs.find(need, 'US');
  assert.equal(counter.n, 2);
});

test('profile codes map to our rules', () => {
  const p = { age_range: 'age_55_plus', skin_type: 'sensitive', concerns: ['fine_lines'], sensitivity_level: 'very_sensitive', primary_goal: 'reduce_breakouts',
    current_routine: 'none', reaction_history: 'knows_ingredient', reaction_details: 'Retinol burns', avoid_codes: ['retinol', 'essential_oils'], monthly_budget: '50_100', product_interests: [] };
  const m = mapProfile(p);
  assert.equal(m.questionnaire.age, 55);
  assert.equal(m.questionnaire.sensitive_skin, true);
  assert.equal(m.questionnaire.starter_routine, true);
  assert.ok(m.questionnaire.allergies.includes('retinol'));
  assert.equal(m.avoidEssentialOils, true);
  assert.equal(m.budgetCap, 100);
  const u = mapProfile({ ...p, age_range: 'under_18', monthly_budget: 'no_budget', avoid_codes: [] });
  assert.equal(u.questionnaire.age, 17);
  assert.equal(u.budgetCap, null);
  assert.equal(mapProfile({ ...p, monthly_budget: 'under_20' }).budgetCap, 20);
});

test('store descriptions are plain text: HTML removed, medical claims dropped', () => {
  assert.equal(claimFree('A light serum.\r\n<ul>\r\n  <li>Ultra-light liquid</li>\r\n</ul>'), 'A light serum. Ultra-light liquid');
  assert.equal(claimFree('<p>Helps <b>treat</b> eczema</p>'), null);
  assert.equal(claimFree(null), null);
});
