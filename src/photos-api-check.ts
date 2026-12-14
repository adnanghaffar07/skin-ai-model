// Runs photos from a folder through the WHOLE service (photo scan, concerns, safety flag, product picks), as the app will use it.
// Usage: npm run photos:api -- [folder, default test-photos-hd] [--limit N] [--skin oily|dry|combination|normal] [--sensitive]
// By default every photo gets a DIFFERENT customer profile (oily, dry, sensitive, under 18, avoids fragrance, small budget, ...), so you see many cases in one run.
// --skin (and --sensitive) use the same profile for all photos instead.
// Photos are read from disk (the real service only takes https links). Each photo = one scan call + product searches. Without --limit, every photo in the folder is tested.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { buildServer } from './service/app.ts';

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const limit = Number(flag('--limit') ?? 1000);
const skin = flag('--skin');
const sensitive = args.includes('--sensitive');
const dir = args.find((a, i) => !a.startsWith('--') && !['--limit', '--skin'].includes(args[i - 1] ?? '')) ?? 'test-photos-hd';
const files = readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).slice(0, limit);
if (!files.length) { console.error(`No photos in ${dir}. Run photos-4-download-sharp.bat (npm run photos:hd) first.`); process.exit(1); }
if (!process.env.AI_SERVICE_KEY || !process.env.GEMINI_MODEL) { console.error('Set AI_SERVICE_KEY and GEMINI_MODEL in .env first.'); process.exit(1); }

// The service writes one JSON log line per request; hide those so the results stay readable.
const say = console.log.bind(console);
console.log = (...a: unknown[]) => { if (typeof a[0] === 'string' && a[0].startsWith('{"t":')) { const m = /"wellness":"(\w+)"/.exec(a[0]); const e = /"wellness_error":"([^"]*)"/.exec(a[0]); if (m) say(`  [wellness lines written by: ${m[1] === 'model' ? 'MODEL' : m[1] === 'partial' ? 'model + safe lines' : 'safe lines only'}${e ? ' | problem: ' + e[1] : ''}]`); return; } say(...a); };

const mime = (f: string) => (/\.png$/i.test(f) ? 'image/png' : /\.webp$/i.test(f) ? 'image/webp' : 'image/jpeg');
const env = { ...process.env, RATE_LIMIT_PER_MIN: '10000', REQUIRE_HTTPS: 'false' } as NodeJS.ProcessEnv;
const { server } = buildServer(env, {
  fetchImage: async (url: string) => {
    const name = decodeURIComponent(new URL(url).pathname.slice(1));
    return { imageBytes: new Uint8Array(readFileSync(`${dir}/${name}`)), mimeType: mime(name) as 'image/jpeg' };
  },
});
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/recommendations`;

const base = {
  age_range: 'age_25_34', skin_type: 'normal', concerns: [] as string[], sensitivity_level: 'rarely_sensitive',
  primary_goal: 'maintain', current_routine: 'multiple', reaction_history: 'none', reaction_details: null as string | null, monthly_budget: 'no_budget',
  product_interests: ['not_sure'], avoid_codes: [] as string[],
};
// Different customers, used in turn. The photo decides the scan result; the profile decides safety, budget and the match to the answers.
const SCENARIOS: { label: string; over: Record<string, unknown> }[] = [
  { label: 'oily skin', over: { skin_type: 'oily' } },
  { label: 'dry skin', over: { skin_type: 'dry' } },
  { label: 'combination, sensitive', over: { skin_type: 'combination', sensitivity_level: 'very_sensitive' } },
  { label: 'normal, wants dark spots gone (dark_spots)', over: { concerns: ['dark_spots'], primary_goal: 'even_tone' } },
  { label: 'oily, under 18', over: { skin_type: 'oily', age_range: 'under_18' } },
  { label: 'dry, avoids fragrance', over: { skin_type: 'dry', avoid_codes: ['fragrance'] } },
  { label: 'combination, budget under $20', over: { skin_type: 'combination', monthly_budget: 'under_20' } },
  { label: 'normal, 45 to 54, fine lines', over: { age_range: 'age_45_54', concerns: ['fine_lines'], primary_goal: 'reduce_fine_lines' } },
  { label: 'oily, 35 to 44, breakouts', over: { skin_type: 'oily', age_range: 'age_35_44', concerns: ['acne_breakouts'], primary_goal: 'reduce_breakouts' } },
  { label: 'dry, very sensitive, avoids retinol', over: { skin_type: 'dry', sensitivity_level: 'very_sensitive', avoid_codes: ['retinol'] } },
];
const scenarioFor = (i: number) => skin
  ? { label: `${skin}${sensitive ? ', sensitive' : ''} (same for all)`, over: { skin_type: skin, ...(sensitive ? { sensitivity_level: 'very_sensitive' } : {}) } }
  : SCENARIOS[i % SCENARIOS.length]!;
const rows: string[] = ['file,customer,status,seconds,photo_issues,scan_results,concerns,refer,products,unknown_count'];
let ok = 0;
console.log(`Folder ${dir}: ${files.length} photos. ${skin ? 'Same customer for all photos.' : `${SCENARIOS.length} different customers, used in turn.`}\n`);
for (const [n, f] of files.entries()) {
  const sc = scenarioFor(n);
  const profile = { ...base, ...sc.over };
  const t = Date.now();
  try {
    const r = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.AI_SERVICE_KEY}` },
      body: JSON.stringify({
        schema_version: '1.1', request_id: crypto.randomUUID(), market: 'US', currency: 'USD', profile,
        scan: { image_url: `https://photos.local.test/${encodeURIComponent(f)}` }, environment: null,
        limits: { max_products: 12, categories: ['cleansers', 'serums', 'moisturizers', 'sunscreens', 'exfoliants', 'eye_care'] },
      }),
    });
    const j: any = await r.json();
    const sec = ((Date.now() - t) / 1000).toFixed(1);
    if (r.status !== 200) { console.log(`${f}: HTTP ${r.status} ${j?.error?.code ?? ''} ${j?.error?.message ?? ''}`); rows.push(`${f},${sc.label},${r.status},${sec},,,,,`); continue; }
    ok++;
    const scan = (j.analysis.scan_results ?? []).filter((s: any) => s.level !== 'none').map((s: any) => `${s.code}:${s.level}${s.level === 'unknown' ? '' : `(${s.confidence})`}`);
    const unknown = (j.analysis.scan_results ?? []).filter((s: any) => s.level === 'unknown').length;
    const conc = j.analysis.concerns.filter((c: any) => c.source === 'photo').map((c: any) => `${c.code}:${c.level}`);
    const issues = j.analysis.photo_issues ?? [];
    console.log(`${f}  [${sc.label}]  (${sec}s, basis ${j.analysis.basis}, confidence ${j.confidence})`);
    console.log(`  photo problems : ${issues.join(', ') || 'none'}`);
    console.log(`  scan found     : ${scan.join('  ') || 'nothing flagged'}   (${unknown} could not be judged)`);
    console.log(`  concerns       : ${conc.join('  ') || 'none from the photo'}`);
    const picks = j.products.filter((p: any) => ['serums', 'exfoliants', 'eye_care'].includes(p.category)).map((p: any) => `${p.category}: ${p.brand} ${p.name}`.slice(0, 55) + ` $${p.price?.amount}`);
    console.log(`  see a dermatologist: ${j.safety.refer_to_professional}   products: ${j.products.length}`);
    console.log(`  treatment picks: ${picks.join(' | ') || 'none'}`);
    const rt = j.analysis.routine;
    if (rt) for (const [name, list] of [['morning', rt.morning], ['evening', rt.evening]] as const) console.log(`  ${name.padEnd(8)} routine: ${list.map((st: any) => `${st.order}. ${st.label} (${st.product_external_ids.length})`).join('  ->  ') || '-'}`);
    const w = j.analysis.wellness;
    if (w) {
      console.log(`  wellness       : ${w.intro}`);
      for (const n of w.notes) console.log(`    - ${n.note}\n      habit: ${n.habit}   (products: ${n.product_external_ids.length})`);
      for (const x of w.suggestions ?? []) console.log(`    * [${x.topic}] ${x.title}: ${x.text}   (products: ${x.product_external_ids.length})`);
    } else console.log('  wellness       : none (no concerns)');
    for (const p of j.products.filter((x: any) => x.wellness_tip).slice(0, 3)) console.log(`  tip for ${String(p.name).slice(0, 34).padEnd(34)}: ${p.wellness_tip}`);
    rows.push([f, sc.label.replace(/,/g, ';'), 200, sec, issues.join('|'), scan.join('|'), conc.join('|'), j.safety.refer_to_professional, j.products.length, unknown].join(','));
  } catch (e) { console.log(`${f}: ${(e as Error).message}`); rows.push(`${f},${sc.label.replace(/,/g, ';')},error,,,,,,`); }
}
server.close();
writeFileSync(`${dir}/api-results.csv`, rows.join('\n') + '\n');
console.log(`\n${ok} of ${files.length} photos answered. Saved ${dir}/api-results.csv`);
process.exit(0);
