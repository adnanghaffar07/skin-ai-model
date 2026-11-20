// Real scan with Gemini on one photo, then the full agent (findings + routine). Mock knowledge only.
// Usage: npm run scan-demo -- test.jpg [--products]
// --products also searches brand websites for real products (costs extra search queries).
import { readFileSync } from 'node:fs';
import { runAgent } from './agent/run.ts';
import { GeminiProvider } from './providers/gemini-provider.ts';
import { authFromEnv } from './providers/gemini-client.ts';
import { toRuleInputs } from './questionnaire.ts';
import { WebProductSource } from './products/web-source.ts';
import { liveWebDeps } from './products/live-deps.ts';
import { DEFAULT_DOMAINS } from './products/domains.ts';
import { CURATED_PRODUCTS } from './products/curated.ts';

const path = process.argv[2];
const model = process.env.GEMINI_MODEL;
if (!path || !model) { console.error('Usage: npm run scan-demo -- photo.jpg  (and set GEMINI_MODEL in .env)'); process.exit(1); }
const mimeType = path.endsWith('.png') ? 'image/png' : path.endsWith('.webp') ? 'image/webp' : 'image/jpeg';

const m = toRuleInputs({
  age_range: '25_34', skin_type: 'combination', concerns: ['dark_spots'], sensitivity: 'rarely', goal: 'even_tone',
  routine: 'cleanser_moisturizer', reactions: 'none', product_interests: ['not_sure'], scan_choice: 'yes',
});
const allowedDomains = process.env.ALLOWED_DOMAINS?.split(',').map((d) => d.trim()).filter(Boolean) ?? DEFAULT_DOMAINS;
const auth = { ...authFromEnv(), model };
const productSource = process.argv.includes('--products')
  ? new WebProductSource(liveWebDeps(auth), { allowedDomains, curated: CURATED_PRODUCTS, questionnaire: m.questionnaire })
  : undefined;
const t0 = Date.now();
const out = await runAgent(
  { provider: new GeminiProvider(auth), productSource },
  { questionnaire: m.questionnaire, mapper_notes: m.notes, market: 'US',
    scan: { imageBytes: new Uint8Array(readFileSync(path)), mimeType }, scan_consent: true },
);
console.log(JSON.stringify({ status: out.status, scan_provider: out.scan_provider, findings: out.findings, routine: out.routine, explanation: out.explanation, products: out.products, diagnostics: out.diagnostics }, null, 2));
console.error(`(done in ${((Date.now() - t0) / 1000).toFixed(1)}s)`);
process.exit();
