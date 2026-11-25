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
