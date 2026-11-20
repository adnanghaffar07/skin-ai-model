import { readFileSync } from 'node:fs';
import { runAgent } from './agent/run.ts';
import { MockProvider } from './providers/mock-provider.ts';
import { toRuleInputs } from './questionnaire.ts';
import { ingest } from './rag/chunk.ts';
import { HashEmbedder } from './rag/embedder.ts';
import { MemoryStore } from './rag/store.ts';
import type { KnowledgeDoc } from './rag/types.ts';

const docs = JSON.parse(readFileSync(new URL('../rag/content/sample-docs.json', import.meta.url), 'utf8')) as KnowledgeDoc[];
const knowledge = new MemoryStore(new HashEmbedder());
await knowledge.add(ingest(docs, { allowSample: true }).chunks);

const m = toRuleInputs({
  age_range: '25_34', skin_type: 'oily', concerns: ['acne', 'dark_spots'], sensitivity: 'rarely', goal: 'breakouts',
  routine: 'cleanser_moisturizer', reactions: 'none', product_interests: ['not_sure'], scan_choice: 'yes',
});
const out = await runAgent(
  { provider: new MockProvider(), knowledge },
  { questionnaire: m.questionnaire, mapper_notes: m.notes, market: 'US', scan: { imageBytes: new Uint8Array(), mimeType: 'image/jpeg' }, scan_consent: true },
);
console.log(JSON.stringify(out, null, 2));
