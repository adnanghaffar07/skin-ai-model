// Makeup, hair, body and nail products (opt-in). They are not routine steps: they are added only when the caller lists the category in
// limits.categories AND the customer picked it in product_interests. Draft content: wording and matching words need review by the team.
export const EXTRA_CATEGORIES = ['makeup', 'hair_care', 'body_care', 'nail_care'] as const;
export type ExtraCategory = (typeof EXTRA_CATEGORIES)[number];
export type ExtraType = 'makeup' | 'hair' | 'body' | 'nails';
export type Frequency = 'daily' | 'alternate_days' | '2_3_per_week' | 'weekly';

export interface Facts { skin_type: string | null; sensitive: boolean; concerns: string[] }
export interface ExtraItem {
  code: string; category: ExtraCategory; type: ExtraType; label: string;
  /** The product NAME must say it is this kind of product. */
  words: RegExp;
  /** Name and store text must also match this (e.g. a body lotion must say body). */
  also?: RegExp;
  /** Name must not match this. */
  not?: RegExp;
  search: (f: Facts) => string;
  why: string; how: string;
  periods: ('morning' | 'evening')[]; frequency: Frequency;
}

const oily = (f: Facts) => f.skin_type === 'oily' || f.skin_type === 'combination';
const dry = (f: Facts) => f.skin_type === 'dry';

export const EXTRAS: ExtraItem[] = [
  { code: 'foundation', category: 'makeup', type: 'makeup', label: 'Foundation or skin tint',
    words: /\b(foundation|skin tint|bb cream|cc cream|tinted moisturi[sz]er)\b/i, not: /\b(primer|setting|remover)\b/i,
    search: (f) => oily(f) ? 'oil-free foundation' : dry(f) ? 'hydrating foundation' : f.concerns.includes('acne_breakouts') ? 'non-comedogenic foundation' : 'skin tint foundation',
    why: 'A foundation picked for your skin type gives an even-looking base.', how: 'Apply a small amount to clean, moisturized skin and blend outward.', periods: ['morning'], frequency: 'daily' },
  { code: 'concealer', category: 'makeup', type: 'makeup', label: 'Concealer', words: /\bconcealer\b/i,
    search: (f) => f.concerns.includes('dark_circles') ? 'brightening under eye concealer' : 'concealer',
    why: 'Concealer helps even out the look of dark circles and spots.', how: 'Dab a little on the area and pat in with a clean finger or sponge.', periods: ['morning'], frequency: 'daily' },
  { code: 'lip_color', category: 'makeup', type: 'makeup', label: 'Lip color', words: /\b(lip ?stick|lip gloss|lip tint|lip color|lip colour|lip stain|lip balm|lip liner)\b/i,
    search: () => 'lip tint', why: 'A lip color adds a touch of color and a comfortable finish.', how: 'Apply to clean, dry lips. Reapply as needed.', periods: ['morning'], frequency: 'daily' },
  { code: 'shampoo', category: 'hair_care', type: 'hair', label: 'Shampoo', words: /\bshampoo\b/i, not: /\b(dry shampoo|conditioner)\b/i,
    search: () => 'gentle shampoo', why: 'A gentle shampoo cleans hair and scalp without leaving them feeling stripped.', how: 'Massage into wet hair and scalp, then rinse well.', periods: ['evening'], frequency: 'alternate_days' },
  { code: 'conditioner', category: 'hair_care', type: 'hair', label: 'Conditioner', words: /\bconditioner\b/i, not: /\bshampoo\b/i,
    search: () => 'hydrating conditioner', why: 'Conditioner helps hair feel softer and easier to comb.', how: 'After shampoo, apply to the lengths and ends, then rinse.', periods: ['evening'], frequency: 'alternate_days' },
  { code: 'hair_mask', category: 'hair_care', type: 'hair', label: 'Hair mask', words: /\b(hair mask|hair masque|deep conditioner|deep conditioning|hair treatment|repair mask)\b/i,
    search: () => 'hair mask', why: 'A hair mask gives extra moisture and a smoother feel.', how: 'Apply to damp hair, leave on as directed, then rinse.', periods: ['evening'], frequency: 'weekly' },
  { code: 'body_lotion', category: 'body_care', type: 'body', label: 'Body lotion', words: /\b(body (lotion|cream|butter|moisturi[sz]er|milk|souffle)|bum bum cream|lotion|butter)\b/i, also: /\bbody\b/i,
    not: /\b(face|facial|eye|hand|lip|foot|sunscreen|spf|wash|scrub)\b/i,
    search: (f) => dry(f) ? 'rich body lotion' : f.sensitive ? 'fragrance-free body lotion' : 'body lotion',
    why: 'A body lotion keeps skin soft and comfortable.', how: 'Apply to damp skin after washing.', periods: ['morning', 'evening'], frequency: 'daily' },
  { code: 'body_wash', category: 'body_care', type: 'body', label: 'Body wash', words: /\b(body wash|shower gel|shower oil|shower cream|body cleanser)\b/i,
    search: () => 'gentle body wash', why: 'A gentle body wash cleans without leaving skin tight.', how: 'Lather in the shower and rinse well.', periods: ['evening'], frequency: 'daily' },
  { code: 'hand_cream', category: 'body_care', type: 'body', label: 'Hand cream', words: /\bhand (cream|lotion|salve|balm|therapy)\b/i,
    search: () => 'hand cream', why: 'Hand cream helps hands feel soft, especially after washing.', how: 'Apply a small amount whenever hands feel dry.', periods: ['morning', 'evening'], frequency: 'daily' },
  { code: 'nail_polish', category: 'nail_care', type: 'nails', label: 'Nail polish', words: /\b(nail (polish|lacquer|color|colour|enamel)|gel polish|polish|lacquer)\b/i, not: /\b(remover|scrub|body|face|lip|hair)\b/i,
    search: () => 'nail polish', why: 'Nail polish adds color and shine.', how: 'Apply thin coats to clean, dry nails and let each coat dry.', periods: ['evening'], frequency: 'weekly' },
  { code: 'nail_treatment', category: 'nail_care', type: 'nails', label: 'Nail and cuticle care',
    words: /\b(cuticle (oil|cream|serum|balm)|nail (strengthener|treatment|oil|hardener|growth|serum|repair|care)|base coat|top coat)\b/i, not: /\bremover\b/i,
    search: () => 'nail strengthener cuticle oil', why: 'Nail and cuticle care helps nails and the skin around them look healthy.', how: 'Apply to nails and cuticles and massage in.', periods: ['evening'], frequency: 'daily' },
];
export const EXTRA_BY_CODE = new Map(EXTRAS.map((e) => [e.code, e]));
const NOT_ONE_PRODUCT = /\b(set|kit|bundle|duo|trio|gift|sample|discovery|collection|refill pack|subscription|brush|sponge|applicator|tool|bag|case)\b/i;

/** Why a product does not fit this extra item, or null when it fits. Name and store text only. */
export function extraMismatch(name: string, description: string | null, code: string): string | null {
  const e = EXTRA_BY_CODE.get(code);
  if (!e) return null;
  const text = `${name} ${(description ?? '').replace(/<[^>]*>/g, ' ').slice(0, 400)}`;
  if (!e.words.test(name)) return `does not look like a ${e.label.toLowerCase()}`;
  if (NOT_ONE_PRODUCT.test(name)) return 'set, kit or tool, not a single product';
  if (e.not?.test(name)) return `looks like another kind of product, not a ${e.label.toLowerCase()}`;
  if (e.also && !e.also.test(text)) return `does not say it is for the ${e.category === 'body_care' ? 'body' : 'right area'}`;
  return null;
}

/** The extra items to look for: only categories the caller listed AND the customer picked. */
export function extraNeeds(categories: readonly string[], interests: readonly string[], f: Facts) {
  return EXTRAS.filter((e) => categories.includes(e.category) && interests.includes(e.category)).map((e) => ({
    item_code: e.code, type: e.type, label: e.label, ingredients: [] as string[], reason: e.why, search_text: e.search(f),
  }));
}
