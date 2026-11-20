import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MockProvider } from '../src/providers/mock-provider.ts';
import { runPreview, runScan } from '../src/pipeline.ts';
import { toRuleInputs } from '../src/questionnaire.ts';
import type { QuestionnaireAnswers } from '../src/questionnaire.ts';

const answers: QuestionnaireAnswers = {
  age_range: '25_34', skin_type: 'oily', concerns: ['acne'], sensitivity: 'rarely', goal: 'breakouts',
  routine: 'cleanser_moisturizer', reactions: 'none', product_interests: ['not_sure'], scan_choice: 'yes',
};
const q = toRuleInputs(answers).questionnaire;
const img = { imageBytes: new Uint8Array(), mimeType: 'image/jpeg' as const };

test('scan findings are listed worst first with words, not accuracy numbers', async () => {
  const r = await runScan(new MockProvider(), img, q);
  const f = r.findings!;
  assert.match(f.headline, /blemishes \(moderate\)/);
  assert.equal(f.findings[0].level, 'Moderate');
  assert.ok(f.findings.every((x) => ['High', 'Medium', 'Low'].includes(x.confidence_word)));
  assert.ok(!JSON.stringify(f).includes('%'));
  assert.match(f.disclaimer, /not medical diagnoses/);
});

test('low-confidence observations are reported as not assessed', async () => {
  const r = await runScan(new MockProvider(), img, q);
  assert.ok(r.findings!.not_assessed.includes('Dark circles'));
  assert.ok(!r.findings!.findings.some((x) => x.feature === 'dark_circles'));
});

test('findings keep the dermatologist note', async () => {
  const marked = {
    schema_version: '0.1', summary: 's', limitations: [],
    dermatologist_note: { suggested: false, reason: 'none' },
    observations: [{ feature_code: 'redness', severity: 'marked', confidence: 0.9, note: 'Strong redness across both cheeks.' }],
  };
  const r = await runScan(new MockProvider(marked), img, q);
  assert.equal(r.findings!.dermatologist_note.suggested, true);
  assert.match(r.findings!.headline, /redness \(pronounced\)/);
});

test('preview findings are labelled as coming from the customer\'s answers', () => {
  const r = runPreview(q);
  assert.ok(r.findings!.findings.length > 0);
  assert.ok(r.findings!.findings.every((x) => x.basis === 'your answers'));
});

test('unsafe model note is replaced with a neutral line', async () => {
  const { buildFindingsReport } = await import('../src/findings.ts');
  const { SAMPLE_ASSESSMENT } = await import('../src/providers/mock-provider.ts');
  const a = structuredClone(SAMPLE_ASSESSMENT) as typeof SAMPLE_ASSESSMENT;
  a.observations[0]!.note = 'You have acne, take 500 mg of something.';
  const r = buildFindingsReport(a, { age: 30, skin_type: 'oily', sensitivity: 'normal', allergies: [], recent_reaction: false, starter_routine: false, self_reported_concerns: [], product_interests: [] } as never, { suggested: false, reason: '' });
  assert.ok(r.findings.every((f) => !/you have|500 mg/i.test(f.explanation)));
});
