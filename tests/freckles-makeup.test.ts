import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calibrateModelOutput } from '../src/service/photo.ts';
import { PROMPT } from '../src/providers/gemini-provider.ts';

const obs = (feature_code: string, severity: string, note: string, confidence = 0.85) => ({ feature_code, severity, score: 0.5, confidence, note });

test('freckles: a pigmentation finding that says freckles is mild at most, and the doctor note for it is removed', () => {
  const raw = {
    observations: [obs('pigmentation', 'marked', 'Many freckles across the nose and cheeks.'), obs('redness', 'none', 'No redness.')],
    dermatologist_note: { suggested: true, reason: 'Many dark spots could need a medical look.' },
  };
  const out = calibrateModelOutput(raw) as any;
  assert.equal(out.observations[0].severity, 'mild');
  assert.equal(out.dermatologist_note.suggested, false);
  assert.equal(out.dermatologist_note.reason, '');
});

test('freckles: patches called freckles are capped too; a note that does not say freckles is left alone', () => {
  const a = calibrateModelOutput({ observations: [obs('pigment_patches', 'moderate', 'Freckles over both cheeks.')], dermatologist_note: { suggested: false, reason: '' } }) as any;
  assert.equal(a.observations[0].severity, 'mild');
  const raw = { observations: [obs('pigmentation', 'marked', 'Distinct dark spots on the cheeks.')], dermatologist_note: { suggested: true, reason: 'Dark spots.' } };
  assert.equal(calibrateModelOutput(raw), raw);
});

test('freckles: the doctor note stays when another medical feature is still marked or the reason is about something else', () => {
  const marked = { observations: [obs('pigmentation', 'marked', 'Freckles.'), obs('blemishes', 'marked', 'Many red inflamed bumps.')], dermatologist_note: { suggested: true, reason: 'Dark spots and inflamed breakouts.' } };
  assert.equal((calibrateModelOutput(marked) as any).dermatologist_note.suggested, true);
  const other = { observations: [obs('pigmentation', 'marked', 'Freckles.')], dermatologist_note: { suggested: true, reason: 'A mole with an irregular look.' } };
  assert.equal((calibrateModelOutput(other) as any).dermatologist_note.suggested, true);
});

test('prompt: makeup is flagged only when the skin is hidden; light makeup is fine; freckles are natural', () => {
  assert.match(PROMPT, /list it ONLY when the skin itself is hidden/);
  assert.match(PROMPT, /mascara, eyeliner, eyeshadow, lipstick/);
  assert.match(PROMPT, /When you are unsure, do not list it/);
  assert.match(PROMPT, /Freckles are many small, flat/);
  assert.match(PROMPT, /never "moderate" or "marked"/);
});
