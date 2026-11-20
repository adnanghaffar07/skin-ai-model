// Full model comparison: same photos, same answers, every step, interleaved so both models see similar load.
// Usage: npm run benchmark -- test.jpg[,photo2.jpg] [--models=a,b] [--runs=2] [--skip-products] [--out=benchmark-results.json]
// Steps per run: scan (time, tokens, valid JSON), findings, routine, product search + page details, wording.
// Writes a JSON file with NO key inside. Use your own or test photos only. Costs real money (small).
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { runAgent } from './agent/run.ts';
import { geminiTextGenerator, type TextGenerator } from './agent/generators.ts';
import { explanationIsSafe } from './agent/safety.ts';
import { GeminiProvider } from './providers/gemini-provider.ts';
import { MockProvider } from './providers/mock-provider.ts';
import type { AiProvider } from './providers/ai-provider.ts';
import { authFromEnv, withTimeout } from './providers/gemini-client.ts';
import { WebProductSource } from './products/web-source.ts';
import { liveWebDeps, newSearchStats } from './products/live-deps.ts';
import type { FindResult, Market, ProductNeed, ProductSource } from './products/types.ts';
import { toRuleInputs } from './questionnaire.ts';
import type { ScanInput } from './types.ts';

const args = process.argv.slice(2);
const flag = (name: string) => args.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const mock = args.includes('--mock');
const skipProducts = args.includes('--skip-products') || mock;
const photos = (args.find((a) => !a.startsWith('--')) ?? '').split(',').filter(Boolean);
const models = (flag('models') ?? 'gemini-3.1-flash-lite,gemini-3.6-flash').split(',').map((m) => m.trim());
const runs = Number(flag('runs') ?? 2);
const outFile = flag('out') ?? 'benchmark-results.json';
if (!photos.length && !mock) { console.error('Usage: npm run benchmark -- test.jpg[,photo2.jpg] [--models=a,b] [--runs=2] [--skip-products]'); process.exit(1); }

const mimeOf = (p: string): ScanInput['mimeType'] => (p.endsWith('.png') ? 'image/png' : p.endsWith('.webp') ? 'image/webp' : 'image/jpeg');
const DEFAULT_DOMAINS = ['cerave.com', 'cerave.ca', 'laroche-posay.us', 'laroche-posay.ca', 'neutrogena.com', 'neutrogena.ca',
  'cetaphil.com', 'cetaphil.ca', 'theordinary.com', 'paulaschoice.com', 'paulaschoice.ca', 'vanicream.com', 'eltamd.com', 'aveeno.com', 'aveeno.ca'];
const allowedDomains = process.env.ALLOWED_DOMAINS?.split(',').map((d) => d.trim()).filter(Boolean) ?? DEFAULT_DOMAINS;
const market: Market = 'US';
const m = toRuleInputs({
  age_range: '25_34', skin_type: 'combination', concerns: ['dark_spots'], sensitivity: 'rarely', goal: 'even_tone',
  routine: 'cleanser_moisturizer', reactions: 'none', product_interests: ['not_sure'], scan_choice: 'yes',
});
// Words we do not want in customer-facing text (jargon, or claims like "healthy skin").
const FLAG_WORDS = /\b(healthy|pathology|erythema|ephelid\w*|lesion\w*|dermatitis|rosacea|melasma|comedon\w*|hyperpigment\w*|disease)\b/i;

// ---- timing wrappers (explicit fields: Node type-stripping has no parameter properties) ----
class TimedProvider implements AiProvider {
  readonly name: string;
  ms = 0; calls = 0; error: string | null = null; usage: unknown = null;
  private readonly inner: AiProvider & { lastUsage?: unknown };
  constructor(inner: AiProvider & { lastUsage?: unknown }) { this.inner = inner; this.name = inner.name; }
  async analyze(input: ScanInput): Promise<unknown> {
    const t0 = Date.now(); this.calls++;
    try { return await withTimeout(this.inner.analyze(input), 120000, this.name); }
    catch (e) { this.error = String((e as Error).message).slice(0, 200); throw e; }
    finally { this.ms += Date.now() - t0; this.usage = this.inner.lastUsage ?? null; }
  }
}
class TimedSource implements ProductSource {
  readonly name: string;
  ms = 0;
  private readonly inner: ProductSource;
  constructor(inner: ProductSource) { this.inner = inner; this.name = inner.name; }
  async find(need: ProductNeed, mk: Market): Promise<FindResult> {
    const t0 = Date.now();
    try { return await this.inner.find(need, mk); } finally { this.ms += Date.now() - t0; }
  }
}
const timedGenerator = (inner: TextGenerator) => {
  const state = { ms: 0, calls: 0, error: null as string | null };
  const fn: TextGenerator = async (prompt) => {
    const t0 = Date.now(); state.calls++;
    try { return await withTimeout(inner(prompt), 60000, 'wording'); }
    catch (e) { state.error = String((e as Error).message).slice(0, 200); throw e; }
    finally { state.ms += Date.now() - t0; }
  };
  return { fn, state };
};

async function oneRun(model: string, photoPath: string, run: number) {
  const auth = { ...authFromEnv(), model };
  const provider = new TimedProvider(mock ? new MockProvider() : new GeminiProvider(auth));
  const stats = newSearchStats();
  const source = skipProducts ? undefined
    : new TimedSource(new WebProductSource(liveWebDeps(auth, stats), { allowedDomains, questionnaire: m.questionnaire }));
  const gen = mock ? undefined : timedGenerator(geminiTextGenerator(auth));
  const imageBytes = photoPath ? new Uint8Array(readFileSync(photoPath)) : new Uint8Array();
  const t0 = Date.now();
  let out;
  let fatal: string | null = null;
  try {
    out = await runAgent(
      { provider, productSource: source, generate: gen?.fn },
      { questionnaire: m.questionnaire, mapper_notes: m.notes, market,
        scan: { imageBytes, mimeType: mimeOf(photoPath) }, scan_consent: true },
    );
  } catch (e) { fatal = String((e as Error).message).slice(0, 200); }
  const total_ms = Date.now() - t0;
  if (!out) return { model, photo: basename(photoPath), run, fatal, total_ms };

  const notes = out.findings.findings.map((f) => f.explanation);
  const rejected = out.diagnostics.rejected.map((r) => `${r.need_code}: ${r.reason}`.slice(0, 200));
  return {
    model, photo: basename(photoPath), run, total_ms, status: out.status, scan_provider: out.scan_provider,
    scan: { ms: provider.ms, calls: provider.calls, error: provider.error, usage: provider.usage },
    findings: {
      headline: out.findings.headline,
      items: out.findings.findings.map((f) => ({ feature: f.feature, level: f.level, confidence: f.confidence_word, note: f.explanation })),
      not_assessed: out.findings.not_assessed,
      derm_suggested: out.findings.dermatologist_note.suggested,
      wording_flags: notes.filter((n) => FLAG_WORDS.test(n)).length,
      unsafe_notes: notes.filter((n) => !explanationIsSafe(n)).length,
    },
    routine: {
      am: out.routine.am.map((s) => s.item_code), pm: out.routine.pm.map((s) => s.item_code),
      excluded: out.routine.excluded.map((e) => `${e.item_code} (${e.reason})`),
    },
    products: skipProducts ? null : {
      ms: source?.ms ?? 0, search: stats,
      needs: out.products.map((p) => ({
        need: p.need.item_code,
        cards: p.cards.map((c) => ({
          name: c.name, brand: c.brand, price: c.price, currency: c.currency, image_url: c.image_url, source_url: c.source_url,
          in_stock: c.in_stock, ingredients_verified: c.ingredients_verified, has_description: Boolean(c.description),
        })),
      })),
      rejected,
      quota_errors: rejected.filter((r) => /429|quota|RESOURCE_EXHAUSTED/i.test(r)).length,
    },
    wording: { written_by: out.explanation.written_by, ms: gen?.state.ms ?? 0, calls: gen?.state.calls ?? 0, error: gen?.state.error ?? null, text: out.explanation.text },
    fatal,
  };
}

const results: Awaited<ReturnType<typeof oneRun>>[] = [];
const photoList = photos.length ? photos : [''];
for (const photo of photoList) {
  for (let run = 1; run <= runs; run++) {
    for (const model of models) { // interleaved: A, B, A, B so load changes hit both
      process.stderr.write(`${basename(photo) || 'mock'} run ${run}/${runs} ${model}... `);
      const r = await oneRun(model, photo, run);
      results.push(r);
      process.stderr.write(`${((r.total_ms ?? 0) / 1000).toFixed(1)}s${r.fatal ? ' FATAL ' + r.fatal : ''}\n`);
    }
  }
}

writeFileSync(outFile, JSON.stringify({
  meta: { date: new Date().toISOString(), models, runs, photos: photoList.map((p) => basename(p)), market, allowedDomains, skipProducts, mock },
  results,
}, null, 2));

console.log(`\nSaved ${outFile}`);
for (const model of models) {
  const rs = results.filter((r) => r.model === model);
  const ok = rs.filter((r) => 'scan' in r && !r.scan.error);
  const avg = (xs: number[]) => (xs.length ? (xs.reduce((a, b) => a + b, 0) / xs.length / 1000).toFixed(1) + 's' : 'n/a');
  const cards = rs.reduce((n, r) => n + ('products' in r && r.products ? r.products.needs.reduce((k, x) => k + x.cards.length, 0) : 0), 0);
  console.log(`${model}: scan ok ${ok.length}/${rs.length}, avg scan ${avg(ok.map((r) => ('scan' in r ? r.scan.ms : 0)))}, avg total ${avg(rs.map((r) => r.total_ms ?? 0))}, product cards ${cards}`);
}
process.exit();
