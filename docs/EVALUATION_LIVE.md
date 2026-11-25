
# Live service check (real Shopify products)

Run with `npm run smoke` against the running service, using the real Shopify catalogue and the full service (date: 2026-11-25).
**20 of 20 checks passed.** Not covered: the dermatologist review (arranged by Clara), photo accuracy on the phone, load testing.

| Check | Result | Detail |
|---|---|---|
| health check | pass | |
| wrong key is refused (401) | pass | |
| shine + dark circles request answers | pass | 200 in 2.7 s, 11 products, 5 categories including eye care |
| shine and dark circles shown as photo concerns | pass | |
| every product has price, https picture, https link, reason | pass | |
| reasons are specific per product | pass | |
| products come from Shopify (links carry tracking) | pass | 11 of 11 |
| an eye-care product is returned for dark circles | pass | |
| same request_id with different content is refused | pass | 400 |
| under 18: no retinol or BHA steps | pass | 200 (ingredients read from brand pages) |
| fragrance avoid list: no fragrance product shown | pass | 200 |
| severe reaction sets refer_to_professional | pass | 200 |
| owned cleanser: no second cleanser suggested | pass | 200 |
| under-$20 budget: answers and says if it does not fit | pass | 200, budget note shown |
| diary insights answer with summary and checks | pass | 200 |
| diary associations never claim a cause | pass | |
| every product has ingredient flags and a basis | pass | 5 of 11 from a full ingredient list, the rest from name and description |
| price check: fresh price and stock for returned ids | pass | 3 of 3 ok, prices match the recommendation |
| price check: unknown id is not_found | pass | |
| price check: wrong key refused | pass | 401 |

## Automated tests

158 automated tests pass (`npm test`), including saved real Shopify responses, the ingredient reader, ingredient flags
(fragrance, retinol, exfoliating acids, essential oils, and "fragrance-free" wording), the price-check endpoint, owned products,
the 10-minute request_id cache and the diary endpoint.

## Known limits

- Only 5 of 11 products had a full ingredient list read from the brand page. For the others, flags come from the name and
  description, and a missing flag does not prove the ingredient is absent (`ingredient_flags_basis` says which).
- Some categories return only one or two options (serums, eye care) until more stores are added.
- The only serum shown today is a Jumbo size; a regular size is not yet offered by the catalogue search.
