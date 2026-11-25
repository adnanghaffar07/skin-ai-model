import { test } from 'node:test';
import assert from 'node:assert/strict';
import { body, post, randomUUID, withService } from './helpers/service.ts';

const day = (i: number) => new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10);
const entry = (i: number, over: Record<string, unknown> = {}) => ({ date: day(i), skin_comfort: 4, concerns: [], routine: { morning: true, evening: true }, new_products: null, reaction: { level: 'none', note: '' }, ...over });
const req = (entries: unknown[], over: Record<string, unknown> = {}) => ({ schema_version: '1.0', request_id: randomUUID(), entries, current_routine_products: ['Cleanser', 'Moisturizer'], ...over });

test('diary insights: needs the same key, validates input, returns the agreed shape', async () => {
  await withService({}, async (u) => {
    const url = u.replace('/v1/recommendations', '/v1/diary-insights');
    const ok = await post(url, req(Array.from({ length: 10 }, (_, i) => entry(i, { skin_comfort: i < 5 ? 3 : 4 }))));
    assert.equal(ok.status, 200);
    assert.match(ok.json.summary, /10 diary entries/);
    assert.ok(Array.isArray(ok.json.associations) && Array.isArray(ok.json.suggested_checks) && ok.json.suggested_checks.length > 0);
    assert.equal(ok.json.safety.refer_to_professional, false);
    assert.equal((await post(url, req([]))).status, 400);
    assert.equal((await post(url, req([entry(0, { skin_comfort: 9 })]))).status, 400);
    const noKey = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(req([entry(0)])) });
    assert.equal(noKey.status, 401);
  });
});

test('diary insights: a reaction after a new product is "noted together", never a cause; severe reaction refers', async () => {
  await withService({}, async (u) => {
    const url = u.replace('/v1/recommendations', '/v1/diary-insights');
    const es = Array.from({ length: 12 }, (_, i) => entry(i));
    es[5] = entry(5, { new_products: 'Glow Serum <script>alert(1)</script>' });
    es[6] = entry(6, { reaction: { level: 'mild', note: 'a bit red' }, skin_comfort: 2 });
    const r = await post(url, req(es));
    assert.equal(r.status, 200);
    const a = r.json.associations[0];
    assert.match(a.text, /noted together/); assert.match(a.text, /does not show that the product caused/);
    assert.doesNotMatch(JSON.stringify(r.json), /<script>|\bcaused by\b|because of/i);
    assert.equal(r.json.safety.refer_to_professional, false);
    es[8] = entry(8, { reaction: { level: 'severe', note: 'face swelling' } });
    const s = await post(url, req(es));
    assert.equal(s.json.safety.refer_to_professional, true);
    assert.ok(s.json.safety.reason);
    const w = await post(url, req([entry(0, { reaction: { level: 'none', note: 'my face is swelling up' } })]));
    assert.equal(w.json.safety.refer_to_professional, true, 'worrying words in a note refer even if the level says none');
  });
});
