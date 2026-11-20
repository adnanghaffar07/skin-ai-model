import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MockProvider } from '../src/providers/mock-provider.ts';
import { runScan } from '../src/pipeline.ts';
import { validateAssessment } from '../src/validate.ts';
import type { AiProvider } from '../src/providers/ai-provider.ts';

const q = { age: 28, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [] };
const img = { imageBytes: new Uint8Array(), mimeType: 'image/jpeg' as const };

test('valid mock output produces an ok result with disclaimer and routine', async () => {
  const r = await runScan(new MockProvider(), img, q);
  assert.equal(r.status, 'ok');
  assert.ok(r.routine && r.routine.am.length > 0);
  assert.match(r.disclaimer, /not medical diagnoses/);
});

test('invalid output falls back safely with no recommendations', async () => {
  const r = await runScan(new MockProvider({ nope: true }), img, q);
  assert.equal(r.status, 'fallback');
  assert.equal(r.routine, null);
  assert.equal(r.errors.length, 2);
});

test('one retry recovers from a transient failure', async () => {
  let calls = 0;
  const flaky: AiProvider = {
    name: 'flaky',
    async analyze() { calls++; if (calls === 1) throw new Error('boom'); return new MockProvider().analyze(); },
  };
  const r = await runScan(flaky, img, q);
  assert.equal(r.status, 'ok');
  assert.equal(calls, 2);
});

test('validator rejects unknown feature, extra keys and out-of-range values', () => {
  const bad = {
    schema_version: '0.1', summary: 's', limitations: [], dermatologist_note: { suggested: false, reason: 'r' },
    extra: 1,
    observations: [{ feature_code: 'cancer', severity: 'mild', confidence: 2, note: 'n' }],
  };
  const v = validateAssessment(bad);
  assert.equal(v.ok, false);
  if (!v.ok) assert.ok(v.errors.length >= 3);
});
