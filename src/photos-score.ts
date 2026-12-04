// Compares the model's levels with your own labels in test-photos/results.csv (the *_truth columns). Usage: npm run photos:score -- [folder]
import { readFileSync } from 'node:fs';
const dir = process.argv[2] ?? 'test-photos';
const lines = readFileSync(`${dir}/results.csv`, 'utf8').trim().split(/\r?\n/);
const head = lines[0]!.split(',');
const RANK: Record<string, number> = { none: 0, mild: 1, moderate: 2, marked: 3 };
const features = head.filter((h) => h.endsWith('_truth')).map((h) => h.replace('_truth', ''));
console.log('feature       labelled  same level  within one level  model said more  model said less');
for (const f of features) {
  const li = head.indexOf(`${f}_level`), ti = head.indexOf(`${f}_truth`);
  let n = 0, same = 0, near = 0, more = 0, less = 0;
  for (const l of lines.slice(1)) {
    const c = l.split(','); const m = RANK[c[li]!], t = RANK[(c[ti] ?? '').trim()];
    if (m === undefined || t === undefined) continue;
    n++; if (m === t) same++; if (Math.abs(m - t) <= 1) near++; if (m > t) more++; if (m < t) less++;
  }
  const pct = (x: number) => (n ? `${Math.round((100 * x) / n)}%` : '-');
  console.log(`${f.padEnd(14)}${String(n).padStart(8)}${pct(same).padStart(12)}${pct(near).padStart(18)}${pct(more).padStart(17)}${pct(less).padStart(17)}`);
}
console.log('\n"model said more" means it found more than you did (false alarms); "less" means it missed something you saw.');
