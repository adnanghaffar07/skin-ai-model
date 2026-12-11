# Clara AI service: what the app and backend must do (changes since contract 1.1)

For the developer who implements the client side. Everything here is additive: old requests keep working and nothing was removed or renamed.
Base URL: https://clara-ai-layer.vercel.app  |  Header on every call: `Authorization: Bearer <AI_SERVICE_KEY>`  |  Clara's limit: 30 s per call.
Detailed field notes: `docs/API_ADDITIONS.md`. Sample files: `docs/examples/`.

## 1. Summary

| # | Change | Needs client work? |
|---|---|---|
| 1 | Weather and season: optional `environment` in the request, `analysis.environment` in the response | Yes, send it (country is enough) |
| 2 | Photo problems (sunglasses etc.): optional `scan.photo_issues` in, `analysis.photo_issues` out | Yes, send it and show the message |
| 3 | Ingredient flags on every product | Yes, read and show them |
| 4 | Live price and stock check: `POST /v1/product-check` | Yes, call it at Place Order |
| 5 | `profile.owned_products` format | Yes, if the app has the shelf |
| 6 | Products now come only from official brand stores (106), max 2 per brand | No code change, but expect different brands |
| 7 | Same `request_id` returns the same answer for 10 minutes (was 15) | Check retry logic |

## 2. Request: POST /v1/recommendations

Required (unchanged): `schema_version` "1.1", `request_id` (new UUID per request), `market` "US", `currency` "USD", `profile.age_range` (for example `age_25_34`, `under_18`).

New and changed fields only:

```json
{
  "profile": {
    "owned_products": [
      { "name": "CeraVe Foaming Facial Cleanser", "brand": "CeraVe", "category": "cleansers", "catalogue_product_id": null }
    ]
  },
  "scan": { "darkCircles": "high", "shine": "mild", "photo_issues": ["eyes_covered"] },
  "environment": { "country": "US", "season": "winter", "temperature_c": -4, "humidity_pct": 25, "uv_index": 1 }
}
```

### 2.1 environment (weather and season), optional

| Field | Type / values | Notes |
|---|---|---|
| `country` | two-letter code, for example `US`, `CA`, `AU` | Anything else is ignored |
| `season` | `summer`, `winter`, `spring`, `autumn` | Beats the country's season |
| `temperature_c` | number, -60 to 60 | Real reading, beats the season |
| `humidity_pct` | number, 0 to 100 | Real reading |
| `uv_index` | number, 0 to 15 | Real reading |

- **Minimum to send: only `country`.** The AI works out the season there from today's date (northern hemisphere: Dec-Feb winter, Mar-May spring, Jun-Aug summer, Sep-Nov autumn; AU and NZ are 6 months apart; near-equator countries such as SG are warm, humid and high UV all year) and fills in the weather.
- Best result: send real `temperature_c`, `humidity_pct` and `uv_index` from the phone's weather source. Country-level weather is only typical (US covers Florida and Alaska).
- A wrong type or out-of-range number returns 400. An unknown season such as `"monsoon"` returns 400.
- Effects: cold or dry air favours the richer ceramide cream, warm or humid air the light gel (this only breaks ties, the customer's concerns win); high UV (index 6+, hot weather, summer) gives SPF 50+, otherwise SPF 30+; active serums get a sun or cold caution; each product `reason` can carry one weather sentence.

### 2.2 scan.photo_issues, optional

Only used with phone readings (`scan.redness`, `shine`, `darkCircles`, `blemishes`), because our service never sees the photo in that path.
Values: `eyes_covered`, `face_partly_hidden`, `no_face`, `low_light`, `blurry`, `heavy_filter_or_makeup`, `face_too_far`. Unknown values are ignored.
Best: detect sunglasses or a hidden face on the phone before the scan, ask the customer to remove them, and send `photo_issues` if the scan still goes ahead. Without it, the reading is used as sent.
If `scan.image_url` is used instead, our photo model checks the photo and reports the issues itself.

### 2.3 profile.owned_products, optional (max 60)

`name` is required. `category` (cleansers, moisturizers, sunscreens, serums, eye_care) and `brand` help. `catalogue_product_id` is not used for matching.
We skip a step the customer already covers, skip a serum with the same active, and avoid clashes (retinol with salicylic acid). A plain sentence in `limitations` says what was skipped.

## 3. Response additions

```json
{
  "analysis": {
    "photo_issues": ["eyes_covered"],
    "environment": { "season": "winter", "heat": "cold", "air": "dry", "uv": "low", "basis": "country_and_date", "note": "Picked with winter in mind (cold weather, dry air)." }
  },
  "products": [{
    "ingredient_flags": ["fragrance"],
    "ingredient_flags_basis": "ingredient_list",
    "reason": "Ceramides and glycerin help skin hold moisture. Winter air is dry, so a richer cream helps skin stay comfortable.",
    "reason_codes": ["weather:winter"],
    "wellness_tip": "With daily use it can help support your skin's hydration and keep it feeling soft and comfortable."
  }]
}
```

- `analysis.photo_issues`: empty list when the photo was fine. When `eyes_covered`, dark circles are not reported, no eye-care product is returned, and a sentence is added to `limitations` ("Your eyes were covered ... Please take them off and scan again in even light."). **The app should show it and offer a retake.**
- `analysis.environment`: `heat` hot|mild|cold, `air` humid|dry|normal, `uv` high|moderate|low, `basis` `sent_by_app` or `country_and_date`. Show `note` if you want the customer to see why picks changed.
- `ingredient_flags` values: `fragrance`, `retinol`, `exfoliating_acid`, `essential_oil`.
  - `ingredient_flags_basis` `ingredient_list`: from the full ingredient list, a missing flag means the ingredient is not there.
  - `name_and_description`: no full list, a missing flag proves nothing. Treat as lower certainty in the UI.
- Sunscreens stay in category `sunscreens` (SPF 30+ or SPF 50+).
- Wording is cosmetic/wellness only. Do not rewrite it into medical claims.

## 4. New endpoint: POST /v1/product-check (live price and stock)

Call when the customer taps Place Order. Up to 50 ids per call. Nothing is cached.

```json
{ "request_id": "<new UUID>", "market": "US", "external_ids": ["44770291310775", "44770291343543"] }
```
`external_ids` are the `external_id` values from earlier recommendation responses.

Response 200: `items[]` with `external_id`, `status` (`ok`, `out_of_stock`, `not_found`), `price {amount, currency}`, `in_stock`, `url`, `checked_at`.
- Use `url` exactly as returned (Shopify tracking parameters must not be changed). Do not charge a price older than 10 minutes.
- Errors: 400 bad body, 401 wrong key, 429 rate limit (retry after `Retry-After`), 502 store unreachable (retry), 503 not set up.

### Single continuous scan (`scan.frames`)

Send the frames from one continuous scan as `scan.frames` (1 to 8 items, each with an optional `angle` and either readings or `image_url`). See docs/API_ADDITIONS.md section 8. The response then has `analysis.scan.frames_used` and `frames_total`.

### Dark spots, and makeup, hair, body and nails

Phone scan: `darkSpots` is a new optional reading. New response `category` values `makeup`, `hair_care`, `body_care`, `nail_care` appear only when you list them in `limits.categories` AND send the same code in `profile.product_interests`. See docs/API_ADDITIONS.md section 9. Your code must accept the new `category` values.

## 5. Behaviour the client should expect

- Products come only from 106 official brand stores. Maximum 2 products per brand in one answer. Results differ by customer, weather and stock.
- Customers with an avoid list (`avoid_codes`: `fragrance`, `essential_oils`, `retinol`) only see products whose full ingredient list was read. Essential oils count as fragrance. Some brands hide their ingredients, so those products do not appear for such customers and a category can be missing. A plain sentence in `limitations` says so ("No sunscreen could be verified right now."). Show it, do not treat it as an error.
- Same `request_id` and same body inside 10 minutes: same answer, one search. Same `request_id` with a different body: 400. A failed answer is not cached, so a retry with the same id can succeed.
- Error codes: 400 bad request, 401 key, 422 unsupported market, 429 rate limit, 502 `UPSTREAM_SEARCH_FAILED` (no verified products; try again or show a gentle message).
- Prices are store prices in USD with no markup. Shopify's rules allow showing and linking products, not reselling catalogue results. Keep in-app checkout out of scope until that is confirmed in writing.

## 6. Implementation checklist

- [ ] Send `environment` (at least `country`) with every recommendation request.
- [ ] Optionally send real `temperature_c`, `humidity_pct`, `uv_index`.
- [ ] Detect sunglasses or a hidden face before the scan; send `scan.photo_issues`.
- [ ] Show `analysis.photo_issues` messages from `limitations` and offer a retake.
- [ ] Show `ingredient_flags` next to each product, and treat `name_and_description` as lower certainty.
- [ ] Show any `limitations` text to the customer.
- [ ] Send `profile.owned_products` if the app knows the shelf.
- [ ] Call `POST /v1/product-check` at Place Order and use its `url` and `price`.
- [ ] Do not change the product `url` (tracking parameters).
- [ ] Use a new `request_id` per request; reuse the id only to retry the same body.
- [ ] Test against the live service with the smoke test (22 checks) after deploy.

## Out-of-stock products (wishlist)

Out-of-stock products are returned too, with `in_stock: false` and `can_add_to_cart: false`. The customer can add them to the wishlist, not the cart. Use `POST /v1/product-check` with the wishlist ids to see when an item is back in stock. Send `limits.include_out_of_stock: false` to hide them. Details: `docs/API_ADDITIONS.md` section 10.

Extended scan: new optional phone readings `comedones`, `pores`, `fineLines`, `patches` (levels `none`/`mild`/`moderate`/`high`) and new concern codes `comedones`, `enlarged_pores`, `patchy_pigmentation` (also accepted in `profile.concerns`). Your code must accept the new concern codes. See docs/API_ADDITIONS.md section 11.


## Wellness lines (new, optional, 11 Dec)
Two additions. Both are optional; old app versions can ignore them. No other contract change.

1. `products[].wellness_tip`: one short line on what steady use of this product can help support (for example hydration). `null` for makeup and other extras.
2. `analysis.wellness` (sent whenever there is something to say; `notes` can be an empty list when there are no concerns):
   - `intro`: one opening line.
   - `notes[]`: up to 4, strongest first. Each has `concern_code`, `level`, `source` (`photo` or `questionnaire`), `note` (what we noted and how the routine can help support it), `habit` (one everyday habit) and `product_external_ids` (the picked products that target this concern).
   - `suggestions[]` (3 to 4, optional, added 11 Dec): ideas that go BEYOND the concern notes. Each has `topic` (`goal`, `season`, `sleep`, `hydration`, `stress`, `diet`, `sun` or `lifestyle`), `title` (short heading), `text` (1 or 2 sentences) and `product_external_ids` (0 to 3 picked products that fit, for example sunscreen for `sun`; often empty). The first is the customer's main goal (covered even when the scan found nothing about it; an even-tone goal reads "a more even-looking tone"), then the season for their country, then everyday habits chosen from age range and skin type. They never repeat the concern notes and never mention a scan. Show them in their own block (for example "Ideas for you") below or beside the notes.
   - `reminder`: a fixed line saying results vary and this is not medical advice. Always show it with the notes.

How to show it: put each note under its concern, with the linked products next to it. Use soft styling (hint, not a result). The words are written fresh for each request by a text model and checked in code; if the model is slow or fails, safe stock lines are used, so the fields are always filled. The same `request_id` gives the same words. Do not rewrite the words, and do not add promises such as "whiter", "clear skin" or "cured".

## analysis.routine (new, optional, 11 Dec)
The routine in order, ready to show: `analysis.routine.morning[]` and `analysis.routine.evening[]`. Each step has `order`, `item_code`, `label` (for example "Gentle cleanser"), `why` (one cosmetic sentence) and `product_external_ids` (the picked products for that step, in the same order as `products[]`; look them up in `products[]` by `external_id`). Steps with no product are left out.
Sunscreen appears in the morning only. Strong actives (retinol, BHA) appear in the evening only. `products[].routine` (periods and how often) is unchanged.

## Dark circles and eye cream (11 Dec)
`profile.concerns` now accepts `dark_circles`. A customer who picks it gets an eye cream even with no scan (source `questionnaire`). The photo scan alone rarely reports dark circles, because it needs a clear, well-lit photo. Eye cream is returned only when `eye_care` is in `limits.categories` (it is in the default list) and the customer's `product_interests` includes `serums` or `not_sure`.
