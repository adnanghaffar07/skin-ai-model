// Wellness wording for the response. Every line comes from a pool of safe variants; the variant is picked from the request_id,
// so two different requests read differently, while the SAME request_id always gets the same words (the answer is cached by request_id).
// Wording rule: cosmetic and hedged ("can help", "supports", "the look of"). Never whitening, lightening, clearing, treating, curing or a promised result.
import { createHash } from 'node:crypto';
import type { ConcernCode, ConcernOut, ProductOut, SuggestionOut } from './contract.ts';
import type { AiWellness } from './wellness-model.ts';

/** Pick one variant. Same seed + salt = same pick. */
export function pick<T>(pool: readonly T[], seed: string, salt: string): T {
  const h = createHash('sha256').update(`${seed}|${salt}`).digest();
  return pool[h.readUInt32BE(0) % pool.length]!;
}

/** Like pick, but products of the same step (slotIndex 0, 1, 2...) get different lines: start at a seeded position, then move on by one per product. */
export function rotate<T>(pool: readonly T[], seed: string, salt: string, slotIndex: number): T {
  const h = createHash('sha256').update(`${seed}|${salt}`).digest();
  return pool[(h.readUInt32BE(0) + slotIndex) % pool.length]!;
}

/** What steady use of each routine step can help support. Used as products[].wellness_tip. */
export const TIP_POOLS: Record<string, readonly string[]> = {
  gentle_cleanser: [
    'Gentle cleansing can help your skin feel fresh and comfortable, not tight.',
    'A mild cleanser can help keep your skin feeling clean and balanced day after day.',
    'Used morning and evening, it can help your skin feel soft and refreshed.',
  ],
  barrier_moisturizer: [
    'With daily use it can help support your skin\'s hydration and keep it feeling soft and comfortable.',
    'It can help your skin hold on to moisture and feel more cushioned and comfortable.',
    'Used every day, it can help support a comfortable, well-hydrated feel.',
  ],
  light_moisturizer: [
    'Used daily it can help keep your skin hydrated and feeling light, not greasy.',
    'It can help support hydration without a heavy feel on the skin.',
    'A light daily layer can help your skin feel comfortable and balanced.',
  ],
  spf30_sunscreen: [
    'Used every morning it helps protect your skin from sun exposure and supports the look of an even tone over time.',
    'Daily sun protection can help keep your skin looking more even and support its long-term health.',
    'Wearing it every morning helps protect your skin and can help support the look of an even tone.',
  ],
  spf50_sunscreen: [
    'Used every morning it helps protect your skin from strong sun and supports the look of an even tone over time.',
    'Extra sun protection can help keep your skin looking more even and support its long-term health.',
    'Wearing it every morning helps protect your skin and can help support the look of an even tone.',
  ],
  niacinamide_serum: [
    'With steady use it can help support balanced-looking skin and the look of an even tone.',
    'Used regularly, it can help skin look more balanced and feel smoother.',
    'It can help support the look of smoother, more even skin with patient, daily use.',
  ],
  azelaic_acid_serum: [
    'With steady use it can help support the look of calmer, smoother-looking skin.',
    'Used regularly, it can help skin look calmer and more even.',
    'It can help support the look of calmer skin when used patiently over several weeks.',
  ],
  bha_serum: [
    'Used a few nights a week it can help skin feel smoother and pores look cleaner.',
    'A few times a week, it can help support smoother-feeling skin and cleaner-looking pores.',
    'Used gently and not every day, it can help skin feel refreshed and look more even.',
  ],
  vitamin_c_serum: [
    'With steady use it can help support fresh-looking skin and the look of an even tone.',
    'Used every morning, it can help skin look fresher and more even over time.',
    'It can help support fresh-looking skin with patient daily use.',
  ],
  retinol_serum: [
    'With patient, steady use at night it can help support smoother-looking skin.',
    'Used slowly at night, it can help skin look smoother over several weeks.',
    'It can help support the look of smoother skin when used gently and consistently.',
  ],
  caffeine_eye_care: [
    'Can help the eye area look fresher and less tired.',
    'Used morning and evening, it can help the eye area look more awake.',
    'It can help the under-eye area look fresher with steady use.',
  ],
  vitamin_c_eye_care: [
    'Can help the eye area look fresher and more even.',
    'Used in the morning, it can help the under-eye area look fresher.',
    'It can help support a fresher, more even look around the eyes.',
  ],
};
export const HYDRATION_POOL: readonly string[] = [
  'Helps support your skin\'s hydration, which you told us is a concern.',
  'Made to help your skin stay hydrated and comfortable, since dryness bothers you.',
  'Can help your skin feel more hydrated and comfortable, which matches what you told us.',
];

const WORD: Record<ConcernCode, string> = {
  acne_breakouts: 'breakouts', dark_spots: 'dark spots', dryness_dehydration: 'dryness', fine_lines: 'fine lines',
  redness_sensitivity: 'redness', uneven_texture: 'uneven texture', oiliness_shine: 'shine', dark_circles: 'dark circles',
  comedones: 'blackheads', enlarged_pores: 'enlarged-looking pores', patchy_pigmentation: 'patchy pigmentation',
};
const LEVEL_WORD = { mild: 'mild', moderate: 'moderate', high: 'pronounced' } as const;

/** What the routine can help support for each concern. */
const HELP: Record<ConcernCode, readonly string[]> = {
  acne_breakouts: [
    'A gentle, steady routine can help your skin look calmer and feel more comfortable.',
    'Mild cleansing and light hydration can help support calmer-looking skin over time.',
    'Consistent, gentle care can help your skin look more settled.',
  ],
  dark_spots: [
    'Daily sun protection and steady care can help support the look of a more even tone.',
    'Using your routine every day can help support the look of an even skin tone over time.',
    'Sunscreen plus gentle care can help keep marks from looking more noticeable.',
  ],
  dryness_dehydration: [
    'Moisture-rich care can help support your skin\'s hydration and keep it feeling comfortable.',
    'A hydrating routine can help your skin feel softer and less tight.',
    'Daily moisturizing can help your skin hold on to moisture and feel more comfortable.',
  ],
  fine_lines: [
    'Moisture and daily sun protection can help support smoother-looking skin.',
    'Steady hydration and sunscreen can help support the look of smoother skin.',
    'Consistent care can help skin look smoother and feel more cushioned.',
  ],
  redness_sensitivity: [
    'Gentle, fragrance-free care can help your skin feel calmer and look more even.',
    'A simple, soothing routine can help your skin feel more comfortable.',
    'Keeping things gentle can help support calmer-looking skin.',
  ],
  uneven_texture: [
    'Gentle, regular care can help your skin feel smoother over time.',
    'A steady routine can help support smoother-feeling skin.',
    'Patient, consistent care can help skin look and feel more even.',
  ],
  oiliness_shine: [
    'A light, oil-free routine can help your skin feel balanced and look less shiny.',
    'Lightweight hydration can help support balanced-looking skin through the day.',
    'Gentle cleansing and light moisture can help skin look less shiny.',
  ],
  dark_circles: [
    'Gentle eye care can help the eye area look fresher and more awake.',
    'A steady eye routine can help support a fresher look around the eyes.',
    'Consistent care can help the under-eye area look less tired.',
  ],
  comedones: [
    'Gentle cleansing and a mild exfoliant a few nights a week can help pores look cleaner and skin feel smoother.',
    'A steady, gentle routine can help support cleaner-looking pores.',
    'Regular gentle care can help skin feel smoother and pores look less congested.',
  ],
  enlarged_pores: [
    'Steady cleansing and balanced hydration can help pores look less noticeable.',
    'A gentle, regular routine can help support smoother-looking skin and finer-looking pores.',
    'Consistent care can help pores look more refined over time.',
  ],
  patchy_pigmentation: [
    'Daily sunscreen and gentle care can help support the look of an even tone. Patches can have several causes, so a dermatologist can check them.',
    'Sun protection every day can help keep patches from looking more noticeable. A dermatologist can tell you more about them.',
    'Steady care and sunscreen can help support the look of a more even tone. If patches change, a dermatologist can check them.',
  ],
};

/** Everyday habits that can support the skin. Wellness, not treatment. */
const HABIT: Record<ConcernCode, readonly string[]> = {
  acne_breakouts: ['Changing your pillowcase often and keeping your hands off your face can help.', 'Not picking at your skin and washing after sweating can help.', 'Sleep, water and a balanced diet can support how your skin feels.'],
  dark_spots: ['Wearing a hat and seeking shade in strong sun can help.', 'Reapplying sunscreen every two hours outdoors can help.', 'Avoid picking at marks, as that can make them look more noticeable.'],
  dryness_dehydration: ['Drinking water through the day can help you feel hydrated.', 'Warm, not hot, showers can help your skin keep its moisture.', 'A humidifier in dry rooms can help your skin feel comfortable.'],
  fine_lines: ['Regular sleep and drinking enough water can support how your skin looks.', 'Not smoking and wearing sunglasses can help protect the skin around your eyes.', 'Sun protection every day can help support your skin for years to come.'],
  redness_sensitivity: ['Lukewarm water and patting your face dry can help.', 'Trying one new product at a time can help you see what suits your skin.', 'Spicy food, heat and alcohol can make some people look more flushed.'],
  uneven_texture: ['Being gentle and not scrubbing can help your skin feel smoother.', 'Regular sleep and water can support how your skin feels.', 'Introducing exfoliating products slowly can help your skin adjust.'],
  oiliness_shine: ['Washing your face after sweating can help.', 'Blotting instead of scrubbing can help you feel fresher through the day.', 'Cleaning your phone and pillowcase often can help.'],
  dark_circles: ['Regular, good-quality sleep can help the eye area look fresher.', 'Drinking enough water can help you look less tired.', 'Cold compresses for a few minutes can help the eye area feel refreshed.'],
  comedones: ['Removing makeup fully each night can help.', 'Avoid squeezing pores, as it can irritate the skin.', 'Washing after workouts can help your skin feel clean.'],
  enlarged_pores: ['Removing makeup and sunscreen fully each night can help.', 'Sun protection can help keep skin looking firmer.', 'Not squeezing pores can help your skin look smoother.'],
  patchy_pigmentation: ['Daily sunscreen and shade in strong sun can help.', 'Not picking or scrubbing the patches can help.', 'Taking a photo every month can help you notice changes to show a dermatologist.'],
};

const NOTICED = {
  photo: ['Your scan noticed {level} {w}.', 'In your photo we saw {level} {w}.', 'Your scan showed {level} {w}.', 'We noted {level} {w} in your scan.'],
  questionnaire: ['You told us about {w}.', 'You mentioned {w} as a concern.', '{w} is something you want to look after.', 'You flagged {w} for care.'],
} as const;
const INTRO = [
  'Here is what we noted and how your routine can support it.',
  'This is what stood out in your answers and scan, and how the picks can help.',
  'A quick look at what we noticed and how your routine can help support it.',
  'These are the main things we noted, with ideas to support your skin.',
];
const INTRO_NO_NOTES = [
  'Here are a few ideas to support your skin and your routine.',
  'A few everyday ideas that can help support how your skin looks and feels.',
  'Some simple ideas to go with your routine.',
];
export const WELLNESS_REMINDER = 'These are wellness suggestions that can help support how your skin looks and feels. Results vary from person to person. This is general skin wellness advice, not medical advice.';

export interface WellnessNote { concern_code: ConcernCode; level: 'mild' | 'moderate' | 'high'; source: 'questionnaire' | 'photo'; note: string; habit: string; product_external_ids: string[] }
export interface Wellness { intro: string; notes: WellnessNote[]; suggestions?: SuggestionOut[]; reminder: string }

/** Linked products: targeted care first (serums, eye care, exfoliants), basics (cleanser) last. */
export const CAT_RANK: Record<string, number> = { serums: 0, eye_care: 0, exfoliants: 1, moisturizers: 2, sunscreens: 3, cleansers: 4 };
const RANK = { mild: 1, moderate: 2, high: 3 } as const;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** One short wellness note per main concern, linked to the picked products that target it. At most 4. Null when there are no concerns. */
export function buildWellness(concerns: ConcernOut[], products: ProductOut[], seed: string, ai: AiWellness | null = null, suggestions: SuggestionOut[] = []): Wellness | null {
  if (concerns.length === 0 && suggestions.length === 0) return null;
  const top = [...concerns].sort((a, b) => RANK[b.level] - RANK[a.level]).slice(0, 4);
  const notes: WellnessNote[] = top.map((c) => {
    const noticed = pick(NOTICED[c.source], seed, `n:${c.code}`).replace('{level}', LEVEL_WORD[c.level]).replace('{w}', WORD[c.code]);
    const w = ai?.notes.get(c.code);
    return {
      concern_code: c.code, level: c.level, source: c.source,
      note: w ? w.note : `${cap(noticed)} ${pick(HELP[c.code], seed, `h:${c.code}`)}`,
      habit: w?.habit ?? pick(HABIT[c.code], seed, `b:${c.code}`),
      product_external_ids: products.filter((p) => p.concern_codes.includes(c.code)).sort((a, b) => (CAT_RANK[a.category] ?? 5) - (CAT_RANK[b.category] ?? 5)).map((p) => p.external_id).slice(0, 3),
    };
  });
  return { intro: ai?.intro ?? pick(notes.length ? INTRO : INTRO_NO_NOTES, seed, 'intro'), notes, ...(suggestions.length ? { suggestions } : {}), reminder: WELLNESS_REMINDER };
}
