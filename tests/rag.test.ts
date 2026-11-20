import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chunkDoc, ingest } from '../src/rag/chunk.ts';
import { HashEmbedder } from '../src/rag/embedder.ts';
import { MemoryStore } from '../src/rag/store.ts';
import { attachSources, buildGroundedPrompt, verifyCitations } from '../src/rag/ground.ts';
import { evaluate } from '../src/rag/eval.ts';
import { buildRoutine } from '../src/rules/rules.ts';
import { SAMPLE_ASSESSMENT } from '../src/providers/mock-provider.ts';
import type { KnowledgeDoc } from '../src/rag/types.ts';

const load = <T>(p: string): T => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));
const docs = load<KnowledgeDoc[]>('../rag/content/sample-docs.json');
const qs = load<{ q: string; expected: string }[]>('../rag/eval/questions.json');
const base = { age: 28, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [] };

test('chunking splits long text with overlap and keeps labels within 160 chars', () => {
  const long: KnowledgeDoc = { ...docs[0], text: Array.from({ length: 300 }, (_, i) => `w${i}`).join(' ') };
  const chunks = chunkDoc(long, { maxWords: 100, overlapWords: 10 });
  assert.ok(chunks.length >= 3);
  assert.equal(chunks[0].content.split(' ').length, 100);
  assert.ok(chunks[1].content.startsWith('w90 '));
  assert.ok(chunks.every((c) => c.citation_label.length <= 160));
});

test('only approved docs are indexed, and sample docs need an explicit opt-in', () => {
  const mixed: KnowledgeDoc[] = [
    { ...docs[0], sample: false, status: 'draft', id: 'd' },
    { ...docs[0], sample: false, status: 'retired', id: 'r' },
    { ...docs[0], sample: false, status: 'approved', id: 'a' },
    { ...docs[1], id: 's' },
  ];
  const r = ingest(mixed);
  assert.deepEqual([...new Set(r.chunks.map((c) => c.doc_id))], ['a']);
  assert.equal(r.skipped.length, 3);
  assert.ok(ingest(mixed, { allowSample: true }).chunks.some((c) => c.doc_id === 's'));
});

test('retrieval finds the right doc and returns a citation label', async () => {
  const store = new MemoryStore(new HashEmbedder());
  await store.add(ingest(docs, { allowSample: true }).chunks);
  const hits = await store.search('what does niacinamide do for pores', 3);
  assert.equal(hits[0].chunk.doc_id, 'sample-niacinamide');
  assert.match(hits[0].chunk.citation_label, /Niacinamide/);
});

test('unrelated questions return nothing above the cutoff', async () => {
  const store = new MemoryStore(new HashEmbedder());
  await store.add(ingest(docs, { allowSample: true }).chunks);
  assert.equal((await store.search('best pizza topping in naples', 3, 0.3)).length, 0);
});

test('citation checker rejects missing and invented references', () => {
  assert.equal(verifyCitations('Niacinamide supports the barrier [1].', 2).ok, true);
  assert.equal(verifyCitations('Niacinamide supports the barrier.', 2).ok, false);
  assert.equal(verifyCitations('Claim [3].', 2).ok, false);
  assert.equal(verifyCitations('Claim [1].', 0).ok, false);
});

test('grounded prompt contains only the retrieved excerpts', async () => {
  const store = new MemoryStore(new HashEmbedder());
  await store.add(ingest(docs, { allowSample: true }).chunks);
  const hits = await store.search('sunscreen spf', 1);
  const p = buildGroundedPrompt(['Morning step: sunscreen'], hits);
  assert.match(p, /\[1\]/);
  assert.match(p, /Use ONLY/);
});

test('routine steps get a source; ineligible ingredients never get a source', async () => {
  const store = new MemoryStore(new HashEmbedder());
  await store.add(ingest(docs, { allowSample: true }).chunks);
  const routine = buildRoutine(SAMPLE_ASSESSMENT, { ...base, age: 16 });
  const cited = await attachSources(routine, store);
  const all = [...cited.am, ...cited.pm];
  assert.ok(all.some((s) => s.sources.length > 0));
  assert.ok(!all.some((s) => s.item_code === 'retinol_serum' || s.item_code === 'bha_serum'));
});

test('eval runs over the sample questions with the hash embedder', async () => {
  const r = await evaluate(new HashEmbedder(), docs, qs);
  assert.equal(r.questions, 10);
  assert.ok(r.recallAt3 >= 0.7, `recall@3 was ${r.recallAt3}; misses: ${r.misses.join(' | ')}`);
});
