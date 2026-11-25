# Clara AI service (contract v1.1)

Implements `POST /v1/recommendations` from "Clara AI Service - What We Need From the AI Developer".
Code: `src/service/`. Tests: `tests/service-*.test.ts` (run `npm test`). Examples: `docs/examples/`.

## Run it (localhost demo)
1. In `.env` set `AI_SERVICE_KEY` (32+ random characters), `GEMINI_API_KEY`, `GEMINI_MODEL`
   (optional `GEMINI_BACKUP_MODEL`).
2. `npm run service` (listens on 127.0.0.1:8787).
3. Demo link for the Clara developer: `cloudflared tunnel --url http://localhost:8787`
   Send the printed `https://...trycloudflare.com` URL and `AI_SERVICE_KEY` privately (not in chat or email).
   The link changes every time the tunnel restarts. Computer must stay on.

`DEMO_FIXTURES=true` serves FAKE products (for showing the flow when store search is not available). Never use it for real results.

## What the service does per request
1. Check HTTPS (proxy header), key, rate limit, JSON, contract fields. Same `request_id` = same cached answer.
2. Map profile codes to our rules. Photo: none, phone findings (Option 1) or signed photo link (Option 2).
3. Build the analysis (every concern marked `questionnaire` or `photo`) and the safety flag.
4. Search real store pages (Gemini + Google Search for links; code reads price, image, ingredients), re-check safety in code.
5. Pick 2-3 options per step at different prices, best fit first; apply budget, avoid list, categories, max_products.
6. Hard time budget (25 s default). If the photo or model is too slow, answer from the questionnaire. If no verified products, return 502 `UPSTREAM_SEARCH_FAILED` so Clara uses its own picks.

## Environment
| Name | Default | Meaning |
|---|---|---|
| AI_SERVICE_KEY | required | Bearer key Clara sends |
| PORT | 8787 | Local port |
| GEMINI_API_KEY / GEMINI_MODEL | | Scan and product search model |
| GEMINI_BACKUP_MODEL | none | Used if the first model fails or takes over 9 s (MODEL_TRY_MS) |
| SERVICE_BUDGET_MS | 25000 | Whole-request limit (Clara times out at 30 s) |
| RATE_LIMIT_PER_MIN | 60 | Requests per minute, then 429 + Retry-After |
| CLARA_MARKUP | 0.085 | Only used to leave budget room. Never added to prices |
| ALLOWED_DOMAINS | draft brand list | Store/brand sites we may read prices from |
| ALLOWED_IMAGE_HOSTS | any https | Hosts the photo link may point to |
| PRODUCT_CACHE_HOURS | 6 | Store results reused (contract: over 24 h is stale) |
| REQUIRE_HTTPS | true | Non-local calls need `X-Forwarded-Proto: https` |

## Known gaps (see the hand-over list)
- Live store search not yet tested: Google Search grounding returned 429 (quota) on the current key.
- `external_id`: the store SKU when the page has one, else a stable hash of the page address (not a real store id).
- `how_to_use` and `cautions` are null (not read from pages yet). `compare_at_price` is always null.
- Dark circles and oiliness are not contract concern codes, so they are not listed as concerns. Eye care products are not offered (no category).
- Product names come from the store as listed; only descriptions are filtered for medical claims.

## Additions (Nov 2026)
See `API_ADDITIONS.md`: `ingredient_flags`, `POST /v1/product-check`, owned_products format, 10-minute cache, diary sample.
