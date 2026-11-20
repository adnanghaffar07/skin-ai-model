import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runAgent } from '../src/agent/run.ts';
import { validateAgentOutput, filterCards } from '../src/agent/safety.ts';
import { MockProvider } from '../src/providers/mock-provider.ts';
import { toRuleInputs } from '../src/questionnaire.ts';
import type { QuestionnaireAnswers } from '../src/questionnaire.ts';
import { ingest } from '../src/rag/chunk.ts';
import { HashEmbedder } from '../src/rag/embedder.ts';
import { MemoryStore } from '../src/rag/store.ts';
import type { KnowledgeDoc } from '../src/rag/types.ts';
import type { AiProvider } from '../src/providers/ai-provider.ts';
import type { ProductCard, ProductSource } from '../src/products/types.ts';

const docs = JSON.parse(readFileSync(new URL('../rag/content/sample-docs.json', import.meta.url), 'utf8')) as KnowledgeDoc[];
const answers: QuestionnaireAnswers = {
  age_range: '25_34', skin_type: 'oily', concerns: ['acne'], sensitivity: 'rarely', goal: 'breakouts',
  routine: 'cleanser_moisturizer', reactions: 'none', product_interests: ['not_sure'], scan_choice: 'yes',
};
const mapped = toRuleInputs(answers);
const img = { imageBytes: new Uint8Array(), mimeType: 'image/jpeg' as const };
const NOW = () => new Date('2026-11-19T12:00:00Z');

async function knowledge() {
  const s = new MemoryStore(new HashEmbedder());
  await s.add(ingest(docs, { allowSample: true }).chunks);
  return s;
}
const card = (need: string, over: Partial<ProductCard> = {}): ProductCard => ({
  need_code: need, name: `Product for ${need}`, brand: 'Examplederm', price: 15, currency: 'USD',
  image_url: 'https://cdn.examplederm.test/p.jpg', description: null, in_stock: true,
  source_url: 'https://shop.examplederm.test/p', source_domain: 'shop.examplederm.test',
  fetched_at: '2026-11-19T12:00:00.000Z', ingredients_verified: true, detected_ingredients: [], ...over,
});
const source = (make: (need: string) => ProductCard[]): ProductSource => ({
  name: 'mock', async find(n) { return { cards: make(n.item_code), rejected: [] }; },
});
const base = { questionnaire: mapped.questionnaire, mapper_notes: mapped.notes, market: 'US' as const };
const failing: AiProvider = { name: 'down', async analyze() { throw new Error('503'); } };
const spy = () => { let calls = 0; const p: AiProvider = { name: 'spy', async analyze() { calls++; return new MockProvider().analyze(); } }; return { p, calls: () => calls }; };

test('preview mode: no photo, valid output, citations from approved content', async () => {
  const out = await runAgent({ provider: new MockProvider(), knowledge: await knowledge(), now: NOW }, base);
  assert.equal(out.mode, 'preview');
  assert.equal(out.scan_provider, null);
  assert.deepEqual(validateAgentOutput(out), { ok: true });
  assert.ok(out.explanation.sources.length > 0);
  assert.match(out.explanation.text, /\[1\]/);
  assert.equal(out.generated_at, '2026-11-19T12:00:00.000Z');
  assert.match(out.disclaimer, /not medical diagnoses/);
});

test('scan mode with consent calls the provider', async () => {
  const s = spy();
  const out = await runAgent({ provider: s.p, now: NOW }, { ...base, scan: img, scan_consent: true });
  assert.equal(out.mode, 'scan');
  assert.equal(s.calls(), 1);
  assert.equal(out.scan_provider, 'spy');
});

test('a photo without consent is never sent to the provider', async () => {
  const s = spy();
  const out = await runAgent({ provider: s.p, now: NOW }, { ...base, scan: img, scan_consent: false });
  assert.equal(s.calls(), 0);
  assert.equal(out.mode, 'preview');
  assert.ok(out.diagnostics.notes.some((n) => /no scan consent/.test(n)));
});

test('provider failure degrades to questionnaire-only instead of failing', async () => {
  const out = await runAgent({ provider: failing, now: NOW }, { ...base, scan: img, scan_consent: true });
  assert.equal(out.status, 'degraded');
  assert.equal(out.mode, 'preview');
  assert.ok(out.diagnostics.errors.length > 0);
  assert.deepEqual(validateAgentOutput(out), { ok: true });
});

test('a valid model explanation is used; invented citations are rejected', async () => {
  const k = await knowledge();
  const good = await runAgent({ provider: new MockProvider(), knowledge: k, now: NOW, generate: async () => 'Niacinamide supports oily skin [1].' }, base);
  assert.equal(good.explanation.written_by, 'model');
  const bad = await runAgent({ provider: new MockProvider(), knowledge: k, now: NOW, generate: async () => 'Niacinamide is great [9].' }, base);
  assert.equal(bad.explanation.written_by, 'template');
  assert.ok(bad.diagnostics.notes.some((n) => /rejected/.test(n)));
});

test('model text that diagnoses or gives doses is rejected', async () => {
  const k = await knowledge();
  for (const text of ['You have acne [1].', 'Take a 50 mg dose [1].']) {
    const out = await runAgent({ provider: new MockProvider(), knowledge: k, now: NOW, generate: async () => text }, base);
    assert.equal(out.explanation.written_by, 'template', text);
  }
});

test('an explanation model that crashes falls back to the template', async () => {
  const out = await runAgent({ provider: new MockProvider(), now: NOW, generate: async () => { throw new Error('down'); } }, base);
  assert.equal(out.explanation.written_by, 'template');
  assert.equal(out.status, 'ok');
});

test('product source failure degrades but does not break the answer', async () => {
  const broken: ProductSource = { name: 'x', async find() { throw new Error('boom'); } };
  const out = await runAgent({ provider: new MockProvider(), productSource: broken, now: NOW }, base);
  assert.equal(out.status, 'degraded');
  assert.equal(out.products.length, 0);
  assert.deepEqual(validateAgentOutput(out), { ok: true });
});

test('post-check drops an unsafe card even if the source returned it', async () => {
  const q = toRuleInputs({ ...answers, reactions: 'known', reaction_details: 'niacinamide' });
  const src = source((n) => [card(n, { detected_ingredients: n === 'niacinamide_serum' ? ['niacinamide'] : [] }), card(n, { currency: 'CAD', name: 'wrong currency' })]);
  const out = await runAgent({ provider: new MockProvider(), productSource: src, now: NOW },
    { ...base, questionnaire: q.questionnaire, scan: img, scan_consent: true });
  const all = out.products.flatMap((p) => p.cards);
  assert.ok(all.length > 0);
  assert.ok(all.every((c) => !c.detected_ingredients.includes('niacinamide') && c.currency === 'USD'));
  assert.ok(out.diagnostics.rejected.some((r) => /post-check/.test(r.reason)));
});

test('filterCards rejects unverified ingredients when the customer has things to avoid', () => {
  const q = { ...mapped.questionnaire, age: 16 };
  const r = filterCards([card('x', { ingredients_verified: false })], q, 'US');
  assert.equal(r.kept.length, 0);
});

test('under 18: routine has no retinol or salicylic acid, with or without a photo', async () => {
  const young = toRuleInputs({ ...answers, age_range: 'under_18', concerns: ['acne', 'fine_lines'] });
  for (const withPhoto of [false, true]) {
    const out = await runAgent({ provider: new MockProvider(), now: NOW },
      { questionnaire: young.questionnaire, market: 'CA', ...(withPhoto ? { scan: img, scan_consent: true } : {}) });
    const codes = [...out.routine.am, ...out.routine.pm].map((s) => s.item_code);
    assert.ok(!codes.includes('retinol_serum') && !codes.includes('bha_serum'));
  }
});

test('output validator rejects malformed output', async () => {
  const out = await runAgent({ provider: new MockProvider(), now: NOW }, base);
  const broken = { ...out, products: [{ cards: [{ name: 'x' }] }] };
  assert.equal(validateAgentOutput(broken).ok, false);
  assert.equal(validateAgentOutput({ ...out, schema_version: '9' }).ok, false);
  assert.equal(validateAgentOutput(null).ok, false);
});
