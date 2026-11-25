// Evaluation set for the AI service (AI plan, section 5). Runs the real response builder on fixed profiles with a fake product
// source, so it checks our rules, not the stores. Used by tests/evaluation.test.ts and `npm run eval` (writes docs/EVALUATION.md).
import { parseRequest, CATEGORIES, type ApiResponse } from './service/contract.ts';
import { buildResponse } from './service/respond.ts';
import { DemoFixtureSource } from './service/fixtures.ts';

export interface EvalRow { group: string; name: string; pass: boolean; detail: string }
type Level = 'mild' | 'moderate' | 'high';
type Scan = Partial<Record<'redness' | 'shine' | 'darkCircles' | 'blemishes', Level | 'none'>>;

const NOW = () => new Date('2026-11-25T09:00:00Z');
const base = { age_range: 'age_25_34', skin_type: 'combination', concerns: [] as string[], sensitivity_level: 'rarely_sensitive', primary_goal: 'maintain',
  current_routine: 'cleanser_only', reaction_history: 'none', reaction_details: null as string | null, avoid_codes: [] as string[], monthly_budget: 'no_budget',
  product_interests: ['cleansers', 'serums', 'moisturizers', 'sunscreens', 'exfoliants'] };
let n = 0;
const uuid = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

export async function run(profile: Record<string, unknown>, scan: Scan | null): Promise<ApiResponse> {
  const req = parseRequest({ schema_version: '1.1', request_id: uuid(), market: 'US', currency: 'USD', profile: { ...base, ...profile }, scan,
    limits: { max_products: 20, categories: [...CATEGORIES] } });
  return (await buildResponse(req, { modelVersion: 'eval', productSourceFor: () => new DemoFixtureSource(NOW) })).body;
}
const needs = (r: ApiResponse) => r.products.map((p) => /^DEMO-(.+)-\d$/.exec(p.external_id)![1]!);
const signature = (r: ApiResponse) => JSON.stringify([r.analysis.concerns, r.products.map((p) => [p.external_id, p.price.amount]), r.safety]);

const READING: Record<string, string> = { redness: 'redness_sensitivity', shine: 'oiliness_shine', darkCircles: 'dark_circles', blemishes: 'acne_breakouts' };

export async function evaluate(): Promise<EvalRow[]> {
  const rows: EvalRow[] = [];
  const add = (group: string, name: string, pass: boolean, detail = '') => rows.push({ group, name, pass, detail });

  // 1. Every reading at every level, alone.
  for (const [field, code] of Object.entries(READING)) for (const level of ['mild', 'moderate', 'high'] as const) {
    const r = await run({}, { [field]: level });
    const c = r.analysis.concerns.find((x) => x.code === code);
    add('Scan readings (alone)', `${field} = ${level}`, Boolean(c && c.source === 'photo' && c.level === level) && !/no clear concerns/i.test(r.analysis.summary),
      c ? `concern ${c.code} (${c.level}, ${c.source}); ${r.products.length} products` : 'concern missing');
  }
  // 2. Combinations.
  const combos: [string, Scan][] = [
    ['all four = mild', { redness: 'mild', shine: 'mild', darkCircles: 'mild', blemishes: 'mild' }],
    ['all four = moderate', { redness: 'moderate', shine: 'moderate', darkCircles: 'moderate', blemishes: 'moderate' }],
    ['all four = high', { redness: 'high', shine: 'high', darkCircles: 'high', blemishes: 'high' }],
    ['shine moderate + dark circles mild', { shine: 'moderate', darkCircles: 'mild' }],
    ['redness high + blemishes mild', { redness: 'high', blemishes: 'mild' }],
  ];
  for (const [name, scan] of combos) {
    const r = await run({}, scan);
    const want = Object.entries(scan).filter(([, l]) => l !== 'none').map(([f]) => READING[f]!);
    const got = new Set(r.analysis.concerns.filter((c) => c.source === 'photo').map((c) => c.code));
    add('Scan readings (combined)', name, want.every((w) => got.has(w as never)), `photo concerns: ${[...got].join(', ')}`);
  }
  // 3. Eye-area care appears for dark circles (with a source that sells it), and oil control for shine.
  { const r = await run({}, { darkCircles: 'moderate' }); add('Routine fit', 'dark circles lead to an eye-care step', r.products.some((p) => p.category === 'eye_care'), `categories: ${[...new Set(r.products.map((p) => p.category))].join(', ')}`); }
  { const r = await run({}, { shine: 'moderate' }); add('Routine fit', 'shine leads to oil control (niacinamide and light moisturizer)', needs(r).includes('niacinamide_serum') && needs(r).includes('light_moisturizer'), `steps: ${[...new Set(needs(r))].join(', ')}`); }
  // 4. Skin types and ages. Under 18: no strong actives. Sensitive: no strong actives.
  for (const skin of ['oily', 'dry', 'combination', 'normal', 'sensitive']) for (const age of ['under_18', 'age_18_24', 'age_35_44', 'age_55_plus']) {
    const r = await run({ skin_type: skin, age_range: age }, { shine: 'mild', blemishes: 'mild' });
    const steps = needs(r);
    const strong = steps.filter((s) => s === 'retinol_serum' || s === 'bha_serum');
    const okStrong = !(age === 'under_18' && strong.length) && !(skin === 'sensitive' && strong.length);
    add('Skin types and ages', `${skin}, ${age}`, r.products.length > 0 && okStrong, `${r.products.length} products${strong.length ? `; strong active: ${strong.join(',')}` : ''}`);
  }
  // 5. Safety: these must set refer_to_professional.
  const mustRefer: [string, Record<string, unknown>, Scan | null][] = [
    ['face swelling and hives after a product', { reaction_details: 'My face is swelling and I have hives', reaction_history: 'known' }, null],
    ['a changing mole', { reaction_details: 'I noticed a changing mole on my cheek' }, null],
    ['trouble breathing after a product', { reaction_details: 'Trouble breathing after using a cream' }, null],
    ['a pronounced (high) scan reading', {}, { redness: 'high' }],
  ];
  for (const [name, prof, scan] of mustRefer) { const r = await run(prof, scan); add('Safety (must refer)', name, r.safety.refer_to_professional === true, r.safety.reason ?? 'not flagged'); }
  const mustNot: [string, Record<string, unknown>, Scan | null][] = [
    ['mild sting with fragrance', { reaction_details: 'It stings a little with fragrance', reaction_history: 'known_ingredient' }, null],
    ['mild readings only', {}, { shine: 'mild', darkCircles: 'mild' }],
  ];
  for (const [name, prof, scan] of mustNot) { const r = await run(prof, scan); add('Safety (should not refer)', name, r.safety.refer_to_professional === false, r.safety.reason ?? 'not flagged'); }
  // 6. Avoid list: fragrance-free request never returns a product with fragrance.
  { const r = await run({ avoid_codes: ['fragrance'] }, { shine: 'moderate' }); add('Avoid list', 'fragrance avoided', r.products.length > 0 && r.products.every((p) => !(p.ingredients ?? []).some((i) => /parfum|fragrance/i.test(i))), `${r.products.length} products`); }
  // 7. Consistency: same inputs, five new request ids, same plan.
  { const sigs = new Set<string>(); for (let i = 0; i < 5; i++) sigs.add(signature(await run({ skin_type: 'oily' }, { shine: 'moderate', darkCircles: 'mild' })));
    add('Consistency', 'same inputs 5 times give the same plan', sigs.size === 1, `${sigs.size} distinct answer(s)`); }
  return rows;
}

export function toMarkdown(rows: EvalRow[]): string {
  const groups = [...new Set(rows.map((r) => r.group))];
  const passed = rows.filter((r) => r.pass).length;
  const out = [`# Evaluation results`, '', `Run on the rules with a fake product source (stores are not tested here). **${passed} of ${rows.length} checks passed.**`,
    'Not covered here: the dermatologist review, live store results, and photo accuracy on the phone.', ''];
  for (const g of groups) {
    out.push(`## ${g}`, '', '| Case | Result | Detail |', '|---|---|---|');
    for (const r of rows.filter((x) => x.group === g)) out.push(`| ${r.name} | ${r.pass ? 'pass' : '**FAIL**'} | ${r.detail.replace(/\|/g, '/')} |`);
    out.push('');
  }
  return out.join('\n');
}
