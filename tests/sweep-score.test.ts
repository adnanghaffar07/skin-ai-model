import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bestCutoff, parseLabels, scoreFeature } from '../src/sweep-score.ts';

test('parseLabels reads the file and the truth columns, ignoring blanks', () => {
  const m = parseLabels('file,reviewer,redness_truth,fine_lines_truth\na.jpg,Dr X,mild,\nb.jpg,Dr X,none,unclear\n');
  assert.equal(m.get('a.jpg')?.redness_truth, 'mild');
  assert.equal(m.get('a.jpg')?.fine_lines_truth, '');
  assert.equal(m.get('b.jpg')?.fine_lines_truth, 'unclear');
});

test('scoreFeature counts exact, near, false alarms, misses and unknown; unclear labels are skipped', () => {
  const s = scoreFeature([
    { truth: 'mild', obs: { severity: 'mild', confidence: 0.8 } },      // exact
    { truth: 'none', obs: { severity: 'moderate', confidence: 0.9 } },  // false alarm
    { truth: 'moderate', obs: { severity: 'none', confidence: 0.7 } },  // miss
    { truth: 'mild', obs: { severity: 'unknown', confidence: 0.2 } },   // miss + unknown
    { truth: 'unclear', obs: { severity: 'mild', confidence: 0.8 } },   // skipped
    { truth: '', obs: undefined },                                      // skipped
  ]);
  assert.equal(s.n, 4);
  assert.equal(s.exact, 1);
  assert.equal(s.falseAlarm, 1);
  assert.equal(s.negatives, 1);
  assert.equal(s.miss, 2);
  assert.equal(s.positives, 3);
  assert.equal(s.unknown, 1);
});

test('bestCutoff picks a confidence level that removes weak false alarms and keeps the real finds', () => {
  const pairs = [
    { truth: 'mild', obs: { severity: 'mild', confidence: 0.85 } },
    { truth: 'moderate', obs: { severity: 'moderate', confidence: 0.9 } },
    { truth: 'none', obs: { severity: 'mild', confidence: 0.5 } },
    { truth: 'none', obs: { severity: 'mild', confidence: 0.55 } },
    { truth: 'none', obs: { severity: 'none', confidence: 0.9 } },
  ];
  const c = bestCutoff(pairs);
  assert.equal(c.cutoff, 0.6);
  assert.equal(c.tp, 2);
  assert.equal(c.fp, 0);
  assert.equal(c.fn, 0);
  assert.equal(c.f1, 1);
});
