# ai-layer

Isolated workspace for the Clara Skin AI layer. **Nothing in `src/`, `supabase/`,
`test/` or any other existing repo folder is changed by this work.** Everything
lives here until the team lead approves integration.

## Scope
- Face-scan analysis (cosmetic, visible signals only) via Gemini on Vertex AI (temporary baseline)
- Own small model for the scan, trained later (see `training/`)
- RAG over approved skincare content (see `rag/`)
- Rules-based safety/eligibility and AM/PM routine builder (rules live in code, not in the model)
- Standalone web test page (see `web-test/`)

## Not in scope
- Mobile/frontend UI, e-commerce UI
- Disease diagnosis, prescription medicines or dosing

## Layout
| Path | Purpose |
|---|---|
| `docs/DECISIONS.md` | Agreed decisions and open questions |
| `schemas/assessment.schema.json` | Draft output contract (v0.1) |
| `src/questionnaire.ts` | Maps the 10-question questionnaire to rule inputs |
| `src/agent/` | `runAgent`: the full workflow and final validated JSON. Demo: `npm run agent-demo` |
| `src/findings.ts` | Plain-language findings report for the customer |
| `src/products/` | Needs -> real product cards (page parser, safety checks, web source) |
| `docs/EXTENSION_POINTS.md` | Where future features plug in |
| `src/rag/`, `rag/` | RAG skeleton: chunking, retrieval, citations, eval, draft pgvector SQL |
| `src/gemini-hello.mjs` | One-off script to test a Gemini image call |
| `training/` | Dataset licence log, notebooks, evaluation (Kaggle/Colab) |
| `rag/` | Knowledge base ingestion and retrieval |
| `web-test/` | Internal test page (not product UI) |

## Status
Rules, questionnaire mapping, mock provider and pipeline work and are unit-tested and the RAG skeleton are unit-tested (`node --test tests/*.test.ts`).
Gemini provider is untested against the live API.
Not connected to the live database, storage or the NestJS app.
