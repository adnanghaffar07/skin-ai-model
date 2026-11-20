# Where product data can come from (research, Nov 2026)

Needs for Clara: store price, picture, stock, ingredient list (for avoid lists), checked-at time, and permission to read it.

## Excluded: big retailers
Their terms forbid automated reading, so the service does not read them (and Gemini results from them are rejected):
- Target: terms ban data extraction/scraping tools.
- Amazon: conditions of use ban "data mining, robots, or similar data gathering and extraction tools".
- Ulta: terms ban the same. Sephora: terms ban extracting site data (anti-scraping/AI clause). Walmart: terms need prior written consent.
Route for these = their official affiliate/partner programs and feeds (needs an agreement; lead decision).

## Included (proposed, needs lead approval): brand-owned official sites
Edit the list in `src/service/app.ts` (DEFAULT_DOMAINS) or set `ALLOWED_DOMAINS`. The service also checks robots.txt on every page.
Blocked (403) or empty pages are rejected automatically. Real coverage must be measured with `npm run page-check` and `run-live.bat`.

## Ingredient source
- Best: the brand page itself (works today on e.g. eltamd.com). Some stores fill ingredients with scripts after load (theordinary.com, paulaschoice.com): not readable, so those products are hidden for customers with an avoid list.
- Open Beauty Facts (open ODbL database, JSON API, INCI lists): free, but volunteer-maintained and its own docs say not to rely on it yet for ingredient/allergen parsing. Not used for safety decisions.
- Best long-term: a licensed product feed (brand or retailer affiliate) that includes ingredient lists.

## Finding from live tests (Nov 2026)
Drugstore brand sites (CeraVe, Cetaphil, Aveeno, Neutrogena, La Roche-Posay, Eucerin) do not sell online: no price on the page (CeraVe) or they block automated access (403). They were removed from the default list so the search looks at brands that sell directly.
