// npm run recommend -- [options]
// Asks a RUNNING service for product recommendations and prints them in plain text. Start the service first (npm run service),
// or point it at Vercel with --url https://clara-ai-layer.vercel.app. The key comes from AI_SERVICE_KEY (your .env).
import { randomUUID } from 'node:crypto';

const HELP = `Usage: npm run recommend -- [options]

Customer answers
  --age 25_34            under_18, 18_24, 25_34, 35_44, 45_54, 55_plus      (default 25_34)
  --skin combination     oily, dry, combination, normal, sensitive           (default combination)
  --concerns a,b         acne_breakouts, dark_spots, dryness_dehydration, fine_lines, redness_sensitivity,
                         uneven_texture, oiliness_shine, dark_circles,
                         comedones, enlarged_pores, patchy_pigmentation       (default none)
  --sensitive            skin is often sensitive
  --reaction             had a reaction to a product recently
  --avoid fragrance      codes to avoid, comma separated (for example fragrance)
  --budget under_20      under_20, 20_50, no_budget                          (default no_budget)
  --interests a,b        cleansers, serums, moisturizers, sunscreens, eye_care, exfoliants (default all but exfoliants)
  --owned "name|category" a product they already own (category: cleansers, moisturizers, sunscreens...); can repeat

Scan readings (none, mild, moderate, high)
  --redness mild  --shine high  --dark-circles high  --blemishes moderate
  --sunglasses           the photo showed eyes covered (dark circles will be ignored)

Weather (all optional; with only --country the AI works out the season there from today's date)
  --country US           two-letter code: US, CA, AU, SG ...
  --season winter        summer, winter, spring, autumn (beats the country's season)
  --temp 31  --humidity 70  --uv 9   real readings (beat the season)

Other
  --url http://127.0.0.1:8787   service address (default local; env RECOMMEND_URL)
  --json                        print the raw answer instead
  --help
Examples:
  npm run recommend -- --skin oily --shine high --dark-circles mild --avoid fragrance
  npm run recommend -- --skin normal --country AU        (Australia: summer in December)`;

const args = process.argv.slice(2);
if (args.includes('--help') || args.includes('-h')) { console.log(HELP); process.exit(0); }
const flag = (n: string) => args.includes(`--${n}`);
const val = (n: string): string | undefined => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1]!.startsWith('--') ? args[i + 1] : undefined; };
const vals = (n: string): string[] => args.flatMap((a, i) => (a === `--${n}` && args[i + 1] ? [args[i + 1]!] : []));
const list = (n: string): string[] | undefined => val(n)?.split(',').map((s) => s.trim()).filter(Boolean);

const key = process.env.AI_SERVICE_KEY ?? '';
if (!key || /[<>]/.test(key)) { console.log('AI_SERVICE_KEY is empty. Put it in .env, or set it for this window first.'); process.exit(2); }
const base = (val('url') ?? process.env.RECOMMEND_URL ?? 'http://127.0.0.1:8787').replace(/\/$/, '');

const LEVELS = ['none', 'mild', 'moderate', 'high'];
const scan: Record<string, unknown> = {};
for (const [f, k] of [['redness', 'redness'], ['shine', 'shine'], ['dark-circles', 'darkCircles'], ['blemishes', 'blemishes']] as const) {
  const v = val(f);
  if (v) { if (!LEVELS.includes(v)) { console.log(`--${f} must be one of ${LEVELS.join(', ')}`); process.exit(2); } scan[k] = v; }
}
if (flag('sunglasses')) scan.photo_issues = ['eyes_covered'];

const env: Record<string, unknown> = {};
if (val('country')) env.country = val('country');
if (val('season')) env.season = val('season');
for (const [f, k] of [['temp', 'temperature_c'], ['humidity', 'humidity_pct'], ['uv', 'uv_index']] as const) { const v = val(f); if (v !== undefined) env[k] = Number(v); }

const body = {
  schema_version: '1.1', request_id: randomUUID(), market: 'US', currency: 'USD',
  profile: {
    age_range: val('age') ?? '25_34', skin_type: val('skin') ?? 'combination', concerns: list('concerns') ?? [],
    sensitivity_level: flag('sensitive') ? 'very_sensitive' : 'rarely_sensitive', primary_goal: 'maintain',
    current_routine: 'cleanser_only', reaction_history: flag('reaction') ? 'knows_ingredient' : 'none', reaction_details: null,
    avoid_codes: list('avoid') ?? [], monthly_budget: val('budget') ?? 'no_budget',
    product_interests: list('interests') ?? ['cleansers', 'serums', 'moisturizers', 'sunscreens', 'eye_care'],
    owned_products: vals('owned').map((o) => { const [name, category] = o.split('|'); return { name: name!.trim(), category: category?.trim() || null, brand: null, catalogue_product_id: null }; }),
  },
  scan: Object.keys(scan).length ? scan : null,
  ...(Object.keys(env).length ? { environment: env } : {}),
  limits: { max_products: 12, categories: ['cleansers', 'serums', 'moisturizers', 'sunscreens', 'exfoliants', 'eye_care'] },
};
if (/^\d\d_/.test(body.profile.age_range)) body.profile.age_range = `age_${body.profile.age_range}`;

const t0 = Date.now();
let r: Response;
try { r = await fetch(`${base}/v1/recommendations`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify(body) }); }
catch { console.log(`Could not reach ${base}. Is the service running? (npm run service)`); process.exit(1); }
const j: any = await r.json().catch(() => null);
const secs = ((Date.now() - t0) / 1000).toFixed(1);
if (flag('json')) { console.log(JSON.stringify(j, null, 2)); process.exit(r.ok ? 0 : 1); }
if (!r.ok || !j) { console.log(`Error ${r.status}: ${j?.code ?? ''} ${j?.message ?? ''}`.trim()); process.exit(1); }

const line = '-'.repeat(78);
console.log(`\nAnswer in ${secs} s  |  confidence: ${j.confidence}  |  ${j.products.length} products\n${j.summary}`);
if (j.analysis.environment) { const e = j.analysis.environment; console.log(`Weather used: ${e.season}, ${e.heat}, ${e.air} air, UV ${e.uv}  (${e.basis === 'sent_by_app' ? 'sent by the app' : 'worked out from country and date'})`); }
if (j.analysis.concerns.length) console.log('\nConcerns: ' + j.analysis.concerns.map((c: any) => `${c.code} (${c.level}, ${c.source})`).join(', '));
if (j.safety.refer_to_professional) console.log(`\n!! SEE A PROFESSIONAL: ${j.safety.reason}`);
for (const l of j.limitations) console.log(`Note: ${l}`);
let cat = '';
for (const p of j.products) {
  if (p.category !== cat) { cat = p.category; console.log(`\n== ${cat.toUpperCase()} ${'='.repeat(Math.max(0, 70 - cat.length))}`); }
  console.log(`${line}\n${p.brand} - ${p.name}   $${p.price.amount}   ${p.in_stock ? 'in stock' : 'OUT OF STOCK'}   (${p.retailer.name})`);
  console.log(`  Why: ${p.reason}`);
  console.log(`  Use: ${p.routine.periods.join(' + ')}, ${p.routine.frequency.replace(/_/g, ' ')}`);
  const flags = p.ingredient_flags.length ? p.ingredient_flags.join(', ') : 'none';
  console.log(`  Flags: ${flags} (${p.ingredient_flags_basis === 'ingredient_list' ? 'from full ingredient list' : 'from name and description only'})`);
  for (const c of p.person_cautions) console.log(`  Caution: ${c}`);
  console.log(`  Link: ${p.url}`);
}
console.log(line);
