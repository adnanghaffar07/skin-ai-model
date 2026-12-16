// npm run load -- [--url http://127.0.0.1:8787] [--total 60] [--concurrency 5] [--photo-urls load-photos.txt] [--wait-ms 0]
// Sends many customers at once to a RUNNING service and reports how it holds up: answers, 429 (rate limit), errors, speed.
// Without --photo-urls every request uses phone readings (no photo model call). With --photo-urls each request carries one of the https photo links in that file (one per line), so the photo model is used too.
// --photos-dir test-photos-hd : uses photos from a folder on this computer. The service is started inside this program (the real service only takes https links), with the same code, and the photo model is used.
// Key: AI_SERVICE_KEY from .env. For the live service use --url https://clara-ai-layer.vercel.app and set AI_SERVICE_KEY in PowerShell to the Vercel value.
import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';

const args = process.argv.slice(2);
const flag = (n: string, d?: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
let base = (flag('--url', process.env.SMOKE_URL ?? 'http://127.0.0.1:8787') as string).replace(/\/$/, '');
const photosDir = flag('--photos-dir');
const total = Number(flag('--total', '60'));
const conc = Math.max(1, Number(flag('--concurrency', '5')));
const waitMs = Number(flag('--wait-ms', '0'));
const photoFile = flag('--photo-urls');
const key = process.env.AI_SERVICE_KEY ?? '';
if (!key || /[<>]/.test(key)) { console.log('AI_SERVICE_KEY is empty or still the placeholder text. Set the real key first.'); process.exit(2); }
const photos = photoFile ? readFileSync(photoFile, 'utf8').split(/\r?\n/).map((s) => s.trim()).filter((s) => /^https:\/\//.test(s)) : [];
if (photoFile && !photos.length) { console.log(`No https links in ${photoFile}. Put one photo link per line.`); process.exit(2); }

let diskFiles: string[] = [];
if (photosDir) {
  diskFiles = readdirSync(photosDir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
  if (!diskFiles.length) { console.log(`No photos in ${photosDir}.`); process.exit(2); }
  if (!process.env.GEMINI_MODEL) { console.log('Set GEMINI_MODEL in .env first.'); process.exit(2); }
  const { buildServer } = await import('./service/app.ts');
  const say = console.log.bind(console);
  console.log = (...a: unknown[]) => { if (typeof a[0] === 'string' && (a[0].startsWith('{"t":') || a[0].startsWith('{"shopify_search"'))) return; say(...a); };
  const mime = (f: string) => (/\.png$/i.test(f) ? 'image/png' : /\.webp$/i.test(f) ? 'image/webp' : 'image/jpeg');
  const env = { ...process.env, RATE_LIMIT_PER_MIN: process.env.RATE_LIMIT_PER_MIN ?? '60', REQUIRE_HTTPS: 'false' } as NodeJS.ProcessEnv;
  const { server } = buildServer(env, {
    fetchImage: async (url: string) => {
      const name = decodeURIComponent(new URL(url).pathname.slice(1));
      return { imageBytes: new Uint8Array(readFileSync(`${photosDir}/${name}`)), mimeType: mime(name) as 'image/jpeg' };
    },
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const h = await fetch(`${base}/healthz`).catch(() => null);
if (!h?.ok) { console.log(`Cannot reach ${base}. Start the service first (npm run service) or check the address.`); process.exit(2); }

const SK = ['oily', 'dry', 'combination', 'normal'];
const AGE = ['under_18', 'age_18_24', 'age_25_34', 'age_35_44', 'age_45_54', 'age_55_plus'];
const CON = [[], ['acne_breakouts'], ['dark_spots'], ['fine_lines'], ['redness_sensitivity'], ['dark_circles'], ['dryness_dehydration', 'uneven_texture']];
const READ = [{ shine: 'moderate', darkCircles: 'mild' }, { blemishes: 'moderate' }, { redness: 'mild', dryness: 'moderate' }, { pigmentation: 'mild' }, { texture: 'mild', oiliness: 'moderate' }];
const pick = <T,>(a: T[], i: number) => a[i % a.length]!;
const body = (i: number) => ({
  schema_version: '1.1', request_id: randomUUID(), market: 'US', currency: 'USD',
  profile: {
    age_range: pick(AGE, i * 3 + 2), skin_type: pick(SK, i), concerns: pick(CON, i), sensitivity_level: i % 5 === 0 ? 'very_sensitive' : 'rarely_sensitive',
    primary_goal: i % 3 === 0 ? 'even_tone' : 'maintain', current_routine: 'multiple', reaction_history: 'none', reaction_details: null,
    avoid_codes: i % 7 === 0 ? ['fragrance'] : [], monthly_budget: i % 6 === 0 ? 'under_20' : 'no_budget', product_interests: ['not_sure'],
  },
  scan: diskFiles.length ? { image_url: `https://photos.local.test/${encodeURIComponent(pick(diskFiles, i))}` } : photos.length ? { image_url: pick(photos, i) } : pick(READ, i),
  limits: { max_products: 12, categories: ['cleansers', 'serums', 'moisturizers', 'sunscreens', 'exfoliants', 'eye_care'] },
});

type R = { i: number; status: number; ms: number; code?: string; products?: number; wellness?: boolean; basis?: string; bad?: string };
const out: R[] = [];
let next = 0;
const t0 = Date.now();
async function worker() {
  while (true) {
    const i = next++;
    if (i >= total) return;
    const t = Date.now();
    try {
      const r = await fetch(`${base}/v1/recommendations`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify(body(i)), signal: AbortSignal.timeout(35_000) });
      const j: any = await r.json().catch(() => null);
      const row: R = { i, status: r.status, ms: Date.now() - t, code: j?.error?.code ?? j?.code };
      if (r.status === 200 && j) {
        row.products = j.products?.length ?? 0; row.wellness = !!j.analysis?.wellness; row.basis = j.analysis?.basis;
        const text = JSON.stringify(j.analysis?.wellness ?? '') + JSON.stringify(j.products?.map((p: any) => p.reason + ' ' + (p.wellness_tip ?? '')));
        if (/\b(whiten|whitening|lighten|cure|diagnos|guarantee)\w*/i.test(text)) row.bad = 'banned wording';
        if (!row.products) row.bad = 'no products';
      }
      out.push(row);
    } catch (e) { out.push({ i, status: 0, ms: Date.now() - t, code: (e as Error).name === 'TimeoutError' ? 'CLIENT_TIMEOUT_35s' : (e as Error).message.slice(0, 40) }); }
    if (waitMs) await new Promise((r) => setTimeout(r, waitMs));
  }
}
console.log(`Target ${base}\n${total} requests, ${conc} at the same time, ${diskFiles.length ? `${diskFiles.length} photo(s) from ${photosDir} (photo model used)` : photos.length ? `${photos.length} photo link(s) (photo model used)` : 'phone readings (no photo model)'}\n`);
await Promise.all(Array.from({ length: conc }, worker));
const secs = (Date.now() - t0) / 1000;

const ok = out.filter((r) => r.status === 200);
const ms = ok.map((r) => r.ms).sort((a, b) => a - b);
const q = (p: number) => (ms.length ? (ms[Math.min(ms.length - 1, Math.floor(p * ms.length))]! / 1000).toFixed(1) : '-');
const by = new Map<string, number>();
for (const r of out) if (r.status !== 200) by.set(`${r.status}${r.code ? ' ' + r.code : ''}`, (by.get(`${r.status}${r.code ? ' ' + r.code : ''}`) ?? 0) + 1);
console.log(`Finished in ${secs.toFixed(1)} s  (${(out.length / secs).toFixed(2)} requests per second, ${(out.length / secs * 60).toFixed(0)} per minute)`);
console.log(`Answered 200  : ${ok.length} of ${out.length}`);
for (const [k, n] of by) console.log(`Not answered  : ${n} x ${k}`);
console.log(`Speed (200s)  : median ${q(0.5)} s   95th ${q(0.95)} s   slowest ${q(1)} s   (Clara limit 30 s)`);
const slow = ok.filter((r) => r.ms > 25_000).length;
console.log(`Over 25 s     : ${slow}`);
console.log(`Weaker answers: ${ok.filter((r) => r.basis === 'questionnaire_only' && (photos.length || diskFiles.length)).length} used answers only although a photo link was sent`);
const bad = ok.filter((r) => r.bad);
console.log(`Content checks: ${bad.length ? `${bad.length} problem(s): ${[...new Set(bad.map((r) => r.bad))].join(', ')}` : 'all clean (products present, no banned wording)'}`);
const rl = out.filter((r) => r.status === 429).length;
const verdict = out.length - ok.length === 0 && slow === 0 && !bad.length ? 'GOOD: every request answered in time.'
  : rl ? 'RATE LIMIT hit: the service refused some requests. See the note below.' : 'PROBLEMS: see the lines above.';
console.log(`\n${verdict}`);
if (rl) console.log('Note: the limit is RATE_LIMIT_PER_MIN (default 60 requests per minute for ALL customers together, counted per server instance unless the shared Upstash store is on).');
process.exit(0);
