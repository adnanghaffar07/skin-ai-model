import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SAMPLE_ASSESSMENT } from '../src/providers/mock-provider.ts';
import { buildRoutine, dermatologistNote, filterEligible } from '../src/rules/rules.ts';
import type { Assessment, Questionnaire } from '../src/types.ts';

const base: Questionnaire = { age: 28, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [] };
const codes = (r: { item_code: string }[]) => r.map((s) => s.item_code);

test('baseline routine has cleanser first and SPF only in AM', () => {
  const r = buildRoutine(SAMPLE_ASSESSMENT, base);
  assert.ok(codes(r.am).includes('spf30_sunscreen'));
  assert.ok(!codes(r.pm).includes('spf30_sunscreen'));
  assert.equal(r.am[0].type, 'cleanser');
});

test('retinol and BHA never appear for pregnancy', () => {
  const r = buildRoutine(SAMPLE_ASSESSMENT, { ...base, pregnant_or_breastfeeding: true });
  for (const c of ['retinol_serum', 'bha_serum']) {
    assert.ok(!codes(r.am).includes(c) && !codes(r.pm).includes(c));
  }
});

test('under 18 excludes retinol and BHA', () => {
  const { eligible } = filterEligible({ ...base, age: 16 });
  assert.ok(!eligible.some((i) => ['retinol_serum', 'bha_serum'].includes(i.code)));
});

test('allergy removes the matching ingredient', () => {
  const { eligible } = filterEligible({ ...base, allergies: ['Niacinamide'] });
  assert.ok(!eligible.some((i) => i.code === 'niacinamide_serum'));
});

test('sensitive skin allows at most one active', () => {
  const r = buildRoutine(SAMPLE_ASSESSMENT, { ...base, sensitive_skin: true });
  const actives = ['niacinamide_serum', 'azelaic_acid_serum', 'bha_serum', 'vitamin_c_serum', 'retinol_serum'];
  assert.ok(r.pm.filter((s) => actives.includes(s.item_code)).length <= 1);
  assert.ok(r.am.filter((s) => actives.includes(s.item_code)).length <= 1);
});

test('retinol and BHA are not combined in one routine', () => {
  const a: Assessment = { ...SAMPLE_ASSESSMENT, observations: [
    { feature_code: 'texture', severity: 'marked', confidence: 0.9, note: 'x' },
    { feature_code: 'blemishes', severity: 'moderate', confidence: 0.9, note: 'x' },
    { feature_code: 'oiliness', severity: 'moderate', confidence: 0.9, note: 'x' },
  ] };
  const pm = codes(buildRoutine(a, base).pm);
  assert.ok(!(pm.includes('retinol_serum') && pm.includes('bha_serum')));
});

test('retinol is never used in the morning', () => {
  const r = buildRoutine(SAMPLE_ASSESSMENT, base);
  assert.ok(!codes(r.am).includes('retinol_serum'));
});

test('low-confidence observations do not drive products', () => {
  const a: Assessment = { ...SAMPLE_ASSESSMENT, observations: [
    { feature_code: 'dark_circles', severity: 'marked', confidence: 0.2, note: 'x' },
  ] };
  assert.ok(!codes(buildRoutine(a, base).am).includes('caffeine_eye_care'));
});

test('marked finding forces dermatologist note even if model said no', () => {
  const a: Assessment = { ...SAMPLE_ASSESSMENT, observations: [
    { feature_code: 'redness', severity: 'marked', confidence: 0.9, note: 'x' },
  ], dermatologist_note: { suggested: false, reason: 'none' } };
  assert.equal(dermatologistNote(a, base).suggested, true);
});

test('model-raised dermatologist note is never lowered', () => {
  const a: Assessment = { ...SAMPLE_ASSESSMENT, dermatologist_note: { suggested: true, reason: 'model concern' } };
  assert.equal(dermatologistNote(a, base).suggested, true);
});
