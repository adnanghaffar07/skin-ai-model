import type { FeatureCode, ProductInterest, Questionnaire, SkinType } from './types.ts';

/** Raw answers from the 10-question pre-registration questionnaire (plus the pregnancy answer it does not ask yet). */
export interface QuestionnaireAnswers {
  age_range: 'under_18' | '18_24' | '25_34' | '35_44' | '45_54' | '55_plus';
  skin_type: SkinType;
  concerns: ('acne' | 'dark_spots' | 'dryness' | 'fine_lines' | 'redness' | 'texture' | 'comedones' | 'enlarged_pores' | 'patchy_pigmentation' | 'dark_circles' | 'none')[];
  sensitivity: 'very' | 'sometimes' | 'rarely' | 'not_sure';
  goal: 'breakouts' | 'hydration' | 'dark_spots' | 'fine_lines' | 'healthy_routine' | 'maintain';
  routine: 'none' | 'cleanser_only' | 'cleanser_moisturizer' | 'cleanser_moisturizer_spf' | 'multiple';
  reactions: 'known' | 'unknown_cause' | 'none' | 'not_sure';
  reaction_details?: string;
  /** Not used yet: no prices exist for generic items. */
  monthly_budget?: string;
  product_interests: ProductInterest[];
  scan_choice: 'yes' | 'no';
  /** Not in the current questionnaire. When missing it is ignored (treated as "no") per team-lead scope. */
  pregnant_or_breastfeeding?: 'yes' | 'no';
}

/** Lower bound of each range; "under 18" maps to 17 so under-18 rules apply. */
const AGE: Record<QuestionnaireAnswers['age_range'], number> = {
  under_18: 17, '18_24': 18, '25_34': 25, '35_44': 35, '45_54': 45, '55_plus': 55,
};

const CONCERN: Record<string, FeatureCode | null> = {
  acne: 'blemishes', dark_spots: 'pigmentation', dryness: 'dryness',
  fine_lines: 'fine_lines', redness: 'redness', texture: 'texture', none: null,
  comedones: 'comedones', enlarged_pores: 'enlarged_pores', patchy_pigmentation: 'pigment_patches', dark_circles: 'dark_circles',
};
const GOAL: Record<QuestionnaireAnswers['goal'], FeatureCode | null> = {
  breakouts: 'blemishes', hydration: 'dryness', dark_spots: 'pigmentation', fine_lines: 'fine_lines',
  healthy_routine: null, maintain: null,
};

/** Free-text reaction details -> ingredient codes used in the catalog. */
const KEYWORDS: [RegExp, string[]][] = [
  [/retin|adapalene/i, ['retinol']],
  [/salicylic|\bbha\b/i, ['salicylic_acid']],
  [/vitamin\s*c|ascorbic/i, ['ascorbic_acid']],
  [/niacinamide/i, ['niacinamide']],
  [/azelaic/i, ['azelaic_acid']],
  [/caffeine/i, ['caffeine']],
  [/ceramide/i, ['ceramides']],
  [/glycerin|glycerol/i, ['glycerin']],
  [/hyaluron/i, ['hyaluronic_acid']],
  [/sunscreen|\bspf\b|uv filter|oxybenzone|avobenzone/i, ['uv_filters']],
  [/cleanser|face wash|sulfate|surfactant/i, ['surfactants_mild']],
];

export function mapReactionText(text: string): { ingredients: string[]; unmapped: boolean } {
  const ingredients = new Set<string>();
  for (const [re, codes] of KEYWORDS) if (re.test(text)) codes.forEach((c) => ingredients.add(c));
  return { ingredients: [...ingredients], unmapped: text.trim().length > 0 && ingredients.size === 0 };
}

export interface MappedQuestionnaire { questionnaire: Questionnaire; notes: string[] }

/** Converts raw answers into rule inputs. Every conservative assumption is listed in `notes`. */
export function toRuleInputs(a: QuestionnaireAnswers): MappedQuestionnaire {
  const notes: string[] = [];

  let sensitive = a.sensitivity === 'very' || a.sensitivity === 'sometimes';
  let allergies: string[] = [];

  if (a.reactions === 'known') {
    const m = mapReactionText(a.reaction_details ?? '');
    allergies = m.ingredients;
    if (m.unmapped || m.ingredients.length === 0) {
      sensitive = true;
      notes.push('Reaction details could not be matched to an ingredient: treated as sensitive skin.');
    }
  } else if (a.reactions === 'unknown_cause') {
    sensitive = true;
    notes.push('Reaction with unknown cause: treated as sensitive skin.');
  }

  // Pregnancy is out of scope for now: only applied if an answer of "yes" is ever supplied.
  const pregnant = a.pregnant_or_breastfeeding === 'yes';

  const self = new Set<FeatureCode>();
  for (const c of a.concerns) {
    const f = CONCERN[c];
    if (f) self.add(f);
  }

  return {
    notes,
    questionnaire: {
      age: AGE[a.age_range],
      sensitive_skin: sensitive,
      pregnant_or_breastfeeding: pregnant,
      recent_reaction: false,
      allergies,
      skin_type: a.skin_type,
      self_reported_concerns: [...self],
      primary_goal_concern: GOAL[a.goal],
      starter_routine: a.routine === 'none',
      product_interests: a.product_interests,
    },
  };
}
