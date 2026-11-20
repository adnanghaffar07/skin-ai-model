import { readFileSync } from 'node:fs';
import type { KnowledgeDoc } from './types.ts';
import { ingest } from './chunk.ts';
import { HashEmbedder, TransformersEmbedder } from './embedder.ts';
import type { Embedder } from './embedder.ts';
import { MemoryStore } from './store.ts';

const read = <T>(p: string): T => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'));

export interface EvalResult { embedder: string; questions: number; recallAt3: number; mrr: number; misses: string[] }

/** recall@3 and mean reciprocal rank of the expected document over the test questions. */
export async function evaluate(embedder: Embedder, docs: KnowledgeDoc[], qs: { q: string; expected: string }[]): Promise<EvalResult> {
  const store = new MemoryStore(embedder);
  await store.add(ingest(docs, { allowSample: true }).chunks);
  let hit3 = 0, rr = 0;
  const misses: string[] = [];
  for (const { q, expected } of qs) {
    const hits = await store.search(q, 10, 0);
    const rank = hits.findIndex((h) => h.chunk.doc_id === expected);
    if (rank >= 0 && rank < 3) hit3++; else misses.push(q);
    if (rank >= 0) rr += 1 / (rank + 1);
  }
  return { embedder: embedder.name, questions: qs.length, recallAt3: hit3 / qs.length, mrr: Number((rr / qs.length).toFixed(3)), misses };
}

// Run: node src/rag/eval.ts [hash | Xenova/bge-small-en-v1.5 | Xenova/all-MiniLM-L6-v2] [questions file, default eval/questions.json]
if (process.argv[1] && process.argv[1].endsWith('eval.ts')) {
  const arg = process.argv[2] ?? 'hash';
  const emb = arg === 'hash' ? new HashEmbedder() : new TransformersEmbedder(arg);
  const docs = read<KnowledgeDoc[]>('../../rag/content/sample-docs.json');
  const qs = read<{ q: string; expected: string }[]>(`../../rag/eval/${process.argv[3] ?? 'questions.json'}`);
  console.log(JSON.stringify(await evaluate(emb, docs, qs), null, 2));
  console.log('NOTE: scores use SAMPLE content only. They show the pipeline works, not real quality.');
}
