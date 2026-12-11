// Checks the eye cream path: a customer whose phone scan shows dark circles. No photo is read; only the stores and the model for wellness lines are used.
// Usage: npm run eye:try      Shows the answer with eye_care requested, and again with eye_care left out.
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { buildServer } from './service/app.ts';

if (!process.env.AI_SERVICE_KEY || !process.env.GEMINI_MODEL) { console.error('Set AI_SERVICE_KEY and GEMINI_MODEL in .env first.'); process.exit(1); }
const say = console.log.bind(console);
console.log = (...a: unknown[]) => { if (typeof a[0] === 'string' && a[0].startsWith('{"t":')) return; say(...a); };
const env = { ...process.env, RATE_LIMIT_PER_MIN: '10000', REQUIRE_HTTPS: 'false' } as NodeJS.ProcessEnv;
const { server } = buildServer(env);
await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/recommendations`;
const ALL = ['cleansers', 'serums', 'moisturizers', 'sunscreens', 'exfoliants', 'eye_care'];
const call = async (categories: string[], answers = false) => {
  const res = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.AI_SERVICE_KEY}` },
    body: JSON.stringify({
      schema_version: '1.1', request_id: randomUUID(), market: 'US', currency: 'USD',
      profile: { age_range: 'age_25_34', skin_type: 'normal', concerns: answers ? ['dark_circles'] : [], sensitivity_level: 'rarely_sensitive', primary_goal: 'maintain', current_routine: 'multiple', reaction_history: 'none', reaction_details: null, monthly_budget: 'no_budget', product_interests: ['not_sure'], avoid_codes: [] },
      scan: answers ? null : { kind: 'findings', darkCircles: 'moderate' },
      limits: { max_products: 12, categories },
    }),
  });
  return { status: res.status, j: (await res.json()) as any };
};
for (const [label, cats, answers] of [['WITH eye_care (phone scan shows dark circles)', ALL, false], ['WITHOUT eye_care', ALL.filter((c) => c !== 'eye_care'), false], ['WITH eye_care (customer says dark circles is a concern, no scan)', ALL, true]] as const) {
  const { status, j } = await call([...cats], answers);
  say(`\n=== ${label} (HTTP ${status}) ===`);
  if (status !== 200) { say(j?.error?.code, j?.error?.message); continue; }
  say('concerns      :', j.analysis.concerns.map((c: any) => `${c.code}:${c.level}`).join(', ') || 'none');
  const eye = j.products.filter((p: any) => p.category === 'eye_care');
  say('eye cream     :', eye.length ? eye.map((p: any) => `${p.brand} ${p.name} $${p.price?.amount}${p.in_stock ? '' : ' (out of stock)'} [${p.retailer?.domain}] flags:${(p.ingredient_flags ?? []).join('/') || '-'}`).join(' | ') : 'none');
  say('limitations   :', (j.limitations ?? []).filter((l: string) => /eye/i.test(l)).join(' | ') || '(no eye cream line)');
  const n = j.analysis.wellness?.notes?.find((x: any) => x.concern_code === 'dark_circles');
  say('dark_circles note:', n ? `${n.note}  | habit: ${n.habit} | linked products: ${n.product_external_ids.length}` : 'none');
  for (const s of j.analysis.wellness?.suggestions ?? []) say(`  * [${s.topic}] ${s.title}: ${s.text} (products: ${s.product_external_ids.length})`);
}
server.close();
