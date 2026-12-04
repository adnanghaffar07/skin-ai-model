import { test } from 'node:test';
import assert from 'node:assert/strict';
import { balanced, fileNameFor, parseName } from '../src/photo-test-utils.ts';

test('test photos: every race group gets the same number, and names round-trip', () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ race: i % 3 === 0 ? 'East Asian' : i % 3 === 1 ? 'Black' : 'Middle Eastern', age: '20-29', gender: 'Female', url: `https://x/${i}`, idx: i }));
  const pick = balanced(rows, 4);
  assert.equal(pick.length, 12);
  assert.equal(pick.filter((r) => r.race === 'Black').length, 4);
  const f = fileNameFor(pick[0]!);
  assert.deepEqual(parseName(f), { race: 'East Asian', age: '20-29', gender: 'Female' });
  assert.equal(parseName('selfie.jpg').race, 'unlabelled');
});
