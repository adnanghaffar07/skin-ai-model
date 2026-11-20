# Decisions and open questions

## Agreed
- AI work only; existing backend behaviour is not changed without team-lead approval.
- Scan: paid Gemini on Vertex AI for speed (baseline); own small model later behind the same interface.
- Recommendations: generic product types/ingredients for now, each with a source. No store catalog link yet.
- Safety/eligibility rules enforced in code, outside the model.
- Cosmetic scope: no disease diagnosis wording, no prescription medicines or dosing.
- Disclaimer: "AI results are estimates, not medical diagnoses."

## Agent design (src/agent/)
- A fixed, auditable workflow, not an autonomous tool-calling loop: consent gate -> scan or questionnaire preview -> rules routine -> sources -> products -> explanation -> safety re-check -> validated JSON.
- A photo without consent is never sent to a provider. Scan failure degrades to questionnaire-only.
- The wording model (Gemini, or local Ollama e.g. qwen2.5:0.5b) is optional. Its text is rejected, and a template used, if it cites missing sources, diagnoses, names medicines or doses, or is too long.
- Product cards are re-checked after the source returns them (ingredients, currency, https, price).
- `diagnostics` in the output is internal: strip it before sending to the mobile client.
- An autonomous tool-calling loop can be added later behind the same output contract.

## Product recommendation (team-lead direction, 2026-11-19)
- Show the customer their findings, then recommend what they need from top brands in the US and Canada.
- Product name, price, image and details are read from brand/retailer pages BY CODE (`src/products/`), never written by the model.
- Search only proposes URLs. Pages must be on a team-maintained allow-list of "verified" domains (list needed from the team).
- Scope is cosmetic and over-the-counter only: prescription-only pages are rejected; no dosing beyond the product label.
- Every card carries source URL and fetch time. Currency must match the market (US=USD, CA=CAD).
- Safety rules apply to each real product's ingredient list; unreadable ingredients are rejected when the customer has anything to avoid.
- Future (not built): budget, weather/UV, company catalog database source.

## Questionnaire mapping (implemented in src/questionnaire.ts)
- Age range -> lower bound; "Under 18" -> 17.
- Sensitivity "very"/"sometimes" -> sensitive skin (max 1 active, no retinol/BHA/azelaic/vitamin C).
- Reaction "unknown cause", or known cause that cannot be matched to an ingredient -> treated as sensitive.
- Reaction text matched by keywords to ingredient codes (e.g. retinol, niacinamide); that ingredient is excluded.
- "No routine" -> starter routine, max 1 active.
- Product interests filter treatment items only; cleanser, moisturizer and SPF stay in the basic routine.
- Fine lines have no scan feature code: mapped to "texture" (approximation).
- Budget is ignored until items have prices.
- A confident scan result wins over a self-reported concern; self-report fills in when the scan is unsure.
- Questionnaire-only preview works without a photo and is labelled as such.

## Open (need team lead / team)
00. Allow-list of brand/retailer domains ("top brands in US and Canada"). Without it, no product is shown.
00b. Legal check: scraping brand sites (terms of service), showing brand product images, OTC/drug-style recommendations, face scans as biometric data (US state law, Canada).
0. Pregnancy/breastfeeding and medications are OUT OF SCOPE for now (team lead has not asked).
   The rule still exists and applies only if a "yes" answer is ever supplied. Known gap: a pregnant user
   could be shown retinol or salicylic acid. Revisit if the lead wants it.
0b. Under-18 policy: onboarding flow keeps them in; backend code blocks them from scans.
1. Exact Gemini model ID and price (pricing page lists 3.6/3.7 Flash; plan assumed 3.8 Flash). Price doubles 1 Jan 2027.
2. Google Cloud project, billing owner, budget alert, BAA need.
3. Web-search grounding: extra per-query cost; what "verified" means and who owns it.
4. Embedding model (bge-small vs MiniLM): test both on real questions.
5. Approved skincare content source for RAG.
6. Photo retention after analysis; guest scans in scope?
7. Storage read method (needs approval; touches existing storage layer).
8. Server-side vs on-device scan model.
