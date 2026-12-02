// Weather and season: what the phone may send, how the season is worked out, and how it changes the routine and the product notes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { climateFrom, seasonFor } from '../src/rules/climate.ts';
import { buildRoutine } from '../src/rules/rules.ts';
import { weatherReason } from '../src/service/products.ts';
import { parseRequest } from '../src/service/contract.ts';
import type { Assessment, Questionnaire } from '../src/types.ts';

const none: Assessment = { schema_version: '0.1', observations: [], summary: 'x', limitations: [], dermatologist_note: { suggested: false, reason: '' } };
const base: Questionnaire = { age: 30, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [] };
const codes = (r: { item_code: string }[]) => r.map((s) => s.item_code);
const JUL = new Date('2026-07-15T12:00:00Z'), DEC = new Date('2026-12-15T12:00:00Z');

test('season comes from the date for the US and Canada (northern hemisphere)', () => {
  assert.equal(seasonFor(DEC), 'winter'); assert.equal(seasonFor(JUL), 'summer');
  assert.equal(seasonFor(new Date('2026-04-02T00:00:00Z')), 'spring'); assert.equal(seasonFor(new Date('2026-10-02T00:00:00Z')), 'autumn');
});

test('with nothing sent, climate is worked out from the date and says so', () => {
  const w = climateFrom(null, DEC), s = climateFrom({ country: 'CA' }, JUL);
  assert.deepEqual([w.season, w.heat, w.air, w.uv, w.basis], ['winter', 'cold', 'dry', 'low', 'country_and_date']);
  assert.deepEqual([s.season, s.heat, s.uv, s.basis], ['summer', 'hot', 'high', 'country_and_date']);
});

test('real readings from the phone win over the season', () => {
  const c = climateFrom({ temperature_c: 31, humidity_pct: 80, uv_index: 9 }, DEC);
  assert.deepEqual([c.heat, c.air, c.uv, c.basis], ['hot', 'humid', 'high', 'sent_by_app']);
  const d = climateFrom({ temperature_c: -8, humidity_pct: 20, uv_index: 1 }, JUL);
  assert.deepEqual([d.heat, d.air, d.uv], ['cold', 'dry', 'low']);
});

test('summer: light gel and SPF 50+; winter: richer cream and SPF 30+; no weather: unchanged SPF 30', () => {
  const summer = buildRoutine(none, { ...base, climate: climateFrom(null, JUL) });
  const winter = buildRoutine(none, { ...base, climate: climateFrom(null, DEC) });
  assert.ok(codes(summer.am).includes('light_moisturizer') && codes(summer.am).includes('spf50_sunscreen') && !codes(summer.am).includes('spf30_sunscreen'));
  assert.ok(codes(winter.am).includes('barrier_moisturizer') && codes(winter.am).includes('spf30_sunscreen') && !codes(winter.am).includes('spf50_sunscreen'));
  assert.ok(codes(buildRoutine(none, base).am).includes('spf30_sunscreen'));
});

test("weather never overrides the customer's own concern: oily skin keeps the light gel in winter", () => {
  const oily = buildRoutine({ ...none, observations: [{ feature_code: 'oiliness', severity: 'moderate', score: null, confidence: 0.9, note: 'x' }] }, { ...base, climate: climateFrom(null, DEC) });
  assert.ok(codes(oily.am).includes('light_moisturizer'));
});

test('product notes mention the weather, with cosmetic wording; actives get a sun or cold caution', () => {
  const w = climateFrom(null, DEC), s = climateFrom(null, JUL);
  assert.match(weatherReason(w, 'barrier_moisturizer', false, []).reason!, /Winter air is dry/);
  assert.match(weatherReason(s, 'light_moisturizer', false, []).reason!, /warm weather/);
  assert.match(weatherReason(s, 'spf50_sunscreen', false, []).reason!, /Reapply/);
  assert.match(weatherReason(s, 'retinol_serum', true, ['retinol']).caution!, /sunscreen/);
  assert.match(weatherReason(w, 'niacinamide_serum', true, ['niacinamide']).caution!, /Cold, dry air/);
  assert.equal(weatherReason(s, 'gentle_cleanser', false, []).reason, undefined);
});

const body = (environment: unknown) => ({ schema_version: '1.1', request_id: '730d2d7a-f1b2-40fa-ac6f-c843834e78bc', market: 'US', currency: 'USD', profile: { age_range: 'age_25_34' }, environment });
test('request: environment is optional; bad values are refused; unknown country is ignored', () => {
  assert.equal(parseRequest(body(undefined)).environment, null);
  assert.deepEqual(parseRequest(body({ country: 'CA', season: 'winter', temperature_c: -5, humidity_pct: 40, uv_index: 1 })).environment, { country: 'CA', season: 'winter', temperature_c: -5, humidity_pct: 40, uv_index: 1 });
  assert.equal(parseRequest(body({ country: 'au' })).environment?.country, 'AU');
  assert.equal(parseRequest(body({ country: 'Atlantis' })).environment?.country, undefined);
  for (const bad of [{ season: 'monsoon' }, { temperature_c: 'hot' }, { humidity_pct: 150 }, { uv_index: -1 }, 'sunny'])
    assert.throws(() => parseRequest(body(bad)), /environment/);
});

test('country alone is enough: hemisphere and tropics decide the season', () => {
  const us = climateFrom({ country: 'US' }, DEC), au = climateFrom({ country: 'AU' }, DEC), sg = climateFrom({ country: 'SG' }, DEC);
  assert.deepEqual([us.season, us.heat, us.basis], ['winter', 'cold', 'country_and_date']);
  assert.deepEqual([au.season, au.heat, au.uv, au.basis], ['summer', 'hot', 'high', 'country_and_date']);
  assert.deepEqual([sg.heat, sg.air, sg.uv], ['hot', 'humid', 'high']);
  assert.equal(seasonFor(JUL, 'NZ'), 'winter');
  assert.equal(climateFrom({ country: 'AU', season: 'winter' }, DEC).season, 'winter', 'a season the phone sends wins over the country');
});
