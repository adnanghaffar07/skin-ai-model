// Runs every photo in a folder through the real scan model under several settings (thinking level, photo detail, temperature),
// then shows per finding what changed. If the folder has labels.csv (from the labelling page) it also scores each setting per finding
// and suggests the best setting and confidence cut-off for each one.
// Usage: npm run photos:sweep -- [folder] [--limit N] [--combos "LOW,;LOW,HIGH,0;MEDIUM,ULTRA_HIGH"] [--from sweep-file.json]
//   combos = thinking,photoDetail,temperature separated by ";" (empty = the default). The default list is tried when --combos is missing.
//   --from re-reads an earlier sweep file (no paid calls): use it after you add labels.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { GeminiProvider } from './providers/gemini-provider.ts';
import { authFromEnv, withTimeout } from './providers/gemini-client.ts';
import { guardRaw } from './service/photo.ts';
import { validateAssessment } from './validate.ts';
import { FEATURES, bestCutoff, parseLabels, scoreFeature, type Obs, type Pair } from './sweep-score.ts';

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const limit = Number(opt('--limit') ?? Infinity);
const from = opt('--from');
const dir = args.find((a, i) => !a.startsWith('--') && (i === 0 || !args[i - 1]!.startsWith('--'))) ?? 'test-photos-hd';
const DEFAULT_COMBOS = ',;LOW,;LOW,HIGH;LOW,ULTRA_HIGH;MEDIUM,ULTRA_HIGH';
const combos = (opt('--combos') ?? DEFAULT_COMBOS).split(';').map((c) => c.trim());
const label = (c: string) => { const [t, r, p] = c.split(',').map((x) => x.trim()); return `${t || 'def'}/${r || 'def'}${p ? '/t' + p : ''}`; };

interface Run { ms: number; error?: string; obs?: Record<string, Obs> }
let runs: Record<string, Record<string, Run>> = {};

if (from) {
  runs = JSON.parse(readFileSync(from, 'utf8')).runs;
} else {
  const model = process.env.GEMINI_MODEL;
  if (!model) { console.error('Set GEMINI_MODEL in .env first.'); process.exit(1); }
  const files = readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).slice(0, limit);
  if (!files.length) { console.error(`No photos in ${dir}.`); process.exit(1); }
  const provider = new GeminiProvider({ ...authFromEnv(), model });
  const mime = (f: string) => (/\.png$/i.test(f) ? 'image/png' : /\.webp$/i.test(f) ? 'image/webp' : 'image/jpeg');
  console.log(`Model ${model}. ${files.length} photos x ${combos.length} settings = ${files.length * combos.length} paid calls. This takes a while.`);
  for (const combo of combos) {
    const [t, r, p] = combo.split(',').map((x) => x.trim());
    for (const [k, v] of [['GEMINI_THINKING', t], ['GEMINI_MEDIA_RES', r], ['GEMINI_TEMPERATURE', p]] as const) { if (v) process.env[k] = v; else delete process.env[k]; }
    const out: Record<string, Run> = {};
    let next = 0;
    const worker = async () => {
      while (next < files.length) {
        const file = files[next++]!;
        const t0 = Date.now();
        const run: Run = { ms: 0 };
        try {
          const raw = await withTimeout(provider.analyze({ imageBytes: new Uint8Array(readFileSync(`${dir}/${file}`)), mimeType: mime(file) }), 60000, 'scan');
          const v = validateAssessment(guardRaw(raw));
          if (v.ok) run.obs = Object.fromEntries(v.value.observations.map((o) => [o.feature_code, { severity: o.severity, confidence: o.confidence }]));
          else run.error = `bad shape: ${v.errors[0]}`;
        } catch (e) { run.error = String((e as Error).message).slice(0, 100); }
        run.ms = Date.now() - t0; out[file] = run;
        process.stdout.write(run.error ? 'x' : '.');
      }
    };
    process.stdout.write(`\n[${label(combo)}] `);
    await Promise.all([worker(), worker(), worker()]);
    runs[combo] = out;
  }
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
  const saved = `${dir}/sweep-${stamp}.json`;
  writeFileSync(saved, JSON.stringify({ model, combos, runs }, null, 1));
  console.log(`\n\nSaved ${saved} (re-score later without paid calls: npm run photos:sweep -- ${dir} --from ${saved})`);
}

const names = Object.keys(runs);
console.log('\nSPEED AND FAILURES');
for (const c of names) {
  const r = Object.values(runs[c]!);
  const good = r.filter((x) => !x.error);
  const avg = good.reduce((n, x) => n + x.ms, 0) / Math.max(1, good.length) / 1000;
  const worst = Math.max(0, ...good.map((x) => x.ms)) / 1000;
  console.log(`${label(c).padEnd(22)} average ${avg.toFixed(1)} s   slowest ${worst.toFixed(1)} s   failed ${r.length - good.length} of ${r.length}   ${worst > 8 ? '<- may be too slow for the 9 s limit' : ''}`);
}

console.log('\nHOW OFTEN EACH FINDING IS FLAGGED (mild or more) / not judged ("unknown"), per setting');
console.log(['finding'.padEnd(16), ...names.map((c) => label(c).padStart(16))].join(''));
for (const f of FEATURES) {
  const cells = names.map((c) => {
    const o = Object.values(runs[c]!).map((x) => x.obs?.[f]).filter(Boolean) as Obs[];
    const flagged = o.filter((x) => x.severity !== 'none' && x.severity !== 'unknown').length;
    const unk = o.filter((x) => x.severity === 'unknown').length;
    return `${Math.round((100 * flagged) / Math.max(1, o.length))}% / ${Math.round((100 * unk) / Math.max(1, o.length))}%`.padStart(16);
  });
  console.log([f.padEnd(16), ...cells].join(''));
}

const labelFile = `${dir}/labels.csv`;
if (!existsSync(labelFile)) {
  console.log(`\nNo ${labelFile} yet. Fill it with the labelling page (npm run photos:label -- ${dir}) to score each setting per finding.`);
  process.exit(0);
}
const labels = parseLabels(readFileSync(labelFile, 'utf8'));
const labelledPhotos = [...labels.values()].filter((row) => FEATURES.some((f) => row[`${f}_truth`] && row[`${f}_truth`] !== 'unclear')).length;
console.log(`\nACCURACY AGAINST THE LABELS (${labelledPhotos} labelled photos). Cells: exact% / false alarms% / missed%`);
console.log(['finding'.padEnd(16), 'labelled'.padStart(9), ...names.map((c) => label(c).padStart(18))].join(''));
const pct = (x: number, d: number) => (d ? `${Math.round((100 * x) / d)}` : '-');
const best: string[] = [];
for (const f of FEATURES) {
  const per = names.map((c) => {
    const pairs: Pair[] = [...labels].map(([file, row]) => ({ truth: row[`${f}_truth`] ?? '', obs: runs[c]![file]?.obs?.[f] }));
    return { c, pairs, s: scoreFeature(pairs), cut: bestCutoff(pairs) };
  });
  const n = per[0]!.s.n;
  console.log([f.padEnd(16), String(n).padStart(9), ...per.map((p) => `${pct(p.s.exact, p.s.n)} / ${pct(p.s.falseAlarm, p.s.negatives)} / ${pct(p.s.miss, p.s.positives)}`.padStart(18))].join(''));
  const top = [...per].sort((a, b) => b.cut.f1 - a.cut.f1)[0]!;
  const few = per[0]!.s.positives < 5 || per[0]!.s.negatives < 5;
  best.push(`${f.padEnd(16)} ${n ? `best setting ${label(top.c)}, flag only when confidence >= ${top.cut.cutoff} (found ${top.cut.tp}, false alarms ${top.cut.fp}, missed ${top.cut.fn})${few ? '  <- too few labelled examples to trust' : ''}` : 'no labels yet'}`);
}
console.log('\nBEST SETTING AND CONFIDENCE CUT-OFF PER FINDING');
console.log(best.join('\n'));
