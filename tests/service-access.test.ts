// Contract: how Clara calls the service (auth, https, errors, retries, time).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createService } from '../src/service/server.ts';
import { DemoFixtureSource } from '../src/service/fixtures.ts';
import { CATEGORIES } from '../src/service/contract.ts';
import type { AiProvider } from '../src/providers/ai-provider.ts';
import type { FindResult, ProductSource } from '../src/products/types.ts';
import type { ServiceDeps } from '../src/service/respond.ts';
import { KEY, NOW, PIGMENT, body, customSource, img, post, profile, randomUUID, withService, type Res } from './helpers/service.ts';

test('401 for missing or wrong key, 200 for the right key', async () => {
  await withService({}, async (url) => {
    const none = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body()) });
    assert.equal(none.status, 401);
    assert.deepEqual(Object.keys(await none.json()).sort(), ['code', 'message']);
    assert.equal((await post(url, body(), { authorization: 'Bearer wrong-key-wrong-key-wrong' })).status, 401);
    assert.equal((await post(url, body())).status, 200);
  });
});

test('HTTPS only: a proxy header saying http is refused, https is accepted', async () => {
  await withService({}, async (url) => {
    const r = await post(url, body(), { 'x-forwarded-proto': 'http' });
    assert.equal(r.status, 400); assert.equal(r.json.code, 'HTTPS_REQUIRED');
    assert.equal((await post(url, body(), { 'x-forwarded-proto': 'https' })).status, 200);
  });
});

test('400 when the request does not match the contract', async () => {
  await withService({}, async (url) => {
    const cases: [string, Res][] = [
      ['not json', await post(url, null, {}, 'nope')],
      ['no age', await post(url, body({}, { age_range: undefined }))],
      ['bad uuid', await post(url, body({ request_id: '123' }))],
      ['header mismatch', await post(url, body(), { 'x-request-id': randomUUID() })],
      ['bad scan level', await post(url, body({ scan: { redness: 'extreme' } }))],
      ['wrong currency', await post(url, body({ currency: 'EUR' }))],
      ['wrong schema', await post(url, body({ schema_version: '2.0' }))],
      ['bad max_products', await post(url, body({ limits: { max_products: 0 } }))],
      ['bad category', await post(url, body({ limits: { categories: ['perfume'] } }))],
    ];
    for (const [name, r] of cases) { assert.equal(r.status, 400, name); assert.deepEqual(Object.keys(r.json).sort(), ['code', 'message'], name); }
    const txt = await fetch(url, { method: 'POST', headers: { 'content-type': 'text/plain', authorization: `Bearer ${KEY}` }, body: '{}' });
    assert.equal(txt.status, 400);
  });
});

test('every question except age can be skipped', async () => {
  await withService({}, async (url) => {
    const r = await post(url, { schema_version: '1.1', request_id: randomUUID(), market: 'US', currency: 'USD', profile: { age_range: 'age_25_34' }, scan: null });
    assert.equal(r.status, 200);
    assert.equal(r.json.analysis.basis, 'questionnaire_only');
    assert.ok(r.json.products.length > 0);
    assert.equal(r.json.analysis.skin_type.value, null);
  });
});

test('422 for an unsupported market', async () => {
  await withService({}, async (url) => {
    const r = await post(url, body({ market: 'GB', currency: 'GBP' }));
    assert.equal(r.status, 422); assert.equal(r.json.code, 'UNSUPPORTED_MARKET');
  });
});

test('429 with Retry-After when the rate limit is hit', async () => {
  await withService({}, async (url) => {
    await post(url, body()); await post(url, body());
    const r = await post(url, body());
    assert.equal(r.status, 429); assert.equal(r.json.code, 'RATE_LIMITED');
    assert.ok(Number(r.headers.get('retry-after')) >= 1);
  }, { rateLimitPerMin: 2 });
});

test('same request_id gives the same answer and searches once; a different body is refused', async () => {
  const counter = { n: 0 };
  await withService({ productSourceFor: () => customSource([{ price: 9, fit: true }, { price: 20 }], counter) }, async (url) => {
    const b = body();
    const a = await post(url, b);
    const c = await post(url, b);
    assert.equal(a.status, 200);
    assert.equal(a.text, c.text);
    const calls = counter.n;
    assert.ok(calls > 0);
    await post(url, b);
    assert.equal(counter.n, calls);
    const other = await post(url, { ...b, profile: profile({ age_range: 'age_45_54' }) });
    assert.equal(other.status, 400); assert.equal(other.json.code, 'REQUEST_ID_REUSED');
  });
});

test('502 UPSTREAM_SEARCH_FAILED when there is no source, an empty search, a failing search or only unusable products', async () => {
  for (const productSourceFor of [
    () => null,
    () => customSource([]),
    () => ({ name: 'down', async find(): Promise<FindResult> { throw new Error('store down'); } }),
    () => customSource([{ price: 5, stock: null }]),
  ] as ServiceDeps['productSourceFor'][]) {
    await withService({ productSourceFor }, async (url) => {
      const r = await post(url, body());
      assert.equal(r.status, 502); assert.equal(r.json.code, 'UPSTREAM_SEARCH_FAILED');
      assert.deepEqual(Object.keys(r.json).sort(), ['code', 'message']);
    });
  }
});

test('a failed answer is not cached: a retry with the same request_id can succeed', async () => {
  let up = false;
  const flaky: ProductSource = { name: 'flaky', async find(n, m) { if (!up) throw new Error('down'); return new DemoFixtureSource(NOW).find(n, m); } };
  await withService({ productSourceFor: () => flaky }, async (url) => {
    const b = body();
    assert.equal((await post(url, b)).status, 502);
    up = true;
    assert.equal((await post(url, b)).status, 200);
  });
});

test('time budget: a hanging photo model still answers in time from the answers', async () => {
  const hang: AiProvider = { name: 'hang', analyze: () => new Promise(() => {}) };
  await withService({ provider: hang, fetchImage: img, budgetMs: 1500 }, async (url) => {
    const t0 = Date.now();
    const r = await post(url, body({ scan: { image_url: 'https://storage.example.com/p.jpg' } }));
    assert.ok(Date.now() - t0 < 3500, `took ${Date.now() - t0} ms`);
    assert.equal(r.status, 200); assert.equal(r.json.analysis.basis, 'questionnaire_only'); assert.equal(r.json.confidence, 'low');
  });
});

test('time budget: a hanging store search ends in an error inside the budget', async () => {
  const hang: ProductSource = { name: 'hang', find: () => new Promise(() => {}) };
  await withService({ productSourceFor: () => hang, budgetMs: 1000 }, async (url) => {
    const t0 = Date.now();
    const r = await post(url, body());
    assert.ok(Date.now() - t0 < 3000, `took ${Date.now() - t0} ms`);
    assert.equal(r.status, 502); assert.equal(r.json.code, 'UPSTREAM_SEARCH_FAILED'); assert.match(r.json.message, /timed out/);
  });
});

test('unknown paths and methods get the error shape; the service refuses to start without a real key', async () => {
  await withService({}, async (url) => {
    assert.equal((await fetch(url.replace('/v1/recommendations', '/nope'), { headers: { authorization: `Bearer ${KEY}` } })).status, 404);
    assert.equal((await fetch(url, { headers: { authorization: `Bearer ${KEY}` } })).status, 405);
    assert.equal((await fetch(url.replace('/v1/recommendations', '/healthz'))).status, 200);
  });
  assert.throws(() => createService({ modelVersion: 'x' }, { apiKey: 'short' }));
  void PIGMENT; void CATEGORIES;
});
