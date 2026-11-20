# Backend integration proposal (DRAFT, text only)

Status: nothing in this document has been done. No existing file, migration or setting was changed.
Every step below that touches existing code needs team-lead approval first.

## 1. What the existing backend does today (read from the repo, branch `dev`)
- `scans.service.ts` `submit()`: verifies the uploaded photo, marks the scan `ready_for_analysis`, returns `analysis_available: false`. It does NOT create an `ai_jobs` row.
- `scans.service.ts` `result()`: returns a stub (`basis: 'not_ready'`, assessment/recommendations/routine all `null`, empty sources).
- `storage/`: `ObjectStorage` has `createSignedUpload`, `head`, `delete` only (no way to read the photo). The bound provider is `UnconfiguredStorage`, so photo routes answer 503 today.
- Database already has: `scan_sessions` (status enum includes `queued`, `processing`, `completed`, `retake_required`, `failed`), `scan_images`, `skin_assessments` (one per scan), `assessment_observations`, `ai_jobs` (`scan_id`, `job_type` vision/rag/explain, `status`, `attempt`), `ai_processing_records`, `knowledge_documents/chunks` (no vector column), `recommendation_sets/items`.
- `recommendation_items.product_id` and `variant_id` are foreign keys to the company's `products` and `product_variants`. Recommendations are stored as catalog products with a price and currency; `reason_codes`; `explanation` text (currently `explanation_status: 'not_implemented'`).
- The catalog already stores per-market prices (`product_prices`, currency + market), pictures (`product_media`), availability by country (`product_market_availability`) and ingredients (`product_ingredients`).

## 2. Decision needed first: where do product cards come from?
| | A. Company catalog (recommended) | B. Brand websites |
|---|---|---|
| Storage | Fits `recommendation_items` as is | Needs a new table (e.g. `ai_product_suggestions`); cannot use the FK'd table |
| Price, picture, stock | Already in the database, always current | Scraped, can go stale, layouts vary |
| Legal | Own data | Site terms, image rights, "verified" allow-list needed |
| AI layer change | New `ProductSource` over catalog tables (read-only) | Already built (`WebProductSource`), untested on real pages |
The AI layer supports both through the same `ProductSource` interface. They can also be combined (catalog first, web as extra).

## 3. Proposed approach: additive, switched off by default
A feature flag `AI_ENABLED=false` (default). With the flag off, behaviour is identical to today.

### Option 1 (preferred): separate worker process, no changes to the Nest app for analysis
- A small Node process (from `ai-layer/`) with its own database connection.
- Loop: pick one scan with status `ready_for_analysis` using `FOR UPDATE SKIP LOCKED`, create/advance an `ai_jobs` row, move the scan `queued -> processing -> completed | retake_required | failed`.
- Re-check consent before sending any photo to Google. Read the photo bytes in memory only (never log, never store in `provider_payload`).
- Run `runAgent` and write results (mapping in section 5).
- Stuck jobs: a `processing` job with an old `updated_at` is re-queued; give up after 3 attempts (`attempt` column exists).
- Needs: DB credentials for the worker, and a way to read photos (see 4.2).

### Option 2: run it inside the Nest app
Same logic as an `AiModule` imported in `app.module.ts` with a polling service. Fewer processes, but more existing files change and a heavy job shares the API's process.

## 4. Existing files that would change (each needs approval)
| # | File(s) | Change | Size | Risk |
|---|---|---|---|---|
| 4.1 | `src/scans/scans.service.ts`, `scans.repository.ts`, dto | `result()` reads the saved assessment, routine, recommendations and sources instead of the stub. Fields already exist in the response as nulls; shapes must match the current DTO exactly | small | Medium: mobile contract. Keep response shape identical; only fill values |
| 4.2 | `src/storage/object-storage.ts` + a real provider (e.g. `r2-storage.ts`), `storage.module.ts` | Add a read method (`getObject`) and bind a configured provider. Owned by the backend developer: photo upload is 503 until this exists | medium | Medium: touches the upload path |
| 4.3 | `src/scans/scans.service.ts` `submit()` (optional) | Create the `ai_jobs` row at submit instead of the worker discovering `ready_for_analysis` scans | tiny | Low, but changes submit behaviour |
| 4.4 | `src/recommendations/recommendations.service.ts` (optional) | Fill `explanation` from the AI explanation | small | Low |
| 4.5 | `src/app.module.ts` | Only for Option 2 | tiny | Low |
| 4.6 | `src/config/env.validation.ts` | New optional env vars (below) | tiny | Low |
Nothing else changes. No existing test should need editing; new tests are added.

## 5. Mapping the AI output to existing tables
- `skin_assessments`: `status='validated'`, `summary`, `limitations`, `schema_version='0.1'`, `model_version` (provider/model name), `prompt_version`. One row per scan (unique), so a retried job cannot double-write.
- `assessment_observations`: `feature_code`, `intensity` = severity, `score`, `confidence`, `evidence` = `model_observed` (or `unknown` when severity is unknown). Self-reported concerns are NOT stored here (the enum has no such value).
- `ai_processing_records`: `provider`, `model_version`, `prompt_version`, `schema_version`, `provider_payload` = the validated output with diagnostics but WITHOUT image data.
- `ai_jobs`: `status`, `attempt`. Failure reasons go into `provider_payload` (no error column exists today).
- `recommendation_sets/items`: with Option A catalog source: `basis='assessed'` (or `self_reported` for preview), `rule_version`, `market_code`, one item per product with price/currency from `product_prices`, `reason_codes`, `explanation`.
- `scan_sessions.status`: `ready_for_analysis -> queued -> processing -> completed`; unusable photo -> `retake_required`; provider failure after retries -> `failed` with `failure_code`.
- Answers: the stored questionnaire answers must be mapped to `QuestionnaireAnswers`. NOT yet checked against the seed migration (`20261028190100`); to do before building.

## 6. Migrations (all additive, none applied)
1. pgvector for RAG: draft in `rag/sql/001_pgvector.draft.sql`.
2. Optional: `ai_jobs` extra columns (`locked_at`, `error_code`, `run_after`). Can be skipped at first by using `updated_at` and the payload.
3. Only for web products: a table for AI product suggestions.
Supabase free plan: 500 MB limit, pauses after a week of inactivity.

## 7. New configuration (all optional, flag defaults off)
`AI_ENABLED`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`, `GEMINI_MODEL`, `GOOGLE_APPLICATION_CREDENTIALS` (path, outside the repo), `ALLOWED_PRODUCT_DOMAINS`, `TEXT_GENERATOR` (gemini | ollama | none), `OLLAMA_URL`.

## 8. Safety and privacy requirements
- Consent checked again in the worker before any photo leaves our system.
- Photo bytes only in memory; no logging of images or full model payloads.
- Provider adapters never receive a long-lived public image URL (backend doc rule).
- Photo retention: the current code keeps the image after submit while the spec says to avoid storing. Needs a decision (e.g. delete after analysis).
- `diagnostics` stripped from anything sent to the mobile client.
- Legal review: brand-site scraping, product images, OTC-style recommendations, face scans as biometric data (US states, Canada).

## 9. Testing plan
- Existing suite must stay green with the flag off.
- New: worker tests with the mock provider (success, invalid output, provider down, consent withdrawn, duplicate job, stuck job), mapping tests, `result()` contract test, and one end-to-end run against a local or branch database. No tests against the live database.

## 10. Rollback
Set `AI_ENABLED=false` (or stop the worker). Additive migrations can be dropped. `result()` falls back to the stub when no assessment exists.

## 11. Approvals needed from the team lead
1. Option 1 (separate worker) or Option 2 (in the app).
2. Product source: catalog (A), brand websites (B) or both.
3. Who builds the storage read path (4.2) and when.
4. Photo retention policy.
5. Whether `result()` may start returning AI data (4.1), keeping the response shape unchanged.
6. Legal review owner.
