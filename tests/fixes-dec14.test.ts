// Fixes of 14 Dec: frame doctor flag needs agreement, freckle guard (negation, other marks), owned eye cream, cancelling timed-out model calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combineAssessments } from '../src/service/frames.ts';
import { findingsToAssessment } from '../src/service/map.ts';
import { calibrateModelOutput, isFreckleOnly } from '../src/service/photo.ts';
import { ownedConflict } from '../src/service/owned.ts';
import { FallbackProvider } from '../src/providers/fallback-provider.ts';
import { runScan } from '../src/pipeline.ts';
import type { AiProvider } from '../src/providers/ai-provider.ts';
import type { Assessment, Questionnaire } from '../src/types.ts';
import type { ProductNeed } from '../src/products/types.ts';
import { body, customSource, open, post, withService } from './helpers/service.ts';

const IMG = { imageBytes: new Uint8Array([1]), mimeType: 'image/jpeg' as const };
const frame = (flag: boolean): Assessment => ({ ...findingsToAssessment({ kind: 'findings', redness: 'mild' } as never), dermatologist_note: flag ? { suggested: true, reason: 'A mole with an irregular look.' } : { suggested: false, reason: '' } });
const derm = (flags: boolean[]) => combineAssessments(flags.map(frame)).assessment.dermatologist_note.suggested;

// ---- 5. frames ----
test('frames: with 3 or more frames one flagged frame is not enough, two are', () => {
  assert.equal(derm([true, false, false]), false);
  assert.equal(derm([true, false, false, false, false]), false);
  assert.equal(derm([true, true, false]), true);
  assert.equal(derm([true, true, false, false, false]), true);
});
test('frames: with 1 or 2 frames any single flag still counts (unchanged safety behaviour)', () => {
  assert.equal(derm([true]), true);
  assert.equal(derm([true, false]), true);
  assert.equal(derm([false, false]), false);
  assert.equal(derm([false, false, false]), false);
});

// ---- 6. freckles ----
test('freckle guard: only a note that is about freckles and nothing else counts', () => {
  assert.equal(isFreckleOnly('Many freckles across the nose and cheeks.'), true);
  assert.equal(isFreckleOnly('Freckles, not dark spots.'), true);
  assert.equal(isFreckleOnly('Dark spots, not freckles.'), false);
  assert.equal(isFreckleOnly('Distinct dark spots with no freckles.'), false);
  assert.equal(isFreckleOnly('Freckles plus a few distinct dark spots.'), false);
  assert.equal(isFreckleOnly('Freckles and a mole near the cheek.'), false);
  assert.equal(isFreckleOnly('Freckles and marks left from breakouts.'), false);
  assert.equal(isFreckleOnly('Small dark spots on both cheeks.'), false);
  assert.equal(isFreckleOnly(undefined), false);
});
const ob = (note: string, severity = 'marked') => ({ feature_code: 'pigmentation', severity, score: 0.8, confidence: 0.85, note });
test('freckle guard: a negated or mixed note is NOT capped and keeps the doctor flag', () => {
  for (const note of ['Dark spots, not freckles.', 'Freckles plus a few distinct dark spots.']) {
    const raw = { observations: [ob(note)], dermatologist_note: { suggested: true, reason: 'Many dark spots.' } };
    assert.equal(calibrateModelOutput(raw), raw);
  }
});
test('freckle guard: a freckle-only note is capped, but a doctor reason about a mole or irregular spot stays', () => {
  const capped = calibrateModelOutput({ observations: [ob('Many freckles on the nose and cheeks.')], dermatologist_note: { suggested: true, reason: 'Many dark spots.' } }) as any;
  assert.equal(capped.observations[0].severity, 'mild');
  assert.equal(capped.dermatologist_note.suggested, false);
  for (const reason of ['An irregular dark spot on the cheek.', 'A mole that looks uneven.', 'A sore that is crusting.']) {
    const kept = calibrateModelOutput({ observations: [ob('Many freckles on the nose.')], dermatologist_note: { suggested: true, reason } }) as any;
    assert.equal(kept.observations[0].severity, 'mild');
    assert.equal(kept.dermatologist_note.suggested, true, reason);
  }
});

// ---- 7. owned eye cream ----
const need = (item_code: string, type: any, label: string): ProductNeed => ({ item_code, type, label, ingredients: [], reason: '', search_text: label });
const moist = need('barrier_moisturizer', 'moisturizer', 'Barrier moisturizer');
const own = (name: string, category: string | null) => [{ name, brand: null, category, catalogue_product_id: null }];
test('owned: an eye cream is not a face moisturizer; a real moisturizer still is', () => {
  assert.equal(ownedConflict(own('Caffeine Eye Cream', 'eye_cream'), moist, 'moisturizers'), null);
  assert.equal(ownedConflict(own('Caffeine Eye Cream', 'Eye Cream'), moist, 'moisturizers'), null);
  assert.equal(ownedConflict(own('Hydrating Eye Cream', null), moist, 'moisturizers'), null);
  assert.equal(ownedConflict(own('Under Eye Gel', 'eye_care'), moist, 'moisturizers'), null);
  assert.match(ownedConflict(own('Daily Face Cream', 'moisturizer'), moist, 'moisturizers')!, /already own a moisturizer/);
  assert.match(ownedConflict(own('Rich Cream', 'cream'), moist, 'moisturizers')!, /already own a moisturizer/);
  assert.match(ownedConflict(own('Gentle Face Wash', null), need('gentle_cleanser', 'cleanser', 'Gentle cleanser'), 'cleansers')!, /already own a cleanser/);
});

// ---- 11. cancel model calls that timed out ----
const never = (seen: { signal?: AbortSignal; calls: number }): AiProvider => ({
  name: 'slow', analyze: (_i, signal) => { seen.calls++; seen.signal = signal; return new Promise(() => {}); },
});
test('FallbackProvider: a model that is too slow is cancelled, then the next one answers', async () => {
  const slow = { calls: 0 } as { signal?: AbortSignal; calls: number };
  const good: AiProvider = { name: 'good', analyze: async () => ({ ok: 1 }) };
  assert.deepEqual(await new FallbackProvider([never(slow), good], 50).analyze(IMG), { ok: 1 });
  assert.equal(slow.signal?.aborted, true);
});
test('FallbackProvider: no new call starts once the request gave up; a cancel reaches the running one', async () => {
  const seen = { calls: 0 } as { signal?: AbortSignal; calls: number };
  const ac = new AbortController(); ac.abort();
  await assert.rejects(new FallbackProvider([never(seen)], 50).analyze(IMG, ac.signal));
  assert.equal(seen.calls, 0);
  const ac2 = new AbortController();
  const run = new FallbackProvider([never(seen)], 5000).analyze(IMG, ac2.signal);
  await new Promise((r) => setTimeout(r, 20));
  ac2.abort();
  assert.equal(seen.signal?.aborted, true);
  run.catch(() => {}); // the hanging fake never settles; nothing to wait for
});
const q: Questionnaire = { age: 30, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [] };
test('runScan: passes the signal to the model and makes no second call after a cancel', async () => {
  let calls = 0; let got: AbortSignal | undefined;
  const ac = new AbortController();
  const p: AiProvider = { name: 'p', analyze: async (_i, s) => { calls++; got = s; ac.abort(); throw new Error('cancelled by caller'); } };
  const r = await runScan(p, IMG, q, ac.signal);
  assert.equal(r.status, 'fallback');
  assert.equal(calls, 1);
  assert.equal(got, ac.signal);
  // without a signal the old behaviour stays: a failed first attempt is tried once more
  let calls2 = 0;
  await runScan({ name: 'p2', analyze: async () => { calls2++; throw new Error('x'); } }, IMG, q);
  assert.equal(calls2, 2);
});
test('service: when the photo scan runs out of time the model call is cancelled and the answer still comes from the questionnaire', async () => {
  const seen = { calls: 0 } as { signal?: AbortSignal; calls: number };
  await withService({
    provider: never(seen), budgetMs: 2500, productSourceFor: () => customSource([{ price: 10, fit: true }]),
    fetchImage: async () => IMG,
  }, async (url) => {
    const r = await post(url, body({ scan: { image_url: 'https://storage.example.com/p.jpg' } }, open));
    assert.equal(r.status, 200);
    assert.equal(r.json.analysis.basis, 'questionnaire_only');
    assert.equal(seen.signal?.aborted, true);
    assert.equal(seen.calls, 1, 'one call only: no second attempt after the timeout');
  });
});
test('service: when the wellness writer runs out of time its call is cancelled and safe lines are used', async () => {
  let sig: AbortSignal | undefined;
  await withService({
    budgetMs: 2500, productSourceFor: () => customSource([{ price: 10, fit: true }]),
    writeWellness: (_f, signal) => { sig = signal; return new Promise(() => {}); },
  }, async (url) => {
    const r = await post(url, body({}, open));
    assert.equal(r.status, 200);
    assert.ok(r.json.analysis.wellness?.reminder);
    assert.equal(sig?.aborted, true);
  });
});
