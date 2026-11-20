import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mapReactionText, toRuleInputs } from '../src/questionnaire.ts';
import type { QuestionnaireAnswers } from '../src/questionnaire.ts';
import { effectiveObservations, buildRoutine, maxActives } from '../src/rules/rules.ts';
import { runPreview } from '../src/pipeline.ts';
import { SAMPLE_ASSESSMENT } from '../src/providers/mock-provider.ts';

const answers: QuestionnaireAnswers = {
  age_range: '25_34', skin_type: 'combination', concerns: ['acne', 'dark_spots'], sensitivity: 'rarely',
  goal: 'breakouts', routine: 'cleanser_moisturizer', reactions: 'none', product_interests: ['not_sure'],
  scan_choice: 'no', pregnant_or_breastfeeding: 'no',
};
const codes = (r: { item_code: string }[]) => r.map((s) => s.item_code);

test('under 18 maps to 17 and other ranges to their lower bound', () => {
  assert.equal(toRuleInputs({ ...answers, age_range: 'under_18' }).questionnaire.age, 17);
  assert.equal(toRuleInputs({ ...answers, age_range: '35_44' }).questionnaire.age, 35);
});

test('pregnancy is ignored when not asked, but honoured if "yes" is supplied', () => {
  assert.equal(toRuleInputs({ ...answers, pregnant_or_breastfeeding: undefined }).questionnaire.pregnant_or_breastfeeding, false);
  assert.equal(toRuleInputs({ ...answers, pregnant_or_breastfeeding: 'yes' }).questionnaire.pregnant_or_breastfeeding, true);
});

test('sensitivity very/sometimes sets sensitive skin; rarely does not', () => {
  assert.equal(toRuleInputs({ ...answers, sensitivity: 'very' }).questionnaire.sensitive_skin, true);
  assert.equal(toRuleInputs({ ...answers, sensitivity: 'sometimes' }).questionnaire.sensitive_skin, true);
  assert.equal(toRuleInputs({ ...answers, sensitivity: 'rarely' }).questionnaire.sensitive_skin, false);
});

test('known reaction text maps to ingredients and excludes that item', () => {
  assert.deepEqual(mapReactionText('Retinol made my skin peel').ingredients, ['retinol']);
  const q = toRuleInputs({ ...answers, reactions: 'known', reaction_details: 'niacinamide serum' }).questionnaire;
  assert.deepEqual(q.allergies, ['niacinamide']);
  const r = runPreview(q).routine!;
  assert.ok(![...codes(r.am), ...codes(r.pm)].includes('niacinamide_serum'));
});

test('unmapped or unknown-cause reactions are treated as sensitive skin', () => {
  const a = toRuleInputs({ ...answers, reactions: 'known', reaction_details: 'fragrance' });
  assert.equal(a.questionnaire.sensitive_skin, true);
  assert.ok(a.notes.length > 0);
  assert.equal(toRuleInputs({ ...answers, reactions: 'unknown_cause' }).questionnaire.sensitive_skin, true);
});

test('concerns and goal map to feature codes; "none" adds nothing', () => {
  const q = toRuleInputs(answers).questionnaire;
  assert.deepEqual(new Set(q.self_reported_concerns), new Set(['blemishes', 'pigmentation']));
  assert.equal(q.primary_goal_concern, 'blemishes');
  assert.deepEqual(toRuleInputs({ ...answers, concerns: ['none'], goal: 'maintain' }).questionnaire.self_reported_concerns, []);
});

test('questionnaire-only preview builds a routine and says no photo was analysed', () => {
  const res = runPreview(toRuleInputs(answers).questionnaire);
  assert.equal(res.provider, 'questionnaire');
  assert.match(res.assessment!.summary, /No photo/);
  assert.ok(res.routine!.am.length >= 3);
  assert.ok(codes(res.routine!.pm).includes('gentle_cleanser'));
});

test('a confident scan result wins over a self-reported concern', () => {
  const q = toRuleInputs({ ...answers, concerns: ['redness'] }).questionnaire;
  const scan = [{ feature_code: 'redness' as const, severity: 'none' as const, confidence: 0.9, note: 'clear' }];
  const eff = effectiveObservations(scan, q).find((o) => o.feature_code === 'redness')!;
  assert.equal(eff.source, 'scan');
  assert.equal(eff.severity, 'none');
});

test('self-reported concern fills in when the scan is unsure', () => {
  const q = toRuleInputs({ ...answers, concerns: ['redness'] }).questionnaire;
  const scan = [{ feature_code: 'redness' as const, severity: 'unknown' as const, confidence: 0.2, note: 'bad light' }];
  const eff = effectiveObservations(scan, q).find((o) => o.feature_code === 'redness')!;
  assert.equal(eff.source, 'self_reported');
});

test('"no routine" gives a starter routine with at most one active', () => {
  const q = toRuleInputs({ ...answers, routine: 'none' }).questionnaire;
  assert.equal(maxActives(q), 1);
  const actives = ['niacinamide_serum', 'azelaic_acid_serum', 'bha_serum', 'vitamin_c_serum', 'retinol_serum'];
  const r = runPreview(q).routine!;
  assert.ok(r.am.filter((s) => actives.includes(s.item_code)).length <= 1);
  assert.ok(r.pm.filter((s) => actives.includes(s.item_code)).length <= 1);
});

test('product interests: cleansers only means no treatment serums, but basics stay', () => {
  const q = toRuleInputs({ ...answers, product_interests: ['cleansers'] }).questionnaire;
  const r = buildRoutine(SAMPLE_ASSESSMENT, q);
  assert.ok(![...r.am, ...r.pm].some((s) => s.type === 'treatment_serum' || s.type === 'eye_care'));
  assert.ok(codes(r.am).includes('spf30_sunscreen'));
});

test('exfoliants interest allows the BHA item only when otherwise eligible', () => {
  const q = toRuleInputs({ ...answers, product_interests: ['exfoliants'], concerns: ['acne'] }).questionnaire;
  const r = runPreview(q).routine!;
  const serums = [...r.am, ...r.pm].filter((s) => s.type === 'treatment_serum').map((s) => s.item_code);
  assert.ok(serums.every((c) => c === 'bha_serum'));
});
