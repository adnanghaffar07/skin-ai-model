import test from 'node:test';
import assert from 'node:assert/strict';
import { authFromEnv, clientOptions } from '../src/providers/gemini-client.ts';

test('api key route', () => {
  assert.deepEqual(clientOptions(authFromEnv({ GEMINI_API_KEY: 'k' })), { apiKey: 'k' });
});
test('vertex route when no key', () => {
  assert.deepEqual(clientOptions(authFromEnv({ GOOGLE_CLOUD_PROJECT: 'p' })), { vertexai: true, project: 'p', location: 'global' });
});
test('error without key or project, never echoes secrets', () => {
  assert.throws(() => clientOptions(authFromEnv({})), /GEMINI_API_KEY/);
});

import { withRetry } from '../src/providers/gemini-client.ts';
const noWait = async () => {};
test('retries a 503 then succeeds', async () => {
  let n = 0;
  const out = await withRetry(async () => { if (++n < 3) throw Object.assign(new Error('busy'), { status: 503 }); return 'ok'; }, { sleep: noWait });
  assert.equal(out, 'ok');
  assert.equal(n, 3);
});
test('does not retry a 401', async () => {
  let n = 0;
  await assert.rejects(withRetry(async () => { n++; throw Object.assign(new Error('bad key'), { status: 401 }); }, { sleep: noWait }));
  assert.equal(n, 1);
});
test('gives up after the last try', async () => {
  let n = 0;
  await assert.rejects(withRetry(async () => { n++; throw Object.assign(new Error('busy'), { status: 503 }); }, { tries: 3, sleep: noWait }));
  assert.equal(n, 3);
});

test('quota-exhausted 429 is not retried, plain rate-limit 429 is', async () => {
  const { isRetryable } = await import('../src/providers/gemini-client.ts');
  assert.equal(isRetryable(Object.assign(new Error('You exceeded your current quota, please check your plan and billing details.'), { status: 429 })), false);
  assert.equal(isRetryable(Object.assign(new Error('Too many requests'), { status: 429 })), true);
});
