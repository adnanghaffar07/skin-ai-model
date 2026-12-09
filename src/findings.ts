import { explanationIsSafe } from './agent/safety.ts';
import { effectiveObservations, DISCLAIMER } from './rules/rules.ts';
import type { Assessment, FeatureCode, Observation, Questionnaire, Severity } from './types.ts';

export interface Finding {
  feature: FeatureCode;
  label: string;
  level: string;
  confidence_word: 'High' | 'Medium' | 'Low';
  explanation: string;
  basis: 'photo' | 'your answers';
}

export interface FindingsReport {
  headline: string;
  findings: Finding[];
  not_assessed: string[];
  dermatologist_note: { suggested: boolean; reason: string };
  limitations: string[];
  disclaimer: string;
}

const LABEL: Record<FeatureCode, string> = {
  blemishes: 'Blemishes', redness: 'Redness', pigmentation: 'Dark spots / uneven tone',
  dark_circles: 'Dark circles', texture: 'Texture', oiliness: 'Oiliness', dryness: 'Dryness',
  comedones: 'Blackheads / whiteheads', enlarged_pores: 'Enlarged pores', fine_lines: 'Fine lines', pigment_patches: 'Patchy pigmentation',
};
const LEVEL: Record<Severity, string> = {
  none: 'Not seen', mild: 'Mild', moderate: 'Moderate', marked: 'Pronounced', unknown: "Couldn't tell",
};
const MIN_CONFIDENCE = 0.4;

// Confidence is shown as a word on purpose: it is NOT an accuracy score.
const word = (c: number): 'High' | 'Medium' | 'Low' => (c >= 0.75 ? 'High' : c >= 0.5 ? 'Medium' : 'Low');

/** Plain-language findings for the customer. Deterministic; no model call. */
export function buildFindingsReport(
  a: Assessment, q: Questionnaire, derm: { suggested: boolean; reason: string },
): FindingsReport {
  const obs = effectiveObservations(a.observations, q);
  const seen: Observation[] = [];
  const notAssessed: string[] = [];
  for (const o of obs) {
    if (o.confidence < MIN_CONFIDENCE || o.severity === 'unknown') notAssessed.push(LABEL[o.feature_code]);
    else seen.push(o);
  }
  const order = { marked: 0, moderate: 1, mild: 2, none: 3, unknown: 4 } as const;
  seen.sort((x, y) => order[x.severity] - order[y.severity]);

  const findings: Finding[] = seen.map((o) => ({
    feature: o.feature_code,
    label: LABEL[o.feature_code],
    level: LEVEL[o.severity],
    confidence_word: word(o.confidence),
    explanation: o.note.length <= 300 && explanationIsSafe(o.note) ? o.note : 'Seen in your photo.',
    basis: o.source === 'self_reported' ? 'your answers' : 'photo',
  }));

  const present = findings.filter((f) => f.level !== 'Not seen');
  const headline = present.length === 0
    ? 'We did not notice any clear concerns.'
    : `We noticed: ${present.map((f) => `${f.label.toLowerCase()} (${f.level.toLowerCase()})`).join(', ')}.`;

  return {
    headline, findings, not_assessed: notAssessed, dermatologist_note: derm,
    limitations: a.limitations, disclaimer: DISCLAIMER,
  };
}
