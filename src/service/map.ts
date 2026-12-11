// Turns the contract's profile codes into our own rule inputs, and photo findings into an assessment.
import { toRuleInputs, type QuestionnaireAnswers } from '../questionnaire.ts';
import type { Assessment, FeatureCode, Observation, ProductInterest, Questionnaire } from '../types.ts';
import type { Profile, ScanFindings } from './contract.ts';

const norm = (s: string | null) => (s ?? '').toLowerCase();

export function ageRange(a: string): QuestionnaireAnswers['age_range'] {
  if (a === 'under_18') return 'under_18';
  const lower = Number(/(\d\d)_/.exec(a)?.[1] ?? 99);
  return lower >= 55 ? '55_plus' : lower >= 45 ? '45_54' : lower >= 35 ? '35_44' : lower >= 25 ? '25_34' : lower >= 18 ? '18_24' : 'under_18';
}
const CONCERN_IN: Record<string, QuestionnaireAnswers['concerns'][number]> = {
  acne_breakouts: 'acne', dark_spots: 'dark_spots', dryness_dehydration: 'dryness',
  fine_lines: 'fine_lines', redness_sensitivity: 'redness', uneven_texture: 'texture',
  comedones: 'comedones', enlarged_pores: 'enlarged_pores', patchy_pigmentation: 'patchy_pigmentation', dark_circles: 'dark_circles',
};
const INTERESTS: ProductInterest[] = ['cleansers', 'moisturizers', 'serums', 'sunscreens', 'exfoliants', 'not_sure'];
const BUDGET: Record<string, number | null> = { under_20: 20, '20_50': 50, '50_100': 100, '100_plus': null, no_budget: null };

export function goalKind(goal: string): 'breakouts' | 'hydration' | 'dark_spots' | 'fine_lines' | 'maintain' | 'healthy_routine' {
  const g = goal.toLowerCase();
  return /(breakout|acne)/.test(g) ? 'breakouts' : /(hydrat|dry)/.test(g) ? 'hydration'
    : /(dark|spot|tone|even)/.test(g) ? 'dark_spots' : /(fine|line|age|wrinkle)/.test(g) ? 'fine_lines'
    : /maintain/.test(g) ? 'maintain' : 'healthy_routine';
}

export interface Mapped {
  questionnaire: Questionnaire;
  notes: string[];
  avoidFragrance: boolean;
  avoidEssentialOils: boolean;
  /** Whole-routine monthly ceiling in store prices, before Clara's markup. null = no ceiling. */
  budgetCap: number | null;
  fineLines: boolean;
  uneven: boolean;
  /** Reaction mentions that are never shown back to the person. */
  severeReaction: boolean;
  severeReactionText: boolean;
}

export const SEVERE = /\b(swell\w*|blister\w*|hives|trouble breathing|can'?t breathe|difficulty breathing|short(ness)? of breath|throat|anaphyla\w*|bleed\w*|oozing|pus|spreading|infect\w*|burn\w* (that )?(does(n'?t| not)|won'?t|will not) (ease|stop|go away)|changing (mole|spot)|new (mole|growth)|unusual (spot|mole))\b/i;

export function mapProfile(p: Profile): Mapped {
  const notes: string[] = [];
  const st = norm(p.skin_type);
  const sens = norm(p.sensitivity_level);
  const hist = norm(p.reaction_history);
  const goal = norm(p.primary_goal);
  const details = p.reaction_details ?? '';

  const concerns = p.concerns.map((c) => CONCERN_IN[c]).filter((c): c is NonNullable<typeof c> => Boolean(c));
  const answers: QuestionnaireAnswers = {
    age_range: ageRange(p.age_range),
    skin_type: (['oily', 'dry', 'combination', 'normal'].includes(st) ? st : 'not_sure') as QuestionnaireAnswers['skin_type'],
    concerns,
    sensitivity: /very/.test(sens) ? 'very' : /sometimes/.test(sens) ? 'sometimes' : /(rare|not_sens|never|none)/.test(sens) ? 'rarely' : 'not_sure',
    goal: goalKind(goal),
    routine: (['none', 'cleanser_only', 'cleanser_moisturizer', 'cleanser_moisturizer_spf', 'multiple'].includes(norm(p.current_routine))
      ? norm(p.current_routine) : 'multiple') as QuestionnaireAnswers['routine'],
    reactions: /unknown/.test(hist) ? 'unknown_cause' : /know/.test(hist) ? 'known' : /(none|^no)/.test(hist) ? 'none' : 'not_sure',
    reaction_details: details,
    product_interests: (p.product_interests.filter((i) => INTERESTS.includes(i as ProductInterest)) as ProductInterest[]),
    scan_choice: 'no',
  };
  if (answers.product_interests.length === 0) answers.product_interests = ['not_sure'];
  const m = toRuleInputs(answers);
  notes.push(...m.notes);
  const q = m.questionnaire;
  if (st === 'sensitive') { q.sensitive_skin = true; notes.push('Skin type "sensitive": treated as sensitive skin.'); }
  if (p.avoid_codes.includes('retinol') && !q.allergies.includes('retinol')) q.allergies.push('retinol');

  return {
    questionnaire: q, notes,
    avoidFragrance: p.avoid_codes.includes('fragrance') || /(fragrance|parfum|perfume|scent)/i.test(details),
    avoidEssentialOils: p.avoid_codes.includes('essential_oils') || /essential oil/i.test(details),
    budgetCap: BUDGET[p.monthly_budget ?? ''] ?? null,
    fineLines: p.concerns.includes('fine_lines'),
    uneven: p.concerns.includes('uneven_texture'),
    severeReaction: SEVERE.test(details) || SEVERE.test(p.concerns.join(' ')),
    severeReactionText: SEVERE.test(details),
  };
}

const LEVEL_TO_SEVERITY = { none: 'none', mild: 'mild', moderate: 'moderate', high: 'marked' } as const;
const FIELD_TO_FEATURE: ['redness' | 'shine' | 'darkCircles' | 'blemishes' | 'darkSpots' | 'comedones' | 'pores' | 'fineLines' | 'patches', FeatureCode][] = [
  ['redness', 'redness'], ['blemishes', 'blemishes'], ['darkCircles', 'dark_circles'], ['shine', 'oiliness'], ['darkSpots', 'pigmentation'],
  ['comedones', 'comedones'], ['pores', 'enlarged_pores'], ['fineLines', 'fine_lines'], ['patches', 'pigment_patches'],
];

/** Photo findings sent by the phone (Option 1) -> our assessment shape. Confidence is fixed: the phone sends none. */
export function findingsToAssessment(f: ScanFindings): Assessment {
  const observations: Observation[] = [];
  for (const [field, feature] of FIELD_TO_FEATURE) {
    const level = f[field];
    if (!level) continue;
    observations.push({
      feature_code: feature, severity: LEVEL_TO_SEVERITY[level], score: null, confidence: 0.7,
      note: `Reported by the phone scan: ${level === 'none' ? 'not seen' : level}.`,
    });
  }
  return {
    schema_version: '0.1', observations,
    summary: 'Findings from the phone scan.', limitations: ['Only the readings the phone sends are used: redness, shine, dark circles, blemishes, dark spots, blackheads/whiteheads, pores, fine lines and patchy pigmentation.'],
    dermatologist_note: { suggested: false, reason: '' },
    ...(f.photo_issues?.length ? { photo_quality: { usable: true, issues: f.photo_issues } } : {}),
  };
}
