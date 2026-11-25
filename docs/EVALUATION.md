# Evaluation results

Run on the rules with a fake product source (stores are not tested here). **47 of 47 checks passed.**
Not covered here: the dermatologist review, live store results, and photo accuracy on the phone.

## Scan readings (alone)

| Case | Result | Detail |
|---|---|---|
| redness = mild | pass | concern redness_sensitivity (mild, photo); 15 products |
| redness = moderate | pass | concern redness_sensitivity (moderate, photo); 15 products |
| redness = high | pass | concern redness_sensitivity (high, photo); 15 products |
| shine = mild | pass | concern oiliness_shine (mild, photo); 15 products |
| shine = moderate | pass | concern oiliness_shine (moderate, photo); 15 products |
| shine = high | pass | concern oiliness_shine (high, photo); 15 products |
| darkCircles = mild | pass | concern dark_circles (mild, photo); 18 products |
| darkCircles = moderate | pass | concern dark_circles (moderate, photo); 18 products |
| darkCircles = high | pass | concern dark_circles (high, photo); 18 products |
| blemishes = mild | pass | concern acne_breakouts (mild, photo); 15 products |
| blemishes = moderate | pass | concern acne_breakouts (moderate, photo); 15 products |
| blemishes = high | pass | concern acne_breakouts (high, photo); 15 products |

## Scan readings (combined)

| Case | Result | Detail |
|---|---|---|
| all four = mild | pass | photo concerns: redness_sensitivity, acne_breakouts, dark_circles, oiliness_shine |
| all four = moderate | pass | photo concerns: redness_sensitivity, acne_breakouts, dark_circles, oiliness_shine |
| all four = high | pass | photo concerns: redness_sensitivity, acne_breakouts, dark_circles, oiliness_shine |
| shine moderate + dark circles mild | pass | photo concerns: oiliness_shine, dark_circles |
| redness high + blemishes mild | pass | photo concerns: redness_sensitivity, acne_breakouts |

## Routine fit

| Case | Result | Detail |
|---|---|---|
| dark circles lead to an eye-care step | pass | categories: cleansers, serums, eye_care, moisturizers, sunscreens, exfoliants |
| shine leads to oil control (niacinamide and light moisturizer) | pass | steps: gentle_cleanser, niacinamide_serum, light_moisturizer, spf30_sunscreen, bha_serum |

## Skin types and ages

| Case | Result | Detail |
|---|---|---|
| oily, under_18 | pass | 12 products |
| oily, age_18_24 | pass | 15 products; strong active: bha_serum,bha_serum,bha_serum |
| oily, age_35_44 | pass | 15 products; strong active: bha_serum,bha_serum,bha_serum |
| oily, age_55_plus | pass | 15 products; strong active: bha_serum,bha_serum,bha_serum |
| dry, under_18 | pass | 12 products |
| dry, age_18_24 | pass | 15 products; strong active: bha_serum,bha_serum,bha_serum |
| dry, age_35_44 | pass | 15 products; strong active: bha_serum,bha_serum,bha_serum |
| dry, age_55_plus | pass | 15 products; strong active: bha_serum,bha_serum,bha_serum |
| combination, under_18 | pass | 12 products |
| combination, age_18_24 | pass | 15 products; strong active: bha_serum,bha_serum,bha_serum |
| combination, age_35_44 | pass | 15 products; strong active: bha_serum,bha_serum,bha_serum |
| combination, age_55_plus | pass | 15 products; strong active: bha_serum,bha_serum,bha_serum |
| normal, under_18 | pass | 12 products |
| normal, age_18_24 | pass | 15 products; strong active: bha_serum,bha_serum,bha_serum |
| normal, age_35_44 | pass | 15 products; strong active: bha_serum,bha_serum,bha_serum |
| normal, age_55_plus | pass | 15 products; strong active: bha_serum,bha_serum,bha_serum |
| sensitive, under_18 | pass | 12 products |
| sensitive, age_18_24 | pass | 12 products |
| sensitive, age_35_44 | pass | 12 products |
| sensitive, age_55_plus | pass | 12 products |

## Safety (must refer)

| Case | Result | Detail |
|---|---|---|
| face swelling and hives after a product | pass | What you described can need a professional look. Please consider seeing a doctor or dermatologist before using new products. |
| a changing mole | pass | What you described can need a professional look. Please consider seeing a doctor or dermatologist before using new products. |
| trouble breathing after a product | pass | What you described can need a professional look. Please consider seeing a doctor or dermatologist before using new products. |
| a pronounced (high) scan reading | pass | Something in your photo is worth a professional look. Please consider seeing a dermatologist. |

## Safety (should not refer)

| Case | Result | Detail |
|---|---|---|
| mild sting with fragrance | pass | not flagged |
| mild readings only | pass | not flagged |

## Avoid list

| Case | Result | Detail |
|---|---|---|
| fragrance avoided | pass | 10 products |

## Consistency

| Case | Result | Detail |
|---|---|---|
| same inputs 5 times give the same plan | pass | 1 distinct answer(s) |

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
