import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from '../src/eval-core.ts';

test('evaluation set: every case passes', async () => {
  const rows = await evaluate();
  assert.ok(rows.length >= 45);
  const failed = rows.filter((r) => !r.pass).map((r) => `[${r.group}] ${r.name}: ${r.detail}`);
  assert.deepEqual(failed, []);
});
