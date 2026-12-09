// Runs the same photo through several Gemini models and prints a side-by-side table.
// Usage: npm run compare -- test.jpg [model1,model2] [runs]
//   default models: gemini-3.1-flash-lite,gemini-3.6-flash   default runs: 2
// Use your own or test photos only. Each run is one paid call per model.
import { readFileSync } from 'node:fs';
import { GeminiProvider } from './providers/gemini-provider.ts';
import { authFromEnv, withTimeout } from './providers/gemini-client.ts';
import { validateAssessment } from './validate.ts';
import type { Assessment } from './types.ts';

const path = process.argv[2];
if (!path) { console.error('Usage: npm run compare -- photo.jpg [modelA,modelB] [runs]'); process.exit(1); }
const models = (process.argv[3] ?? 'gemini-3.1-flash-lite,gemini-3.6-flash').split(',').map((m) => m.trim());
const runs = Number(process.argv[4] ?? 2);
const mimeType = path.endsWith('.png') ? 'image/png' : path.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
const imageBytes = new Uint8Array(readFileSync(path));
const FEATURES = ['blemishes', 'redness', 'pigmentation', 'dark_circles', 'texture', 'oiliness', 'dryness', 'comedones', 'enlarged_pores', 'fine_lines', 'pigment_patches'] as const;
const short = (a: Assessment, f: string) => {
  const o = a.observations.find((x) => x.feature_code === f);
  return o ? `${o.severity} (${o.confidence.toFixed(2)})` : '-';
};

type Cell = { seconds: number; a?: Assessment; error?: string };
const results: Record<string, Cell[]> = {};
for (const model of models) {
  results[model] = [];
  for (let i = 1; i <= runs; i++) {
    process.stderr.write(`${model} run ${i}/${runs}... `);
    const t0 = Date.now();
    try {
      const raw = await withTimeout(new GeminiProvider({ ...authFromEnv(), model }).analyze({ imageBytes, mimeType }), 90000, model);
      const v = validateAssessment(raw);
      const seconds = (Date.now() - t0) / 1000;
      if (v.ok) results[model]!.push({ seconds, a: v.value });
      else results[model]!.push({ seconds, error: 'invalid JSON shape: ' + v.errors.slice(0, 2).join('; ') });
    } catch (e) {
      results[model]!.push({ seconds: (Date.now() - t0) / 1000, error: String((e as Error).message).slice(0, 120) });
    }
    const last = results[model]!.at(-1)!;
    process.stderr.write(last.error ? `FAIL ${last.error}\n` : `${last.seconds.toFixed(1)}s\n`);
  }
}

console.log('\nFeature level (confidence) per run');
const header = ['feature', ...models.flatMap((m) => Array.from({ length: runs }, (_, i) => `${m.replace('gemini-', '')} #${i + 1}`))];
console.log(header.join(' | '));
for (const f of FEATURES) {
  console.log([f, ...models.flatMap((m) => results[m]!.map((c) => (c.a ? short(c.a, f) : 'FAILED')))].join(' | '));
}
console.log('\nSummary');
for (const m of models) {
  const ok = results[m]!.filter((c) => c.a);
  const avg = ok.length ? (ok.reduce((s, c) => s + c.seconds, 0) / ok.length).toFixed(1) : 'n/a';
  const same = FEATURES.filter((f) => new Set(ok.map((c) => c.a!.observations.find((x) => x.feature_code === f)?.severity)).size === 1).length;
  console.log(`${m}: ${ok.length}/${runs} ok, avg ${avg}s, same answer on ${same}/${FEATURES.length} features across runs`);
}
console.log('\nSummary text per model (run 1)');
for (const m of models) console.log(`- ${m}: ${results[m]![0]?.a?.summary ?? 'FAILED'}`);
process.exit();
