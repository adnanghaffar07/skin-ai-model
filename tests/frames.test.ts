// One continuous scan: several frames combined into one result, and the scan leading over the questionnaire.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combineAssessments } from '../src/service/frames.ts';
import { parseRequest } from '../src/service/contract.ts';
import { effectiveObservations, buildRoutine } from '../src/rules/rules.ts';
import { findingsToAssessment } from '../src/service/map.ts';
import type { Assessment, Questionnaire } from '../src/types.ts';
import { body, customSource, open, post, withService } from './helpers/service.ts';

const frame = (f: Record<string, unknown>) => findingsToAssessment({ kind: 'findings', ...f } as never);
const sev = (a: Assessment, code: string) => a.observations.find((o) => o.feature_code === code);
const q: Questionnaire = { age: 30, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [] };

test('frames: one bad frame cannot change the result (middle value wins)', () => {
  const c = combineAssessments([frame({ redness: 'mild' }), frame({ redness: 'mild' }), frame({ redness: 'high' })]);
  assert.equal(sev(c.assessment, 'redness')!.severity, 'mild');
  assert.equal(c.used, 3);
});

test('frames: disagreement lowers confidence; agreement keeps it', () => {
  const agree = combineAssessments([frame({ redness: 'mild' }), frame({ redness: 'mild' }), frame({ redness: 'mild' })]);
  const split = combineAssessments([frame({ redness: 'none' }), frame({ redness: 'mild' }), frame({ redness: 'high' })]);
  assert.equal(sev(agree.assessment, 'redness')!.confidence, 0.7);
  assert.ok(sev(split.assessment, 'redness')!.confidence < 0.7);
});

test('frames: a frame with no face is left out; covered eyes do not vote on dark circles', () => {
  const c = combineAssessments([frame({ redness: 'moderate', photo_issues: ['no_face'] }), frame({ redness: 'mild' }), frame({ redness: 'mild', darkCircles: 'high', photo_issues: ['eyes_covered'] }), frame({ darkCircles: 'mild' })]);
  assert.equal(c.used, 3);
  assert.equal(sev(c.assessment, 'redness')!.severity, 'mild');
  assert.equal(sev(c.assessment, 'dark_circles')!.severity, 'mild');
});

test('frames: one frame behaves like a single reading', () => {
  const one = combineAssessments([frame({ blemishes: 'moderate' })]);
  assert.equal(sev(one.assessment, 'blemishes')!.severity, 'moderate');
  assert.equal(sev(one.assessment, 'blemishes')!.confidence, 0.7);
});

test('frames: request check accepts 1 to 8 frames and rejects bad ones', () => {
  const base = { schema_version: '1.1', request_id: '11111111-2222-4333-8444-555555555555', market: 'US', currency: 'USD', profile: { age_range: 'age_25_34' }, limits: { max_products: 6, categories: ['cleansers'] } };
  const ok = parseRequest({ ...base, scan: { frames: [{ angle: 'front', redness: 'mild' }, { angle: 'left', shine: 'none' }] } });
  assert.equal(ok.scan?.kind, 'frames');
  assert.throws(() => parseRequest({ ...base, scan: { frames: [] } }));
  assert.throws(() => parseRequest({ ...base, scan: { frames: Array.from({ length: 9 }, () => ({ redness: 'mild' })) } }));
  assert.throws(() => parseRequest({ ...base, scan: { frames: [{ redness: 'severe' }] } }));
  assert.equal(parseRequest({ ...base, scan: { redness: 'mild' } }).scan?.kind, 'findings');
});

test('scan leads: same answers, different scan, different concern order; answers fill the gaps', () => {
  const asked = { ...q, self_reported_concerns: ['blemishes' as const], primary_goal_concern: 'blemishes' as const };
  const scan = findingsToAssessment({ kind: 'findings', redness: 'mild' }).observations;
  const eff = effectiveObservations(scan, asked);
  const red = eff.find((o) => o.feature_code === 'redness')!, bl = eff.find((o) => o.feature_code === 'blemishes')!;
  assert.equal(red.source, 'scan');
  assert.equal(bl.source, 'self_reported');
  assert.ok(bl.severity === 'mild' && bl.confidence <= 0.45, 'answers rank below the scan once a scan exists');
  const noScan = effectiveObservations([], asked).find((o) => o.feature_code === 'blemishes')!;
  assert.equal(noScan.severity, 'moderate');
});

test('scan leads: a confident "not seen" in the scan cancels the answer for that feature', () => {
  const asked = { ...q, self_reported_concerns: ['blemishes' as const] };
  const none = findingsToAssessment({ kind: 'findings', blemishes: 'none', redness: 'moderate' });
  const r = buildRoutine(none, asked);
  assert.ok(!r.am.concat(r.pm).some((s) => s.reason.includes('blemishes')), 'no acne step when the scan sees none');
});

test('frames: end to end, the response says how many frames were combined', async () => {
  await withService({ productSourceFor: () => customSource([{ price: 12, fit: true }, { price: 25 }]) }, async (url) => {
    const r = await post(url, body({ scan: { frames: [{ angle: 'front', redness: 'mild' }, { angle: 'left', redness: 'mild' }, { angle: 'right', redness: 'high' }] } }, open));
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.analysis.scan, { frames_used: 3, frames_total: 3 });
    assert.equal(r.json.analysis.basis, 'questionnaire_and_photo');
    const red = r.json.analysis.concerns.find((x: any) => x.code === 'redness_sensitivity');
    assert.ok(red && red.source === 'photo' && red.level === 'mild');
  });
});
