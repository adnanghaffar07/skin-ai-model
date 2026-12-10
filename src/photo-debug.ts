// Shows the RAW answer of the photo model for given photos, before and after our guards.
// Usage: npm run photos:debug -- test-photos-lead [--model gemini-xxx]
import { readdirSync, readFileSync } from 'node:fs';
import { GeminiProvider } from './providers/gemini-provider.ts';
import { authFromEnv, withTimeout } from './providers/gemini-client.ts';
import { guardRaw } from './service/photo.ts';

const args = process.argv.slice(2);
const mi = args.indexOf('--model');
const model = mi >= 0 ? args[mi + 1]! : process.env.GEMINI_MODEL!;
const dir = args.find((a, i) => !a.startsWith('--') && (mi < 0 || i !== mi + 1)) ?? 'test-photos-lead';
const provider = new GeminiProvider({ ...authFromEnv(), model });
for (const f of readdirSync(dir).filter((x) => /\.(jpe?g|png|webp)$/i.test(x))) {
  const bytes = new Uint8Array(readFileSync(`${dir}/${f}`));
  const t0 = Date.now();
  const raw = (await withTimeout(provider.analyze({ imageBytes: bytes, mimeType: /\.png$/i.test(f) ? 'image/png' : 'image/jpeg' }), 90000, 'scan')) as any;
  const kept = guardRaw(raw) as any;
  console.log(`\n=== ${f} | model ${model} | ${(bytes.length / 1e6).toFixed(1)} MB`);
  console.log(`time ${((Date.now() - t0) / 1000).toFixed(1)} s | thinking ${process.env.GEMINI_THINKING ?? 'default'} | photo detail ${process.env.GEMINI_MEDIA_RES ?? 'default'} | tokens ${JSON.stringify(provider.lastUsage ?? {})}`);
  console.log('photo_quality:', JSON.stringify(raw.photo_quality), '| overall confidence:', raw.overall_confidence ?? raw.confidence);
  for (const o of raw.observations) {
    const g = kept.observations.find((k: any) => k.feature_code === o.feature_code);
    const changed = g && (g.severity !== o.severity) ? `  -> after our guard: ${g.severity}` : '';
    console.log(`${String(o.feature_code).padEnd(16)} ${String(o.severity).padEnd(9)} conf ${o.confidence}  ${o.note ?? ''}${changed}`);
  }
}
