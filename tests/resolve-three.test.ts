import { test } from 'node:test';
import assert from 'node:assert/strict';
import { effectiveObservations } from '../src/rules/rules.ts';
import { buildResponse } from '../src/service/respond.ts';
import { parseRequest } from '../src/service/contract.ts';
import { MemoryStore, RestRedisStore } from '../src/service/shared-store.ts';
import type { AiProvider } from '../src/providers/ai-provider.ts';
import type { Observation, Questionnaire } from '../src/types.ts';
import { KEY, NOW, body, customSource, img, post, start, PIGMENT } from './helpers/service.ts';

const base: Questionnaire = { age: 28, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [] };
const none = (feature_code: Observation['feature_code'], confidence: number): Observation => ({ source: 'scan', feature_code, severity: 'none', confidence, note: 'n' });
const sev = (o: Observation[], f: string) => o.find((x) => x.feature_code === f)?.severity;

// ---------- 1. A weak photo "none" must not cancel what the customer told us ----------
test('weak "none" (below 0.7) lets the customer answer stand; strong "none" on a non-goal concern still wins', () => {
  const q = { ...base, self_reported_concerns: ['redness'] } as Questionnaire;
  const weak = effectiveObservations([none('redness', 0.6), none('texture', 0.9)], q);
  assert.equal(sev(weak, 'redness'), 'mild');
  const strong = effectiveObservations([none('redness', 0.9), none('texture', 0.9)], q);
  assert.equal(sev(strong, 'redness'), 'none');
});

test('on the customer main goal, even a confident "none" does not cancel it', () => {
  const q = { ...base, primary_goal_concern: 'blemishes' } as Questionnaire;
  const o = effectiveObservations([none('blemishes', 0.9), none('texture', 0.9)], q);
  assert.notEqual(sev(o, 'blemishes'), 'none');
});

test('a real photo finding (not "none") still outranks the answer', () => {
  const q = { ...base, self_reported_concerns: ['redness'] } as Questionnaire;
  const o = effectiveObservations([{ source: 'scan', feature_code: 'redness', severity: 'moderate', confidence: 0.8, note: 'r' }, none('texture', 0.9)], q);
  assert.equal(sev(o, 'redness'), 'moderate');
});

// ---------- 2. Photo scan failures leave a reason ----------
test('a failing photo model records why in the diagnostics (no image link in it)', async () => {
  const broken: AiProvider = { name: 'broken', async analyze() { throw new Error('quota exceeded for https://secret.example.com/x.jpg'); } };
  const req = parseRequest(body({ scan: { image_url: 'https://storage.example.com/p.jpg' } }), null);
  const { diag } = await buildResponse(req, { provider: broken, fetchImage: img, modelVersion: 'm', budgetMs: 5000, productSourceFor: () => customSource([{ price: 10 }]) } as any);
  assert.equal(diag.photo, 'unusable');
  assert.ok(diag.photo_errors && diag.photo_errors.length >= 1);
  assert.ok(diag.photo_errors!.every((e) => e.length <= 120 && !/https?:/.test(e)));
  assert.ok(diag.photo_errors!.some((e) => /quota/.test(e)));
});

test('no photo model set up is recorded; a good photo leaves no errors', async () => {
  const req = parseRequest(body({ scan: { image_url: 'https://storage.example.com/p.jpg' } }), null);
  const a = await buildResponse(req, { modelVersion: 'm', budgetMs: 5000, productSourceFor: () => customSource([{ price: 10 }]) } as any);
  assert.ok(a.diag.photo_errors?.[0]);
  const ok: AiProvider = { name: 'ok', async analyze() { return PIGMENT; } };
  const b = await buildResponse(req, { provider: ok, fetchImage: img, modelVersion: 'm', budgetMs: 5000, productSourceFor: () => customSource([{ price: 10 }]) } as any);
  assert.equal(b.diag.photo, 'used');
  assert.equal(b.diag.photo_errors, undefined);
});

// ---------- 3. Shared store ----------
/** A tiny fake of the Upstash REST API, kept in memory. */
function fakeUpstash(opts: { fail?: () => boolean } = {}) {
  const db = new Map<string, string>();
  const run = (c: (string | number)[]): unknown => {
    const [op, key, a] = c as string[];
    if (op === 'GET') return db.get(key!) ?? null;
    if (op === 'DEL') { db.delete(key!); return 1; }
    if (op === 'INCR') { const n = Number(db.get(key!) ?? 0) + 1; db.set(key!, String(n)); return n; }
    if (op === 'EXPIRE') return 1;
    if (op === 'SET') { if (c.includes('NX') && db.has(key!)) return null; db.set(key!, a!); return 'OK'; }
    throw new Error('unknown command ' + op);
  };
  const calls: string[] = [];
  const fetchFn = (async (url: string, init: any) => {
    if (opts.fail?.()) return new Response('down', { status: 500 });
    const j = JSON.parse(init.body);
    assert.equal(init.headers.authorization, 'Bearer tok');
    const path = new URL(url).pathname;
    calls.push(path);
    const out = path === '/pipeline' ? (j as any[]).map((c) => ({ result: run(c) })) : { result: run(j) };
    return new Response(JSON.stringify(out), { status: 200 });
  }) as unknown as typeof fetch;
  return { store: new RestRedisStore({ url: 'https://fake.upstash.io', token: 'tok', fetchFn }), db, calls };
}

test('RestRedisStore speaks the Upstash format', async () => {
  const { store, calls } = fakeUpstash();
  assert.equal(await store.incr('k', 60), 1);
  assert.equal(await store.incr('k', 60), 2);
  assert.equal(await store.setNx('a', 'x', 10), true);
  assert.equal(await store.setNx('a', 'y', 10), false);
  assert.equal(await store.get('a'), 'x');
  await store.set('a', 'z', 10);
  assert.equal(await store.get('a'), 'z');
  await store.del('a');
  assert.equal(await store.get('a'), null);
  assert.ok(calls.includes('/pipeline'));
  assert.throws(() => new RestRedisStore({ url: 'http://insecure', token: 't' }));
});

test('MemoryStore: counters and NX expire on time', async () => {
  let t = 0;
  const m = new MemoryStore(() => t);
  assert.equal(await m.incr('c', 1), 1);
  assert.equal(await m.setNx('k', 'v', 1), true);
  t = 2000;
  assert.equal(await m.get('k'), null);
  assert.equal(await m.incr('c', 1), 1);
});

test('two servers sharing a store answer one request_id once', async () => {
  const { store } = fakeUpstash();
  const counter = { n: 0 };
  const deps = { productSourceFor: () => customSource([{ price: 10, fit: true }], counter) };
  const A = await start(deps, { store, sharedPollMs: 20 });
  const B = await start(deps, { store, sharedPollMs: 20 });
  try {
    const b = body({}, { concerns: [] });
    const r1 = await post(A.url, b);
    const c1 = counter.n;
    const r2 = await post(B.url, b);
    assert.equal(r1.status, 200); assert.equal(r2.status, 200);
    assert.equal(r2.text, r1.text);
    assert.equal(counter.n, c1, 'second server must not search again');
    const bad = await post(B.url, { ...b, limits: { ...b.limits, max_products: 3 } });
    assert.equal(bad.status, 400); assert.equal(bad.json.code, 'REQUEST_ID_REUSED');
  } finally { await A.close(); await B.close(); }
});

test('two servers at the same moment: one computes, the other waits and gets the same answer', async () => {
  const mkDeps = (counter: { n: number }) => ({ productSourceFor: () => { const inner = customSource([{ price: 10, fit: true }], counter); return { name: 'slow', find: async (n: any) => { await new Promise((r) => setTimeout(r, 150)); return inner.find(n); } }; } });
  // How many searches one request needs on its own.
  const solo = { n: 0 };
  const S = await start(mkDeps(solo) as any, {});
  await post(S.url, body({}, { concerns: [] }));
  await S.close();
  assert.ok(solo.n > 0);

  const { store } = fakeUpstash();
  const shared = { n: 0 };
  const A = await start(mkDeps(shared) as any, { store, sharedPollMs: 20 });
  const B = await start(mkDeps(shared) as any, { store, sharedPollMs: 20 });
  try {
    const b = body({}, { concerns: [] });
    const [r1, r2] = await Promise.all([post(A.url, b), post(B.url, b)]);
    assert.equal(r1.status, 200); assert.equal(r2.status, 200);
    assert.equal(r1.text, r2.text);
    assert.equal(shared.n, solo.n, 'only one server did the work');
  } finally { await A.close(); await B.close(); }
});

test('shared rate limit: the limit counts requests on all servers together', async () => {
  const { store } = fakeUpstash();
  const A = await start({}, { store, rateLimitPerMin: 2 });
  const B = await start({}, { store, rateLimitPerMin: 2 });
  try {
    const mk = () => body({}, { concerns: [] });
    assert.equal((await post(A.url, mk())).status, 200);
    assert.equal((await post(B.url, mk())).status, 200);
    const third = await post(B.url, mk());
    assert.equal(third.status, 429);
    assert.ok(Number(third.headers.get('retry-after')) >= 1);
  } finally { await A.close(); await B.close(); }
});

test('if the shared store is down the service still works (fails open) and logs it', async () => {
  const { store } = fakeUpstash({ fail: () => true });
  const logs: any[] = [];
  const S = await start({}, { store, log: (l: any) => logs.push(l), sharedPollMs: 10 });
  try {
    const r = await post(S.url, body({}, { concerns: [] }));
    assert.equal(r.status, 200);
    assert.ok(logs.some((l) => l.shared_store_error));
  } finally { await S.close(); }
});

test('a failed first computation releases the pending mark so a retry can run', async () => {
  const { store, db } = fakeUpstash();
  let fail = true;
  const S = await start({ productSourceFor: () => ({ name: 'x', find: async (n: any) => { if (fail) throw new Error('shop down'); return customSource([{ price: 10, fit: true }]).find(n); } }) } as any, { store, sharedPollMs: 10 });
  try {
    const b = body({}, { concerns: [] });
    const r1 = await post(S.url, b);
    assert.notEqual(r1.status, 200);
    assert.equal([...db.keys()].filter((k) => k.startsWith('clara:resp:')).length, 0);
    fail = false;
    const r2 = await post(S.url, b);
    assert.equal(r2.status, 200);
  } finally { await S.close(); }
});
