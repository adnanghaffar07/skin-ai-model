import type { ProductType } from '../types.ts';
import { extraMismatch, EXTRA_BY_CODE } from '../rules/extras.ts';
import type { ProductNeed } from './types.ts';

/** Words that say what kind of product it is (read from the product name; description only as a fallback). */
const TYPE_WORDS: Record<string, RegExp> = {
  cleanser: /\b(cleans\w*|wash|foam\w*|micellar)\b/i,
  moisturizer: /\b(moistur\w*|cream|lotion|gel[- ]cream|hydrat\w*|fluid|emulsion|balm)\b/i,
  sunscreen: /\b(sunscreen|sun\s?screen|spf|sunblock)\b/i,
  treatment_serum: /\b(serum|booster|suspension|treatment|essence|ampoule|drops|concentrate|solution)\b/i,
  eye_care: /\beye\b/i,
};

/** Each active ingredient we know, with the words that show it in a name or description. */
const ACTIVE_WORDS: Record<string, RegExp> = {
  niacinamide: /niacinamide|vitamin b3/i,
  azelaic_acid: /azelaic/i,
  salicylic_acid: /salicylic|\bbha\b/i,
  ascorbic_acid: /vitamin c|ascorbic|\bc(5|10|15|20|-?firma)\b|\bc\d{1,2}\b/i,
  retinol: /retinol|retinal|retinoid|retinyl/i,
  caffeine: /caffeine/i,
  glycolic_acid: /glycolic|lactic acid|mandelic|\baha\b|exfoliat/i,
};
/** Strong actives: never shown for a step that did not ask for them (the routine left them out or this is another step). */
const STRONG = ['ascorbic_acid', 'retinol', 'salicylic_acid', 'glycolic_acid'];
/** Ingredient codes that are not an active (every cleanser, moisturizer and sunscreen has them). */
const BASIC = new Set(['surfactants_mild', 'uv_filters', 'glycerin', 'hyaluronic_acid', 'ceramides']);

/**
 * Says why a product does not fit the step it was found for, or null when it fits.
 * Reads only the product name and description from the page; the model's opinion is never used.
 */
export function needMismatch(name: string, description: string | null, need: ProductNeed, detected: string[]): string | null {
  if (EXTRA_BY_CODE.has(need.item_code)) return extraMismatch(name, description, need.item_code); // makeup, hair, body and nails have their own rules
  const desc = (description ?? '').replace(/<[^>]*>/g, ' ').slice(0, 400);
  const text = `${name} ${desc}`;

  // 1. The right kind of product.
  // A BHA (salicylic acid) step also accepts leave-on exfoliants, which is how many stores name them ("BHA Liquid Exfoliant").
  const bhaExfoliant = need.ingredients.includes('salicylic_acid') && /\b(exfoliant|exfoliating)\b/i.test(name);
  const kindOk = bhaExfoliant || TYPE_WORDS[need.type].test(name) || (need.type !== 'cleanser' && need.type !== 'eye_care' && TYPE_WORDS[need.type].test(desc));
  if (!kindOk) return `does not look like a ${need.type.replace('_', ' ')}`;
  for (const other of ['cleanser', 'sunscreen'] as ProductType[]) {
    if (other !== need.type && TYPE_WORDS[other].test(name)) {
      return `looks like a ${other}, not a ${need.type.replace('_', ' ')}`;
    }
  }

  // 1b. Face routine only: no body, hand, lip or hair products, and no cleansing balms, oils or butters for a gentle cleanser.
  if ((/\b(body|hand|foot|lip|hair|scalp)\b/i.test(name) && !/\b(face|facial)\b/i.test(name)) || (/\bbody\b/i.test(desc) && !/\b(face|facial)\b/i.test(desc))) return 'made for the body, not the face';
  if (need.type === 'cleanser' && /\b(balm|oil|butter|stick)\b/i.test(name)) return 'a cleansing balm or oil, not a gentle cleanser';

  // 2. The active this step asks for must be there (name, description or the ingredient list we could read).
  const wanted = need.ingredients.filter((i) => !BASIC.has(i));
  for (const w of wanted) {
    const rx = ACTIVE_WORDS[w];
    if (rx && !rx.test(text) && !detected.includes(w)) return `does not mention ${w.replace('_', ' ')}`;
  }

  // 3. No strong active that this step did not ask for.
  for (const s of STRONG) {
    if (!need.ingredients.includes(s) && ACTIVE_WORDS[s]!.test(name)) return `contains ${s.replace('_', ' ')}, which this step does not use`;
  }

  // 4. Sunscreen must show SPF 30 or more.
  if (need.type === 'sunscreen') {
    const m = /spf\s*(\d{2,3})/i.exec(text);
    if (!m) return 'no SPF number shown';
    if (Number(m[1]) < 30) return `SPF ${m[1]} is below SPF 30`;
    if (need.item_code === 'spf50_sunscreen' && Number(m[1]) < 50) return `SPF ${m[1]} is below SPF 50`;
  }

  // 5. "Lightweight, oil-free" moisturizer: no rich or night creams.
  if (need.item_code === 'light_moisturizer' && /\b(night|overnight|rich|intense|butter|balm)\b/i.test(name)) return 'too rich for a lightweight moisturizer';

  return null;
}
