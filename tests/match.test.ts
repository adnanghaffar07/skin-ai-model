import { test } from 'node:test';
import assert from 'node:assert/strict';
import { needMismatch } from '../src/products/match.ts';
import type { ProductNeed } from '../src/products/types.ts';

const need = (item_code: string, type: ProductNeed['type'], ingredients: string[]): ProductNeed =>
  ({ item_code, type, label: item_code, ingredients, reason: '', search_text: '' });
const light = need('light_moisturizer', 'moisturizer', ['glycerin', 'hyaluronic_acid']);
const spf = need('spf30_sunscreen', 'sunscreen', ['uv_filters']);
const niac = need('niacinamide_serum', 'treatment_serum', ['niacinamide']);
const eye = need('caffeine_eye_care', 'eye_care', ['caffeine']);
const clean = need('gentle_cleanser', 'cleanser', ['surfactants_mild']);

test('a vitamin C moisturizer is not a lightweight moisturizer step', () => {
  assert.match(needMismatch('C5 Super Boost Moisturizer', 'A vitamin C moisturizer', light, [])!, /ascorbic acid/);
});
test('a light gel-cream fits the lightweight moisturizer step; a night cream does not', () => {
  assert.equal(needMismatch('Dew Point Moisturizing Gel-Cream', null, light, []), null);
  assert.match(needMismatch('Barrier Balm Moisturizer', null, light, [])!, /too rich/);
  assert.match(needMismatch('Overnight Night Cream', null, light, [])!, /too rich/);
});
test('sunscreen needs an SPF of 30 or more', () => {
  assert.equal(needMismatch('UV Clear Broad Spectrum SPF 46', null, spf, []), null);
  assert.match(needMismatch('Daily Sunscreen SPF 15', null, spf, [])!, /below SPF 30/);
  assert.match(needMismatch('Daily Sunscreen', null, spf, [])!, /no SPF/);
});
test('a moisturizer with SPF is not a plain moisturizer', () => {
  assert.match(needMismatch('Daily Moisturizer SPF 30', null, light, [])!, /sunscreen/);
});
test('serum must carry the active it was chosen for', () => {
  assert.equal(needMismatch('Niacinamide 10% + Zinc 1%', 'A universal serum for blemish-prone skin', niac, []), null);
  assert.match(needMismatch('Hyaluronic Acid Serum', null, niac, [])!, /niacinamide/);
  assert.equal(needMismatch('Hydrating Serum', null, niac, ['niacinamide']), null);
});
test('eye care needs the word eye and caffeine', () => {
  assert.equal(needMismatch('Caffeine Eye Cream', null, eye, []), null);
  assert.match(needMismatch('Retinol Eye Cream', null, eye, [])!, /caffeine|retinol/);
});
test('cleanser must look like a cleanser, and not carry strong actives', () => {
  assert.equal(needMismatch('Low pH Good Morning Gel Cleanser', null, clean, []), null);
  assert.match(needMismatch('Daily Moisturizer', 'This cleanses gently', clean, [])!, /cleanser/);
  assert.match(needMismatch('Salicylic Acid Cleanser', null, clean, [])!, /salicylic/);
});

test('body products and cleansing balms are not shown for a face routine', () => {
  assert.match(needMismatch('Mineral SPF 30 Sunscreen Lotion', 'Our zinc based mineral body sunscreen lotion, SPF 30', spf, [])!, /body/);
  assert.equal(needMismatch('Face and Body Sunscreen SPF 50', 'for face and body', spf, []), null);
  assert.match(needMismatch('Oat Cleansing Balm - 150ml', null, clean, [])!, /balm/);
});
