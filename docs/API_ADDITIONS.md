# AI endpoint updates (contract 1.1, additive)

The response shape of `POST /v1/recommendations` is unchanged (products, per-product reason, routine, safety).
Two fields were added to each product. Nothing was removed or renamed, so the app keeps working as is.

## 1. Ingredient flags (on every product)

```json
"ingredient_flags": ["fragrance", "essential_oil"],
"ingredient_flags_basis": "ingredient_list"
```

- Possible values: `fragrance`, `retinol`, `exfoliating_acid`, `essential_oil`.
- `ingredient_flags_basis`:
  - `ingredient_list`: flags come from the full ingredient list. A flag that is missing is not present.
  - `name_and_description`: no full list was available, so flags come from the product name and description only.
    A flag that is missing does NOT prove the ingredient is absent. Wording such as "fragrance-free" does not raise a fragrance flag.
- Citric acid is not treated as an exfoliating acid (it is a pH adjuster).

## 2. Live price and stock check

`POST /v1/product-check` (same `Authorization: Bearer <key>` as the other endpoints). Up to 50 ids per call. Nothing is cached.
Call it when the customer taps Place Order.

Request:
```json
{
  "request_id": "3f2b8c1e-5d4a-4e7b-9c10-2a6d8e0f1b23",
  "market": "US",
  "external_ids": ["44770291310775", "44770291343543"]
}
```
`external_ids` are the `external_id` values from earlier recommendation responses.

Response (200):
```json
{
  "schema_version": "1.1",
  "request_id": "3f2b8c1e-5d4a-4e7b-9c10-2a6d8e0f1b23",
  "checked_at": "2026-11-25T18:30:02.114Z",
  "items": [
    { "external_id": "44770291310775", "status": "ok", "price": { "amount": "14.00", "currency": "USD" },
      "in_stock": true, "url": "https://store.example/products/x?variant=44770291310775&...", "checked_at": "2026-11-25T18:30:02.114Z" },
    { "external_id": "44770291343543", "status": "out_of_stock", "price": { "amount": "20.00", "currency": "USD" },
      "in_stock": false, "url": "https://store.example/products/y?variant=44770291343543&...", "checked_at": "2026-11-25T18:30:02.114Z" }
  ]
}
```
- `status`: `ok` (found, in stock), `out_of_stock` (found, not available), `not_found` (unknown id, or the id did not come from the store catalogue).
- Use the `url` exactly as returned. Do not charge a price older than 10 minutes.
- Errors: 400 bad body, 401 wrong key, 429 rate limit, 502 store catalogue unreachable (try again), 503 not set up.
- Important: these prices and links come from Shopify's catalogue. Shopify's rules allow showing and linking them, not reselling them. See the reselling note in our email.

## 3. owned_products format

Send what you have; we use the first two fields that are present:
```json
"profile": { "owned_products": [
  { "name": "CeraVe Foaming Facial Cleanser", "brand": "CeraVe", "category": "cleansers", "catalogue_product_id": null }
] }
```
- `name` is required. `category` (cleansers, moisturizers, sunscreens, serums, eye_care) and `brand` are optional but help.
- `catalogue_product_id` is optional and currently not used for matching (our product ids are the store's ids, not Clara's).
- Max 60 items. We skip a step the person already covers (cleanser, moisturizer, sunscreen), skip a serum with the same active,
  and avoid combinations that clash (for example retinol with a salicylic acid product). A short plain sentence in `limitations` says what was skipped.

## 4. Cache

The `request_id` cache is now 10 minutes (it was 15). The same request_id with the same body inside 10 minutes gives the same answer.
After that it is a fresh search, so prices are never older than 10 minutes.

## 5. Diary insights

Sample files: `docs/examples/diary.request.json` and `docs/examples/diary.response.json`.

## 6. Photo problems (sunglasses, mask, hair, bad light)

SQA found that sunglasses were read as high dark circles and the customer was not told to remove them. Fix:

- Response: `analysis.photo_issues` is a list (empty when the photo was fine). Values: `eyes_covered`, `face_partly_hidden`, `no_face`,
  `low_light`, `blurry`, `heavy_filter_or_makeup`, `face_too_far`.
- When eyes are covered, dark circles are not reported at all and no eye-care product is suggested. A plain sentence is added to
  `limitations` and `analysis.limitations`, for example: "Your eyes were covered (for example by sunglasses), so dark circles could
  not be checked. Please take them off and scan again in even light." The app should show it and offer a retake.
- If the photo link (`scan.image_url`) is used, our photo model checks the photo itself and reports the issues.
- If the phone sends readings (`scan.darkCircles` and so on), our service never sees the photo, so the phone must tell us.
  Optional new field, same request otherwise:
```json
"scan": { "darkCircles": "high", "shine": "mild", "photo_issues": ["eyes_covered"] }
```
  Without `photo_issues`, the reading is used as sent. Best fix on the phone: detect sunglasses or a hidden face before the scan
  and ask the person to remove them, then also send `photo_issues` if the scan still goes ahead.

## 7. Weather and season (optional `environment`)

The picks can follow the weather. Send this optional object next to `scan` and `limits` (older callers can leave it out):

```json
"environment": { "country": "US", "season": "winter", "temperature_c": -4, "humidity_pct": 25, "uv_index": 1 }
```

- All fields are optional. `country` is a two-letter code (US, CA, AU ...); anything else is ignored. `season` is `summer`, `winter`, `spring` or `autumn`. `temperature_c` -60 to 60, `humidity_pct` 0 to 100, `uv_index` 0 to 15. A bad value gives 400.
- **Sending only `country` is enough.** We work out the season there from today's date (northern hemisphere: Dec-Feb winter, Mar-May spring, Jun-Aug summer, Sep-Nov autumn; countries such as AU and NZ are 6 months apart; near-equator countries such as SG or CO are treated as warm, humid and high UV all year) and fill in the weather from it: summer = hot, high UV; winter = cold, dry air, low UV; spring and autumn = mild, moderate UV.
- Country-level weather is only typical weather (a large country like the US has Florida and Alaska). Real readings from the phone win over the season, and a `season` the phone sends wins over the country.
- The response has `analysis.environment`: `{ season, heat (hot|mild|cold), air (humid|dry|normal), uv (high|moderate|low), basis (sent_by_app|country_and_date), note }`.
- What changes:
  - Moisturizer: cold or dry air favours the richer ceramide cream; warm or humid air favours the light gel. This only breaks ties, so the customer's own concerns (for example oily skin) still win.
  - Sunscreen: high UV (UV index 6+, hot weather or summer) gives SPF 50+; otherwise SPF 30+. In low UV the note says daily SPF still helps.
  - Active serums get a caution: sun makes retinol, salicylic acid and vitamin C more irritating in hot or high-UV weather; cold, dry air can make actives sting.
  - Each product `reason` can carry one weather sentence (cosmetic wording), and `reason_codes` gets `weather:<season>`.
- The same `request_id` still returns the same answer for 10 minutes.

