// Runs every photo in a folder through the real scan model and prints what it finds, per feature and per race group.
// Usage: npm run photos:check -- [folder, default test-photos] [--limit N]
// Each photo is one paid call. FairFace photos have NO skin labels, so this shows how the model behaves (spread, confidence,
// gaps between groups, failures), not whether it is correct. For correctness, add your own labels (see the end of the output).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { GeminiProvider } from './providers/gemini-provider.ts';
import { authFromEnv, withTimeout } from './providers/gemini-client.ts';
import { guardRaw } from './service/photo.ts';
import { validateAssessment } from './validate.ts';
import { parseName } from './photo-test-utils.ts';
import type { Assessment } from './types.ts';

const args = process.argv.slice(2);
const li = args.indexOf('--limit');
const limit = li >= 0 ? Number(args[li + 1]) : Infinity;
const dir = args.find((a, i) => !a.startsWith('--') && (li < 0 || i !== li + 1)) ?? 'test-photos';
const model = process.env.GEMINI_MODEL;
if (!model) { console.error('Set GEMINI_MODEL in .env first.'); process.exit(1); }
const files = readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).slice(0, limit);
if (!files.length) { console.error(`No photos in ${dir}. Run npm run photos:get first.`); process.exit(1); }
const provider = new GeminiProvider({ ...authFromEnv(), model });
const FEATURES = ['blemishes', 'redness', 'pigmentation', 'dark_circles', 'texture', 'oiliness', 'dryness', 'comedones', 'enlarged_pores', 'fine_lines', 'pigment_patches'] as const;
const LEVELS = ['none', 'mild', 'moderate', 'marked', 'unknown'] as const;
const mime = (f: string) => (/\.png$/i.test(f) ? 'image/png' : /\.webp$/i.test(f) ? 'image/webp' : 'image/jpeg');

interface Out { file: string; race: string; age: string; gender: string; a?: Assessment; error?: string; ms: number }
const outs: Out[] = [];
let next = 0;
async function worker() {
  while (next < files.length) {
    const file = files[next++]!;
    const t = Date.now();
    const o: Out = { file, ...parseName(file), ms: 0 };
    try {
      const raw = await withTimeout(provider.analyze({ imageBytes: new Uint8Array(readFileSync(`${dir}/${file}`)), mimeType: mime(file) }), 60000, 'scan');
      const v = validateAssessment(guardRaw(raw));
      if (v.ok) o.a = v.value; else o.error = `bad shape: ${v.errors[0]}`;
    } catch (e) { o.error = String((e as Error).message).slice(0, 100); }
    o.ms = Date.now() - t; outs.push(o);
    process.stdout.write(o.error ? 'x' : '.');
  }
}
await Promise.all([worker(), worker(), worker()]);
console.log(`\n\nModel: ${model}. Photos: ${files.length}. Failed: ${outs.filter((o) => o.error).length}. Average time: ${(outs.reduce((n, o) => n + o.ms, 0) / outs.length / 1000).toFixed(1)} s.`);
const ok = outs.filter((o) => o.a);
const lv = (a: Assessment, f: string) => a.observations.find((x) => x.feature_code === f);

console.log('\nWhat the model found (number of photos per level, and average confidence)');
console.log(['feature'.padEnd(13), ...LEVELS.map((l) => l.padStart(8)), 'avg conf'.padStart(9)].join(''));
for (const f of FEATURES) {
  const o = ok.map((x) => lv(x.a!, f)).filter(Boolean) as { severity: string; confidence: number }[];
  const c = (l: string) => o.filter((x) => x.severity === l).length;
  console.log([f.padEnd(13), ...LEVELS.map((l) => String(c(l)).padStart(8)), (o.reduce((n, x) => n + x.confidence, 0) / Math.max(1, o.length)).toFixed(2).padStart(9)].join(''));
}

const races = [...new Set(ok.map((o) => o.race))].sort();
console.log('\nShare of photos where the feature was flagged (mild or more), by race group. Big gaps between groups are worth a look.');
console.log(['group'.padEnd(18), 'n'.padStart(3), ...FEATURES.map((f) => f.slice(0, 9).padStart(10))].join(''));
for (const r of races) {
  const g = ok.filter((o) => o.race === r);
  const flagged = (f: string) => { const v = g.map((x) => lv(x.a!, f)?.severity).filter((s) => s && s !== 'unknown'); return v.length ? `${Math.round((100 * v.filter((s) => s !== 'none').length) / v.length)}%` : '-'; };
  console.log([r.padEnd(18), String(g.length).padStart(3), ...FEATURES.map((f) => flagged(f).padStart(10))].join(''));
}
const issues = new Map<string, number>();
for (const o of ok) for (const i of o.a!.photo_quality?.issues ?? []) issues.set(i, (issues.get(i) ?? 0) + 1);
console.log(`\nPhoto problems the model reported: ${issues.size ? [...issues].map(([k, n]) => `${k} (${n})`).join(', ') : 'none'}`);
const low = ok.filter((o) => o.a!.observations.some((x) => x.confidence < 0.4)).length;
console.log(`Photos with at least one low-confidence feature (< 0.4): ${low} of ${ok.length}`);

const csv = ['file,race,age,gender,seconds,error,' + FEATURES.flatMap((f) => [`${f}_level`, `${f}_conf`, `${f}_truth`]).join(',')];
for (const o of outs.sort((a, b) => a.file.localeCompare(b.file))) {
  csv.push([o.file, o.race, o.age, o.gender, (o.ms / 1000).toFixed(1), o.error ?? '', ...FEATURES.flatMap((f) => { const x = o.a ? lv(o.a, f) : undefined; return [x?.severity ?? '', x ? x.confidence.toFixed(2) : '', '']; })].join(','));
}
const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
writeFileSync(`${dir}/results.csv`, csv.join('\n') + '\n'); // the latest run (npm run photos:score reads this one)
writeFileSync(`${dir}/results-${stamp}.csv`, csv.join('\n') + '\n'); // a copy per run, so runs can be compared later
console.log(`\nSaved ${dir}/results.csv (and a dated copy). To measure correctness: open it, fill the *_truth columns (none, mild, moderate, marked) for the photos you can judge, then run: npm run photos:score`);
