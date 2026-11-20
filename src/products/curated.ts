// Product pages the team has seen working (price, picture and name readable), by routine step.
// Used FIRST so a demo always has options; live search only adds more. Every page is still fetched and checked in code each time
// (price, stock, picture, safety, step match), so nothing here is trusted. Hosts must also be on the allowed list.
// Anything missing or changed is simply skipped. Needs the team lead's approval together with the store list.
export const CURATED_PRODUCTS: Record<string, string[]> = {
  gentle_cleanser: [
    'https://www.paulaschoice.com/calm-ultra-gentle-cleanser/9190.html',
    'https://naturium.com/products/niacinamide-cleansing-gelee-3',
    'https://naturium.com/products/multi-calm-cream-cleanser-1',
  ],
  niacinamide_serum: [
    'https://theordinary.com/en-us/niacinamide-10-zinc-1-serum-100436.html',
    'https://naturium.com/products/niacinamide-serum-12-plus-zinc-2',
    'https://www.theinkeylist.com/products/niacinamide-serum',
  ],
  azelaic_acid_serum: [
    'https://theordinary.com/en-us/azelaic-acid-suspension-10-exfoliator-100407.html',
    'https://www.paulaschoice.com/10pct-azelaic-acid-booster/775.html',
  ],
  light_moisturizer: [
    'https://versedskin.com/products/dew-point',
    'https://www.theinkeylist.com/products/omega-water-cream',
  ],
  spf30_sunscreen: [
    'https://eltamd.com/products/uv-clear-broad-spectrum-spf-46',
    'https://www.paulaschoice.com/resist-super-light-wrinkle-defense-spf-30/780-7800.html',
    'https://beautyofjoseon.com/products/relief-sun-rice-probiotics',
  ],
};
