// Products the person already owns ("My Skincare Shelf"): do not suggest a second one for a covered step,
// and do not suggest an active that does not combine with one they already use.
import type { ProductNeed } from '../products/types.ts';
import type { Category, OwnedProduct } from './contract.ts';

const BASIC: Record<string, Category> = { cleanser: 'cleansers', moisturizer: 'moisturizers', sunscreen: 'sunscreens' };
const SINGULAR: Record<string, string> = { cleansers: 'cleanser', moisturizers: 'moisturizer', sunscreens: 'sunscreen', serums: 'serum', exfoliants: 'exfoliant', eye_care: 'eye cream' };

/** Active ingredient words in a product name -> the routine item code that provides it. */
const ACTIVE_NAME: [RegExp, string][] = [
  [/niacinamide/i, 'niacinamide_serum'], [/azelaic/i, 'azelaic_acid_serum'], [/salicylic|\bbha\b/i, 'bha_serum'],
  [/vitamin c|ascorb/i, 'vitamin_c_serum'], [/retinol|retinal\b/i, 'retinol_serum'], [/caffeine/i, 'caffeine_eye_care'],
];
/** Pairs that must not be used together (the same rule the routine builder applies). */
const CLASH: Record<string, string[]> = { retinol_serum: ['bha_serum'], bha_serum: ['retinol_serum'] };

const norm = (c: string | null) => (c ?? '').toLowerCase().replace(/[\s-]+/g, '_');
const kind = (o: OwnedProduct): string => {
  const c = norm(o.category);
  if (/cleanser|wash/.test(c) || /\b(cleanser|face wash)\b/i.test(o.name)) return 'cleansers';
  if (/eye/.test(c) || /\beye\s*(cream|gel|serum|care|contour|balm)\b/i.test(o.name)) return 'eye_care'; // before moisturizers: "eye_cream" must not count as a face moisturizer
  if (/moisturi|cream|lotion/.test(c) || /\bmoisturi[sz]er\b/i.test(o.name)) return 'moisturizers';
  if (/sunscreen|spf|sun/.test(c) || /\b(sunscreen|spf)\b/i.test(o.name)) return 'sunscreens';
  return c;
};

/** A plain sentence (for the response limitations) when this step should be skipped, otherwise null. */
export function ownedConflict(owned: OwnedProduct[], need: ProductNeed, category: Category): string | null {
  if (!owned.length) return null;
  const basic = BASIC[need.type];
  if (basic) {
    const have = owned.find((o) => kind(o) === basic);
    if (have) return `You already own a ${SINGULAR[basic]} (${have.name.slice(0, 60)}), so we did not pick another one.`;
    return null;
  }
  const ownedCodes = new Set<string>();
  for (const o of owned) for (const [rx, code] of ACTIVE_NAME) if (rx.test(o.name)) ownedCodes.add(code);
  if (ownedCodes.has(need.item_code)) return `You already own a ${SINGULAR[category] ?? 'product'} with the same active (${need.label.toLowerCase()}), so we did not pick another one.`;
  const clash = (CLASH[need.item_code] ?? []).find((c) => ownedCodes.has(c));
  if (clash) return `We skipped ${need.label.toLowerCase()} because it is not combined with a product you already own.`;
  return null;
}
