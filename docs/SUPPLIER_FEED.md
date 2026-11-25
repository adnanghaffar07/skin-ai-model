# Product feed we need from a reselling supplier (next phase)

Goal: the AI picks products from the supplier's catalogue instead of Shopify. Any of these formats works: JSON Lines, CSV, or a read API.
The AI needs the data to be complete and exact, because safety checks (allergies, pregnancy, under-18, fragrance) run on it.

## One row per sellable item (variant)

| Field | Required | Notes |
|---|---|---|
| `sku` | yes | Stable id that never changes or gets reused. This becomes our `external_id`. |
| `brand` | yes | |
| `name` | yes | Product name without size or promo text. |
| `size` | yes | e.g. "1.7 fl oz" |
| `category` | yes | cleanser, moisturizer, sunscreen, serum, eye_care, exfoliant, other (their own list is fine if they give us the mapping). |
| `ingredients_inci` | yes | The FULL ingredient list in label order, as one text or a list. Without it, customers with allergies or an avoid list cannot be shown the product. |
| `description` | yes | Plain text. |
| `how_to_use` | preferred | |
| `price` and `currency` | yes | Retail price Clara charges, in USD. If cost and retail differ, send both (`wholesale_cost`, `retail_price`). |
| `in_stock` or `quantity` | yes | Quantity if possible. |
| `image_url` | yes | Direct https link to a product photo, and written permission to show it in the app. |
| `product_url` | optional | Brand or supplier page. |
| `fragrance_free`, `spf`, `active_ingredients` with % | preferred | Used for ranking, never as a replacement for the ingredient list. |
| `ships_from`, `ships_to` | yes | We recommend US only for now. |
| `restricted` | preferred | Flags for items that cannot ship by air, have age limits, or are prescription-only. |
| `updated_at` | yes | When this row last changed. |

## How fresh

- Price and stock: updated at least every 10 minutes, or a lookup call by `sku` (up to 50 at once) so Clara can recheck before charging.
- Everything else: daily is enough.

## What we need in writing from the supplier

- Permission to resell and ship to Clara customers, and to show their product photos and descriptions in the app.
- Who is the seller of record, who ships, and who handles returns and complaints.
- Whether Clara may set its own retail price (some brands set a minimum advertised price).
- Authenticity: the products are genuine and bought from the brand or an authorised distributor.
