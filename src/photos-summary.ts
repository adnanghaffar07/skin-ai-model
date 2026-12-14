// Reads <folder>/api-results.csv (written by photos:api) and prints rates, so a big run can be judged at a glance.
// Usage: npm run photos:summary -- [folder, default test-photos-hd]
import { readFileSync } from 'node:fs';

const dir = process.argv[2] ?? 'test-photos-hd';
let text: string;
try { text = readFileSync(`${dir}/api-results.csv`, 'utf8'); } catch { console.error(`No ${dir}/api-results.csv yet. Run photos:api first.`); process.exit(1); }
const [head, ...lines] = text.trim().split('\n');
const col = head!.split(',');
const rows = lines.map((l) => { const c = l.split(','); return Object.fromEntries(col.map((k, i) => [k, c[i] ?? ''])) as Record<string, string>; });
const done = rows.filter((r) => r.status === '200');
const pct = (n: number) => `${n} of ${done.length} (${done.length ? Math.round((n / done.length) * 100) : 0}%)`;
const secs = done.map((r) => Number(r.seconds)).sort((a, b) => a - b);

console.log(`\n=== Summary of ${rows.length} photos in ${dir} ===`);
console.log(`Answered: ${done.length} of ${rows.length}. Failed: ${rows.length - done.length}.`);
if (secs.length) console.log(`Time: median ${secs[Math.floor(secs.length / 2)]} s, slowest ${secs[secs.length - 1]} s (Clara times out at 30 s).`);

const issueCount = new Map<string, number>();
for (const r of done) for (const i of (r.photo_issues ?? '').split('|').filter(Boolean)) issueCount.set(i, (issueCount.get(i) ?? 0) + 1);
console.log('\nPhoto problems found:');
if (!issueCount.size) console.log('  none');
for (const [k, v] of [...issueCount].sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(24)} ${pct(v)}`);
const makeup = done.filter((r) => (r.photo_issues ?? '').includes('heavy_filter_or_makeup'));
console.log(`\nMakeup/filter flag: ${pct(makeup.length)}   <- developers want this LOW (only heavy foundation, filters, smoothing)`);
const manyUnknown = done.filter((r) => Number(r.unknown_count) >= 8);
console.log(`Photos with 8 or more of 11 areas "unknown": ${pct(manyUnknown.length)}`);
const refer = done.filter((r) => r.refer === 'true');
console.log(`"See a dermatologist" set: ${pct(refer.length)}   <- should stay rare`);
const spots = done.filter((r) => /dark_spots:(moderate|high|marked)/.test(r.scan_results ?? ''));
console.log(`dark_spots moderate or high: ${pct(spots.length)}`);

const show = (title: string, list: Record<string, string>[]) => {
  if (!list.length) return;
  console.log(`\n${title}`);
  for (const r of list.slice(0, 15)) console.log(`  ${r.file}  issues: ${r.photo_issues || '-'}  scan: ${r.scan_results || '-'}  refer: ${r.refer}`);
};
show('Open these photos and check by eye (is it really heavy makeup?):', makeup);
show('Open these photos and check by eye (freckles or real dark spots? is a doctor flag right?):', spots.filter((r) => r.refer === 'true'));
show('Dark spots flagged without a doctor flag (check if these are only freckles):', spots.filter((r) => r.refer !== 'true'));
console.log('\nSend this summary to Claude.');
