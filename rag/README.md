# rag

Retrieval skeleton. Code is in `src/rag/`; content, eval questions and draft SQL are here.

| Path | What |
|---|---|
| `content/sample-docs.json` | **SAMPLE placeholder text, not approved guidance.** Never indexed unless `allowSample: true` |
| `eval/questions.json` | 10 test questions with the expected document |
| `sql/001_pgvector.draft.sql` | pgvector + HNSW + `match_knowledge_chunks()`. **Not applied**, not in `supabase/migrations/` |
| `../src/rag/chunk.ts` | Chunking and ingestion (approved docs only) |
| `../src/rag/embedder.ts` | `Embedder` interface, offline `HashEmbedder` (tests), `TransformersEmbedder` (bge-small / MiniLM, untested) |
| `../src/rag/store.ts` | In-memory cosine search with a minimum-score cutoff |
| `../src/rag/ground.ts` | Grounded prompt, citation checker, per-step sources for the routine |
| `../src/rag/eval.ts` | recall@3 and MRR. `npm run rag:eval -- Xenova/bge-small-en-v1.5` |

## Status
- Works and is unit-tested with the offline hash embedder.
- The perfect eval score on sample text means little: the questions and docs share words. Real quality needs real content and a real embedding model.
- Real models need: `npm install @huggingface/transformers` and a model download from Hugging Face (not yet done).
- Blocked on: approved skincare content.
