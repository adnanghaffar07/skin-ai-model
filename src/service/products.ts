// Picks product options per routine step, applies budget and avoid rules, and builds the contract's product objects.
import type { Climate } from '../rules/climate.ts';
import { ingredientFlags } from './flags.ts';
import { createHash } from 'node:crypto';
import { CATALOG } from '../rules/catalog.ts';
import type { ProductCard, ProductNeed } from '../products/types.ts';
import type { CatalogItem, Questionnaire, Routine } from '../types.ts';
import type { Category, ConcernCode, ProductOut } from './contract.ts';
import { EXTRA_BY_CODE } from '../rules/extras.ts';
import { HYDRATION_POOL, TIP_POOLS, rotate } from './wellness.ts';

export const FRAGRANCE_RX = /\b(fragrance|parfum|aroma|perfume)\b/i;
export const ESSENTIAL_OIL_RX = /(essential oil|lavandula|mentha|melaleuca|eucalyptus|rosmarinus|citrus|cymbopogon|cinnamomum|ylang|pelargonium|salvia sclarea|thymus|origanum|juniperus|limonene|linalool)/i;
/** Medical-claim words we never pass through from a store's text. */
const CLAIM_RX = /\b(treat\w*|cure[sd]?|heal\w*|diagnos\w*|disease\w*|eczema|rosacea|psoriasis|dermatitis|fda|drug facts|clinically proven|prescri\w*|medical\w*)\b/i;

const plain = (t: string): string => t.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, ' ').trim();

/** Store text as plain words (no HTML); dropped entirely if it makes medical claims. */
export const claimFree = (t: string | null | undefined): string | null => {
  const clean = t ? plain(t) : '';
  if (!clean || CLAIM_RX.test(clean)) return null;
  if (clean.length <= 400) return clean;
  const cut = clean.slice(0, 400);
  const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
  return end > 80 ? cut.slice(0, end + 1) : `${cut.replace(/\s+\S*$/, '')}…`; // never stop in the middle of a sentence
};

export function categoryOf(need: ProductNeed): Category | null {
  const extra = EXTRA_BY_CODE.get(need.item_code);
  if (extra) return extra.category;
  if (need.type === 'cleanser') return 'cleansers';
  if (need.type === 'moisturizer') return 'moisturizers';
  if (need.type === 'sunscreen') return 'sunscreens';
  if (need.type === 'treatment_serum') return need.ingredients.includes('salicylic_acid') ? 'exfoliants' : 'serums';
  if (need.type === 'eye_care') return 'eye_care';
  return null;
}

export const FEATURE_TO_CONCERN: Record<string, ConcernCode | undefined> = {
  blemishes: 'acne_breakouts', pigmentation: 'dark_spots', dryness: 'dryness_dehydration',
  redness: 'redness_sensitivity', texture: 'uneven_texture', oiliness: 'oiliness_shine', dark_circles: 'dark_circles',
  comedones: 'comedones', enlarged_pores: 'enlarged_pores', fine_lines: 'fine_lines', pigment_patches: 'patchy_pigmentation',
};
const CONCERN_WORDS: Record<ConcernCode, string> = {
  acne_breakouts: 'breakouts', dark_spots: 'dark spots', dryness_dehydration: 'dryness', fine_lines: 'fine lines',
  redness_sensitivity: 'redness', uneven_texture: 'uneven texture',
  oiliness_shine: 'shine', dark_circles: 'dark circles',
  comedones: 'blackheads and whiteheads', enlarged_pores: 'enlarged pores', patchy_pigmentation: 'patchy pigmentation',
};

/** One specific, cosmetic-only sentence per routine step: what the key ingredient or step does. No treatment or cure wording. */
export const WHY: Record<string, string> = {
  gentle_cleanser: 'A gentle cleanser lifts away oil, sunscreen and dirt without leaving skin tight.',
  barrier_moisturizer: 'Ceramides and glycerin help skin hold moisture and feel comfortable.',
  light_moisturizer: 'A lightweight, oil-free formula adds hydration without a heavy or greasy feel.',
  spf30_sunscreen: 'Daily SPF 30+ helps protect skin from UV, which can make dark marks and redness more noticeable.',
  spf50_sunscreen: 'SPF 50+ gives extra protection from UV when the sun is strong, which can make dark marks and redness more noticeable.',
  niacinamide_serum: 'Niacinamide helps balance the look of oil and pores and supports a more even-looking tone.',
  azelaic_acid_serum: 'Azelaic acid helps calm the look of redness and fade the look of marks left by breakouts.',
  bha_serum: 'Salicylic acid (BHA) gently exfoliates inside pores to help skin look clearer and smoother.',
  vitamin_c_serum: 'Vitamin C helps brighten the look of dull skin and dark spots.',
  retinol_serum: 'Retinol (cosmetic strength) helps smooth the look of texture and fine lines. Use it at night.',
  caffeine_eye_care: 'Caffeine helps de-puff and brighten the look of the under-eye area.',
  vitamin_c_eye_care: 'Vitamin C helps brighten the look of the under-eye area.',
};

export interface Candidate { card: ProductCard; fit: number; fragranceFree: boolean }
export interface Options { avoidFragrance: boolean; avoidEssentialOils: boolean; requireStock: boolean; stockMustBeKnown?: boolean; allowUnknownIngredients?: boolean }

export type Reject = { reason: string } | null;
/** Contract rules on top of the safety re-check: brand, stock, unknown ingredients with an avoid list, fragrance, essential oils. */
export function contractReject(c: ProductCard, o: Options): Reject {
  if (!c.brand) return { reason: 'no brand shown by the store' };
  if (o.requireStock && c.in_stock !== true) return { reason: 'stock status unknown or out of stock' };
  if (o.stockMustBeKnown && c.in_stock !== true && c.in_stock !== false) return { reason: 'stock status unknown' };
  const inci = c.ingredients_inci ?? null;
  if ((o.avoidFragrance || o.avoidEssentialOils) && !inci && !o.allowUnknownIngredients) return { reason: 'ingredients unknown: hidden because of the avoid list' };
  const text = (inci ?? []).join(', ');
  // Essential oils are scent ingredients too, so a customer who avoids fragrance is not shown them.
  if (o.avoidFragrance && (FRAGRANCE_RX.test(text) || ESSENTIAL_OIL_RX.test(text))) return { reason: 'contains fragrance or essential oils' };
  if (o.avoidEssentialOils && ESSENTIAL_OIL_RX.test(text)) return { reason: 'contains essential oils' };
  return null;
}

/** Words in a product's name or store text that show it speaks to a concern. Used only to rank products, never shown. */
export const CONCERN_KEYWORDS: Record<ConcernCode, RegExp> = {
  oiliness_shine: /\b(oil[- ]?(free|control)|matte|mattifying|shine|pores?|lightweight|gel)\b/i,
  acne_breakouts: /\b(acne|blemish\w*|breakouts?|clarifying|non-?comedogenic|pores?|salicylic|niacinamide)\b/i,
  redness_sensitivity: /\b(calm\w*|sooth\w*|redness|sensitive|centella|azelaic|barrier)\b/i,
  dark_spots: /\b(brighten\w*|dark spots?|even(ing)? (skin )?tone|discolou?ration|vitamin c|tranexamic|arbutin)\b/i,
  dryness_dehydration: /\b(hydrat\w*|moisturi[sz]\w*|ceramides?|barrier|hyaluronic|nourish\w*)\b/i,
  fine_lines: /\b(fine lines?|wrinkles?|firming|retinol|peptides?|anti-?aging)\b/i,
  uneven_texture: /\b(texture|smooth\w*|exfoliat\w*|resurfac\w*|refin\w*)\b/i,
  dark_circles: /\b(under[- ]?eye|dark circles?|depuff\w*|caffeine)\b/i,
  comedones: /\b(blackheads?|whiteheads?|comedo\w*|clogged pores?|pore[- ]?(clearing|unclogging)|salicylic|bha|clarifying)\b/i,
  enlarged_pores: /\b(pores?|pore[- ]?(minimi[sz]\w*|refin\w*)|niacinamide|mattifying|oil[- ]?control)\b/i,
  patchy_pigmentation: /\b(dark patch\w*|discolou?ration|even(ing)? (skin )?tone|brighten\w*|azelaic|tranexamic|vitamin c|spf)\b/i,
};
export type ConcernWeights = Partial<Record<ConcernCode, number>>;

export function candidate(c: ProductCard, need: ProductNeed, q: Questionnaire, weights: ConcernWeights = {}): Candidate {
  const inci = c.ingredients_inci ?? null;
  const fragranceFree = inci !== null && !FRAGRANCE_RX.test(inci.join(', ')) && !ESSENTIAL_OIL_RX.test(inci.join(', '));
  let fit = 0;
  if (need.ingredients.some((i) => c.detected_ingredients.includes(i))) fit += 3;
  if (c.name.toLowerCase().includes(need.type.replace('treatment_', '').replace('_', ' '))) fit += 1;
  if (c.ingredients_verified) fit += 1;
  const text = `${c.name} ${c.description ?? ''}`;
  let concernFit = 0;
  for (const [code, w] of Object.entries(weights) as [ConcernCode, number][]) if (CONCERN_KEYWORDS[code].test(text)) concernFit += w;
  fit += Math.min(concernFit, 4); // helps rank, cannot outweigh the needed active (3) by much
  if (q.sensitive_skin && fragranceFree) fit += 1;
  return { card: c, fit, fragranceFree };
}
const inStock = (c: Candidate) => Number(c.card.in_stock === true);
const byFit = (a: Candidate, b: Candidate) => inStock(b) - inStock(a) || b.fit - a.fit || a.card.price - b.card.price || a.card.name.localeCompare(b.card.name);

export interface Slot { need: ProductNeed; category: Category; cands: Candidate[] }

/**
 * Budget rule from the contract: the whole routine must fit if any combination can; every need shows its best match
 * regardless of price (Clara marks it "above your budget"), plus one that fits and a cheaper alternative.
 */
export function chooseOptions(slots: Slot[], cap: number | null, q: Questionnaire): { picks: Map<string, Candidate[]>; limitations: string[] } {
  const limitations: string[] = [];
  const live = slots.filter((s) => s.cands.length > 0);
  for (const s of live) s.cands.sort(byFit);
  const within = new Map<string, Candidate>();
  if (cap !== null && live.length) {
    const cheapest = (s: Slot) => [...s.cands].sort((a, b) => inStock(b) - inStock(a) || a.card.price - b.card.price)[0]!;
    let total = live.reduce((t, s) => t + cheapest(s).card.price, 0);
    for (const s of live) within.set(s.need.item_code, cheapest(s));
    if (total <= cap) {
      for (let changed = true; changed;) {
        changed = false;
        for (const s of live) {
          const cur = within.get(s.need.item_code)!;
          const better = s.cands.find((c) => c.fit > cur.fit && total - cur.card.price + c.card.price <= cap);
          if (better) { total += better.card.price - cur.card.price; within.set(s.need.item_code, better); changed = true; }
        }
      }
    } else {
      limitations.push('The full routine does not fit your budget, so the lowest-priced options are shown.');
      for (const s of live) if (cheapest(s).card.price > cap) limitations.push(`No ${s.category.replace(/s$/, '')} found within your budget.`);
    }
  }
  const picks = new Map<string, Candidate[]>();
  // At most 2 products per brand in one answer, so one brand cannot fill the routine. Each need's best match is always kept.
  const brandOf = (c: Candidate) => (c.card.brand ?? new URL(c.card.source_url).hostname).toLowerCase();
  const perBrand = new Map<string, number>();
  const used = (c: Candidate) => perBrand.get(brandOf(c)) ?? 0;
  const take = (chosen: Candidate[], c: Candidate) => { chosen.push(c); perBrand.set(brandOf(c), used(c) + 1); };
  for (const s of live) { const chosen: Candidate[] = []; take(chosen, s.cands[0]!); picks.set(s.need.item_code, chosen); }
  for (const s of live) {
    const chosen = picks.get(s.need.item_code)!;
    const add = (c: Candidate | undefined, ignoreLimit = false) => {
      if (c && chosen.length < 3 && !chosen.includes(c) && !chosen.some((x) => x.card.price === c.card.price) && (ignoreLimit || used(c) < 2)) take(chosen, c);
    };
    add(within.get(s.need.item_code));
    if (q.sensitive_skin) add([...s.cands].find((c) => c.fragranceFree), true); // safety first: the brand limit does not apply
    for (const c of [...s.cands].sort((a, b) => inStock(b) - inStock(a) || a.card.price - b.card.price)) add(c); // cheaper alternatives, in-stock first
    for (const c of s.cands) add(c);
  }
  // The brand limit gives way when it would leave a need with fewer than 2 options (e.g. few brands stock that product).
  for (const s of live) {
    const chosen = picks.get(s.need.item_code)!;
    for (const c of [...s.cands].sort((a, b) => a.card.price - b.card.price)) {
      if (chosen.length >= 2) break;
      if (!chosen.includes(c) && !chosen.some((x) => x.card.price === c.card.price)) take(chosen, c);
    }
  }
  return { picks, limitations: [...new Set(limitations)] };
}

function externalId(c: ProductCard): string {
  if (c.external_id) return c.external_id.slice(0, 80);
  const u = new URL(c.source_url);
  const m = /\/A-(\d+)/.exec(u.pathname) ?? /\/(?:dp|gp\/product)\/([A-Z0-9]{10})/.exec(u.pathname);
  if (m) return m[1]!;
  // Fallback: stable hash of the page address. Not a real store id; see README.
  return `url-${createHash('sha1').update(u.hostname.replace(/^www\./, '') + u.pathname).digest('hex').slice(0, 16)}`;
}

const label = (d: string, brand?: string | null) => {
  const n = d.split('.')[0]!;
  const compact = (brand ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (brand && compact.length >= 3 && n.toLowerCase().includes(compact)) return brand.slice(0, 80); // "Paula's Choice", not "Paulaschoice"
  return n.charAt(0).toUpperCase() + n.slice(1);
};

/** One short sentence about the weather for a product, and a caution for actives. Cosmetic wording only. */
export function weatherReason(c: Climate, code: string, active: boolean, ingredients: string[]): { reason?: string; caution?: string } {
  const out: { reason?: string; caution?: string } = {};
  const cold = c.heat === 'cold' || c.air === 'dry', warm = c.heat === 'hot' || c.air === 'humid';
  if (code === 'barrier_moisturizer' && cold) out.reason = c.season === 'winter' ? 'Winter air is dry, so a richer cream helps skin stay comfortable.' : 'Dry air takes moisture from skin, so a richer cream helps.';
  else if (code === 'light_moisturizer' && warm) out.reason = c.heat === 'hot' ? 'In warm weather a light gel feels better than a heavy cream.' : 'Humid air needs less weight, so a light gel is enough.';
  else if (code === 'spf50_sunscreen') out.reason = 'UV is high where you are right now, so SPF 50+ is the safer pick. Reapply every 2 hours outdoors.';
  else if (code === 'spf30_sunscreen' && c.uv === 'low') out.reason = 'UV is lower in this season, but daily SPF still helps.';
  if (active && (c.heat === 'hot' || c.uv === 'high') && (ingredients.includes('retinol') || ingredients.includes('salicylic_acid') || ingredients.includes('ascorbic_acid'))) out.caution = 'Sun can make this active more irritating: use it at night if you can and wear sunscreen every day.';
  else if (active && c.heat === 'cold' && c.air === 'dry') out.caution = 'Cold, dry air can make actives sting: start slowly and moisturize well.';
  return out;
}

export function toProductOut(
  cand: Candidate, need: ProductNeed, category: Category, routine: Routine, q: Questionnaire,
  concerns: ConcernCode[], avoidFragrance: boolean, seed = '', aiTips?: Map<string, string[]>, slotIndex = 0,
): ProductOut {
  const c = cand.card;
  const domain = new URL(c.source_url).hostname.replace(/^www\./, '').toLowerCase();
  const item: CatalogItem | undefined = CATALOG.find((i) => i.code === need.item_code);
  const extra = EXTRA_BY_CODE.get(need.item_code);
  const periods: ('morning' | 'evening')[] = [];
  if (extra) periods.push(...extra.periods);
  if (routine.am.some((s) => s.item_code === need.item_code)) periods.push('morning');
  if (routine.pm.some((s) => s.item_code === need.item_code)) periods.push('evening');
  const strong = need.ingredients.includes('retinol') || need.ingredients.includes('salicylic_acid');
  const hit = extra ? (extra.code === 'concealer' && concerns.includes('dark_circles') ? ['dark_circles' as ConcernCode] : []) : (item?.targets ?? []).map((t) => FEATURE_TO_CONCERN[t]).filter((x): x is ConcernCode => Boolean(x) && concerns.includes(x as ConcernCode));
  const reasonCodes = hit.map((h) => `concern:${h}`);
  const why = extra?.why ?? WHY[need.item_code] ?? 'A basic step in a simple routine.';
  const bits: string[] = [why];
  if (hit.length) { const w = [...new Set(hit)].map((h) => CONCERN_WORDS[h]); bits.push(`Matches your ${w.length > 1 ? `${w.slice(0, -1).join(', ')} and ${w[w.length - 1]}` : w[0]}.`); }
  if (avoidFragrance && cand.fragranceFree) { bits.push('Fragrance-free, as you asked.'); reasonCodes.push('avoid:fragrance'); }
  else if (q.sensitive_skin && cand.fragranceFree) { bits.push('Fragrance-free and gentle.'); reasonCodes.push('gentle:fragrance_free'); }
  const cautions: string[] = [];
  if (item?.active) cautions.push('This is an active ingredient: start slowly and try a small patch first.');
  if (cand.card.ingredients_inci && !cand.fragranceFree && q.sensitive_skin) cautions.push('Contains fragrance, and you told us your skin can be sensitive.');
  if (q.recent_reaction) cautions.push('You reported a reaction: stop using it if irritation appears.');
  const wx = q.climate ? weatherReason(q.climate, need.item_code, Boolean(item?.active), need.ingredients) : null;
  if (wx?.reason) { bits.push(wx.reason); reasonCodes.push(`weather:${q.climate!.season}`); }
  if (wx?.caution) cautions.push(wx.caution);
  const flags = ingredientFlags(c.ingredients_inci ?? null, c.name, c.description ?? null);
  return {
    external_id: externalId(c),
    retailer: { name: label(domain.replace(/^[^.]+\.(?=[^.]+\.[^.]+$)/, ''), c.brand), domain },
    url: c.source_url, name: c.name.slice(0, 160), brand: (c.brand ?? '').slice(0, 160), category,
    price: { amount: c.price.toFixed(2), currency: c.currency },
    compare_at_price: null,
    in_stock: c.in_stock === true, can_add_to_cart: c.in_stock === true, checked_at: c.fetched_at,
    image_url: c.image_url.startsWith('https://') ? c.image_url : null,
    ingredient_flags: flags.flags, ingredient_flags_basis: flags.basis,
    ingredients: c.ingredients_inci ?? null,
    description: claimFree(c.description),
    how_to_use: extra?.how ?? null, cautions: null,
    routine: { periods: periods.length ? periods : ['morning'], frequency: extra ? extra.frequency : strong ? '2_3_per_week' : 'daily' },
    person_cautions: cautions.slice(0, 3),
    concern_codes: [...new Set(hit)],
    reason: bits.join(' ').slice(0, 300),
    reason_codes: reasonCodes,
    wellness_tip: extra ? null : aiTips?.get(need.item_code) && slotIndex < aiTips.get(need.item_code)!.length ? rotate(aiTips.get(need.item_code)!, seed, need.item_code, slotIndex) : (hit.includes('dryness_dehydration') && ['barrier_moisturizer', 'light_moisturizer'].includes(need.item_code) ? rotate(HYDRATION_POOL, seed, need.item_code, slotIndex) : TIP_POOLS[need.item_code] ? rotate(TIP_POOLS[need.item_code]!, seed, need.item_code, slotIndex) : null),
  };
}
