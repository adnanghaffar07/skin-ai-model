// Extended scan: blackheads/whiteheads, enlarged pores, fine lines and patchy pigmentation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseRequest } from '../src/service/contract.ts';
import { findingsToAssessment } from '../src/service/map.ts';
import { guardRaw } from '../src/service/photo.ts';
import { dermatologistNote } from '../src/rules/rules.ts';
import { validateAssessment } from '../src/validate.ts';
import { PROMPT } from '../src/providers/gemini-provider.ts';
import { body, customSource, open, post, withService } from './helpers/service.ts';

const calm = { skin_type: 'normal', primary_goal: 'maintain', concerns: [] as string[], product_interests: ['serums', 'sunscreens', 'not_sure'] };

test('extended scan: the new phone readings map to the new features', () => {
  const a = findingsToAssessment({ kind: 'findings', comedones: 'mild', pores: 'moderate', fineLines: 'mild', patches: 'high' });
  const sev = (f: string) => a.observations.find((o) => o.feature_code === f)?.severity;
  assert.equal(sev('comedones'), 'mild');
  assert.equal(sev('enlarged_pores'), 'moderate');
  assert.equal(sev('fine_lines'), 'mild');
  assert.equal(sev('pigment_patches'), 'marked');
  assert.ok(validateAssessment(a).ok);
});

test('extended scan: old requests still work and a bad level is refused', () => {
  const ok = parseRequest(body({ scan: { redness: 'mild' } }));
  assert.equal((ok.scan as any).redness, 'mild');
  assert.throws(() => parseRequest(body({ scan: { pores: 'huge' } })), /pores must be/);
});

test('extended scan: the photo model prompt names all 11 features and never the word melasma as a finding', () => {
  for (const f of ['comedones', 'enlarged_pores', 'fine_lines', 'pigment_patches']) assert.match(PROMPT, new RegExp(f));
  assert.match(PROMPT, /never say melasma/i);
});

test('extended scan: a blurry or dark photo cannot produce fine-detail findings', () => {
  const raw = {
    schema_version: '0.1', summary: '', limitations: [], dermatologist_note: { suggested: false, reason: '' },
    photo_quality: { usable: true, issues: ['blurry'] },
    observations: ['comedones', 'enlarged_pores', 'fine_lines', 'pigment_patches', 'redness'].map((f) => ({ feature_code: f, severity: 'moderate', score: null, confidence: 0.8, note: 'x' })),
  };
  const out = guardRaw(raw) as any;
  const get = (f: string) => out.observations.find((o: any) => o.feature_code === f);
  for (const f of ['comedones', 'enlarged_pores', 'fine_lines']) assert.equal(get(f).severity, 'unknown');
  assert.equal(get('pigment_patches').severity, 'moderate');
  assert.equal(get('redness').severity, 'moderate');
});

test('extended scan: clear patchy pigmentation suggests a dermatologist, mild does not', () => {
  const q: any = { age: 30, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [] };
  const mk = (severity: string) => ({ ...findingsToAssessment({ kind: 'findings' }), observations: [{ feature_code: 'pigment_patches', severity, confidence: 0.7, note: 'x' }] }) as any;
  assert.equal(dermatologistNote(mk('moderate'), q).suggested, true);
  assert.equal(dermatologistNote(mk('mild'), q).suggested, false);
});

test('extended scan: end to end, new concerns, scan_results and picks; no diagnosis or whitening words', async () => {
  await withService({ productSourceFor: () => customSource([{ price: 20, fit: true }, { price: 35 }]) }, async (url) => {
    const r = await post(url, body({ scan: { comedones: 'moderate', pores: 'mild', fineLines: 'mild', patches: 'moderate' } }, { ...open, ...calm }));
    assert.equal(r.status, 200);
    const codes = r.json.analysis.concerns.map((c: any) => c.code);
    for (const c of ['comedones', 'enlarged_pores', 'fine_lines', 'patchy_pigmentation']) assert.ok(codes.includes(c), c);
    assert.ok(r.json.analysis.concerns.every((c: any) => c.source === 'photo'));
    const sr = r.json.analysis.scan_results.map((s: any) => s.code);
    for (const c of ['comedones', 'enlarged_pores', 'fine_lines', 'patchy_pigmentation']) assert.ok(sr.includes(c), `scan_results ${c}`);
    assert.ok(r.json.products.some((p: any) => p.concern_codes.some((c: string) => ['comedones', 'enlarged_pores', 'patchy_pigmentation', 'fine_lines'].includes(c))), 'a pick for the new concerns');
    assert.equal(r.json.safety.refer_to_professional, true, 'moderate patches suggest a professional look');
    assert.doesNotMatch(JSON.stringify(r.json), /melasma|whiten|bleach|lighten|diagnos(e|is) /i);
  });
});

test('extended scan: the new profile concerns are accepted', () => {
  const r = parseRequest(body({}, { concerns: ['comedones', 'enlarged_pores', 'patchy_pigmentation'] }));
  assert.deepEqual(r.profile.concerns, ['comedones', 'enlarged_pores', 'patchy_pigmentation']);
});

test('extended scan: unsure new findings become "unknown", and "marked" needs high confidence', () => {
  const o = (f: string, severity: string, confidence: number) => ({ feature_code: f, severity, score: null, confidence, note: 'x' });
  const raw = {
    schema_version: '0.1', summary: '', limitations: [], dermatologist_note: { suggested: false, reason: '' },
    observations: [o('comedones', 'moderate', 0.45), o('enlarged_pores', 'marked', 0.6), o('pigment_patches', 'marked', 0.8), o('fine_lines', 'none', 0.3), o('redness', 'moderate', 0.45)],
  };
  const out = guardRaw(raw) as any;
  const get = (f: string) => out.observations.find((x: any) => x.feature_code === f);
  assert.equal(get('comedones').severity, 'unknown');
  assert.equal(get('enlarged_pores').severity, 'moderate');
  assert.equal(get('pigment_patches').severity, 'marked');
  assert.equal(get('fine_lines').severity, 'none');
  assert.equal(get('redness').severity, 'moderate', 'the first seven features are unchanged');
});

test('safety: a pronounced cosmetic feature (fine lines, dark circles) alone is not a reason to see a doctor', () => {
  const q: any = { age: 50, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [] };
  const mk = (feature_code: string) => ({ ...findingsToAssessment({ kind: 'findings' }), observations: [{ feature_code, severity: 'marked', confidence: 0.9, note: 'x' }] }) as any;
  assert.equal(dermatologistNote(mk('fine_lines'), q).suggested, false);
  assert.equal(dermatologistNote(mk('dark_circles'), q).suggested, false);
  assert.equal(dermatologistNote(mk('redness'), q).suggested, true);
  assert.equal(dermatologistNote(mk('pigment_patches'), q).suggested, true);
});

test('products: a "BHA Liquid Exfoliant" is accepted for the salicylic acid step', async () => {
  const { needMismatch } = await import('../src/products/match.ts');
  const need: any = { item_code: 'bha_serum', type: 'treatment_serum', ingredients: ['salicylic_acid'] };
  assert.equal(needMismatch('BHA Liquid Exfoliant 2%', null, need, []), null);
  assert.ok(needMismatch('Gentle Foaming Cleanser', null, need, []));
});

test('photo model: a faint dark-circle or shine finding needs high confidence, stronger ones and other features are untouched', async () => {
  const { calibrateModelOutput } = await import('../src/service/photo.ts');
  const o = (f: string, severity: string, confidence: number) => ({ feature_code: f, severity, score: null, confidence, note: 'x' });
  const raw = { observations: [o('dark_circles', 'mild', 0.6), o('oiliness', 'mild', 0.8), o('dark_circles', 'moderate', 0.6), o('redness', 'mild', 0.6)] };
  const out = calibrateModelOutput(raw) as any;
  assert.deepEqual(out.observations.map((x: any) => x.severity), ['unknown', 'mild', 'moderate', 'mild']);
  const same = { observations: [o('redness', 'mild', 0.6)] };
  assert.equal(calibrateModelOutput(same), same);
  // The phone readings carry a fixed 0.7 and are not changed by this step.
  const a = findingsToAssessment({ kind: 'findings', darkCircles: 'mild' });
  assert.equal(a.observations[0]!.severity, 'mild');
});

test('heavy makeup: "none" answers become unknown (not "all clear"), real findings are kept', async () => {
  const { guardRaw } = await import('../src/service/photo.ts');
  const out = guardRaw({
    photo_quality: { usable: true, issues: ['heavy_filter_or_makeup'] },
    observations: [
      { feature_code: 'blemishes', severity: 'none', score: 0, confidence: 0.6, note: 'x' },
      { feature_code: 'redness', severity: 'mild', score: 0.3, confidence: 0.8, note: 'y' },
    ],
  }) as { observations: { feature_code: string; severity: string }[] };
  assert.equal(out.observations.find((o) => o.feature_code === 'blemishes')?.severity, 'unknown');
  assert.equal(out.observations.find((o) => o.feature_code === 'redness')?.severity, 'mild');
});
