import type { CatalogItem } from '../types.ts';

/**
 * Generic (brand-free) cosmetic item types. Draft content: must be reviewed by a
 * qualified person before real use. No medicines, no prescription ingredients.
 */
export const CATALOG: CatalogItem[] = [
  { code: 'gentle_cleanser', label: 'Gentle cleanser', type: 'cleanser', ingredients: ['surfactants_mild'],
    targets: ['oiliness', 'dryness', 'redness', 'blemishes', 'texture', 'pigmentation'],
    active: false, time: ['am', 'pm'], blocked_if: {} },
  { code: 'barrier_moisturizer', label: 'Barrier-supporting moisturizer (ceramides)', type: 'moisturizer',
    ingredients: ['ceramides', 'glycerin'], targets: ['dryness', 'redness', 'texture'],
    active: false, time: ['am', 'pm'], blocked_if: {} },
  { code: 'light_moisturizer', label: 'Lightweight oil-free moisturizer', type: 'moisturizer',
    ingredients: ['glycerin', 'hyaluronic_acid'], targets: ['oiliness', 'blemishes', 'dryness'],
    active: false, time: ['am', 'pm'], blocked_if: {} },
  { code: 'spf30_sunscreen', label: 'Broad-spectrum sunscreen SPF 30+', type: 'sunscreen',
    ingredients: ['uv_filters'], targets: ['pigmentation', 'redness'],
    active: false, time: ['am'], blocked_if: {} },
  { code: 'niacinamide_serum', label: 'Niacinamide serum', type: 'treatment_serum', ingredients: ['niacinamide'],
    targets: ['blemishes', 'oiliness', 'pigmentation', 'redness', 'texture'],
    active: true, time: ['am', 'pm'], blocked_if: { recent_reaction: true } },
  { code: 'azelaic_acid_serum', label: 'Azelaic acid serum (cosmetic strength)', type: 'treatment_serum',
    ingredients: ['azelaic_acid'], targets: ['redness', 'blemishes', 'pigmentation'],
    active: true, time: ['am', 'pm'], blocked_if: { sensitive_skin: true, recent_reaction: true } },
  { code: 'bha_serum', label: 'Salicylic acid (BHA) leave-on', type: 'treatment_serum',
    ingredients: ['salicylic_acid'], targets: ['blemishes', 'oiliness', 'texture'],
    active: true, time: ['pm'],
    blocked_if: { under_18: true, pregnant_or_breastfeeding: true, sensitive_skin: true, recent_reaction: true },
    conflicts_with: ['retinol_serum'] },
  { code: 'vitamin_c_serum', label: 'Vitamin C serum', type: 'treatment_serum', ingredients: ['ascorbic_acid'],
    targets: ['pigmentation', 'texture'], active: true, time: ['am'],
    blocked_if: { sensitive_skin: true, recent_reaction: true } },
  { code: 'retinol_serum', label: 'Retinol serum (cosmetic strength)', type: 'treatment_serum',
    ingredients: ['retinol'], targets: ['texture', 'pigmentation', 'blemishes'], active: true, time: ['pm'],
    blocked_if: { under_18: true, pregnant_or_breastfeeding: true, sensitive_skin: true, recent_reaction: true },
    conflicts_with: ['bha_serum'] },
  { code: 'caffeine_eye_care', label: 'Caffeine eye care', type: 'eye_care', ingredients: ['caffeine'],
    targets: ['dark_circles'], active: false, time: ['am', 'pm'], blocked_if: { recent_reaction: true },
    conflicts_with: ['vitamin_c_eye_care'] },
  { code: 'vitamin_c_eye_care', label: 'Vitamin C eye care', type: 'eye_care', ingredients: ['ascorbic_acid'],
    targets: ['dark_circles'], active: true, time: ['am'], blocked_if: { sensitive_skin: true, recent_reaction: true },
    conflicts_with: ['caffeine_eye_care'] },
];
