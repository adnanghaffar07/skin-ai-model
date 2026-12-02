// SQA finding: sunglasses were read as high dark circles and the customer was not told to remove them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guardRaw, photoMessages } from '../src/service/photo.ts';
import { validateAssessment } from '../src/validate.ts';
import { body, customSource, open, post, withService } from './helpers/service.ts';
import type { AiProvider } from '../src/providers/ai-provider.ts';
const fetchFixtureImage = async () => ({ imageBytes: new Uint8Array([1, 2, 3]), mimeType: 'image/jpeg' as const });

const src = () => customSource([{ price: 12, fit: true }, { price: 25 }]);
const prof = { ...open, product_interests: ['cleansers', 'serums', 'moisturizers', 'sunscreens'], concerns: [], skin_type: 'normal', primary_goal: 'maintain' };

test('phone readings with eyes_covered: dark circles are ignored, no eye cream, customer told to remove sunglasses', async () => {
  await withService({ productSourceFor: src }, async (url) => {
    const r = await post(url, body({ scan: { darkCircles: 'high', shine: 'mild', photo_issues: ['eyes_covered'] } }, prof));
    assert.equal(r.status, 200);
    assert.ok(!r.json.analysis.concerns.some((c: any) => c.code === 'dark_circles'), 'sunglasses are not dark circles');
    assert.ok(r.json.analysis.concerns.some((c: any) => c.code === 'oiliness_shine'), 'other readings still count');
    assert.ok(!r.json.products.some((p: any) => p.category === 'eye_care'));
    assert.deepEqual(r.json.analysis.photo_issues, ['eyes_covered']);
    assert.match(r.json.limitations.join(' '), /sunglasses.*take them off and scan again/i);
    assert.match(r.json.analysis.limitations.join(' '), /sunglasses/i);
  });
});

test('without photo_issues the reading is used as before (the phone must send the hint)', async () => {
  await withService({ productSourceFor: src }, async (url) => {
    const r = await post(url, body({ scan: { darkCircles: 'high' } }, prof));
    assert.ok(r.json.analysis.concerns.some((c: any) => c.code === 'dark_circles'));
    assert.deepEqual(r.json.analysis.photo_issues, []);
  });
});

test('unknown photo_issues values are ignored, not errors', async () => {
  await withService({ productSourceFor: src }, async (url) => {
    const r = await post(url, body({ scan: { darkCircles: 'mild', photo_issues: ['banana'] } }, prof));
    assert.equal(r.status, 200); assert.deepEqual(r.json.analysis.photo_issues, []);
  });
});

test('photo model: a photo with sunglasses cannot produce dark circles even if the model says so', async () => {
  const model: AiProvider = { name: 'fake', analyze: async () => ({
    schema_version: '0.1', summary: 'x', limitations: [], dermatologist_note: { suggested: false, reason: '' },
    photo_quality: { usable: true, issues: ['eyes_covered'] },
    observations: [
      { feature_code: 'dark_circles', severity: 'marked', confidence: 0.9, note: 'Dark area under the eyes.' },
      { feature_code: 'oiliness', severity: 'mild', confidence: 0.8, note: 'Some shine.' },
    ] }) };
  await withService({ productSourceFor: src, provider: model, fetchImage: fetchFixtureImage }, async (url) => {
    const r = await post(url, body({ scan: { image_url: 'https://photos.example/selfie.jpg' } }, prof));
    assert.equal(r.status, 200);
    assert.ok(!r.json.analysis.concerns.some((c: any) => c.code === 'dark_circles'));
    assert.ok(!r.json.products.some((p: any) => p.category === 'eye_care'));
    assert.deepEqual(r.json.analysis.photo_issues, ['eyes_covered']);
    assert.match(r.json.limitations.join(' '), /take them off/i);
  });
});

test('guardRaw: no face makes every finding unknown; a clean photo is untouched; output validates', () => {
  const raw = { schema_version: '0.1', summary: 's', limitations: [], dermatologist_note: { suggested: false, reason: '' }, photo_quality: { usable: false, issues: ['no_face'] },
    observations: [{ feature_code: 'redness', severity: 'marked', confidence: 0.9, note: 'n' }] };
  const g = guardRaw(raw) as any;
  assert.ok(g.observations.every((o: any) => o.severity === 'unknown'));
  assert.equal(validateAssessment(g).ok, true);
  const clean = { ...raw, photo_quality: { usable: true, issues: [] } };
  assert.equal(guardRaw(clean), clean);
  assert.deepEqual(photoMessages(['low_light', 'blurry']).length, 1);
});
