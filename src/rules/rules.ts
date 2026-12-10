import { CATALOG } from './catalog.ts';
import type {
  Assessment, CatalogItem, FeatureCode, Observation, ProductType, Questionnaire, Routine, RoutineStep,
} from '../types.ts';

export const RULE_VERSION = '2026-11-24-draft';
export const DISCLAIMER =
  'AI results are estimates, not medical diagnoses. For persistent or worrying skin changes, see a dermatologist.';

const MIN_CONFIDENCE = 0.4;
const SEVERITY_RANK = { none: 0, unknown: 0, mild: 1, moderate: 2, marked: 3 } as const;
const MEDICAL_FEATURES: FeatureCode[] = ['blemishes', 'redness', 'pigmentation', 'pigment_patches'];
const STEP_ORDER: ProductType[] = ['cleanser', 'treatment_serum', 'eye_care', 'moisturizer', 'sunscreen'];

export interface Eligibility { eligible: CatalogItem[]; excluded: { item_code: string; reason: string }[] }

/** Safety/eligibility is decided here, in code. The model never sees or overrides this. */
export function filterEligible(q: Questionnaire, catalog: CatalogItem[] = CATALOG): Eligibility {
  const eligible: CatalogItem[] = [];
  const excluded: { item_code: string; reason: string }[] = [];
  const allergies = new Set(q.allergies.map((a) => a.toLowerCase()));

  for (const item of catalog) {
    const b = item.blocked_if;
    let reason: string | null = null;
    if (b.under_18 && q.age < 18) reason = 'not suitable under 18';
    else if (b.pregnant_or_breastfeeding && q.pregnant_or_breastfeeding) reason = 'avoided during pregnancy/breastfeeding';
    else if (b.sensitive_skin && q.sensitive_skin) reason = 'avoided for sensitive skin';
    else if (b.recent_reaction && q.recent_reaction) reason = 'avoided after a recent skin reaction';
    else {
      const hit = item.ingredients.find((i) => allergies.has(i.toLowerCase()));
      if (hit) reason = `allergy to ${hit}`;
    }
    if (reason) excluded.push({ item_code: item.code, reason });
    else eligible.push(item);
  }
  return { eligible, excluded };
}

/** Concerns to treat: confident observations of mild severity or worse, worst first. */
export function concerns(obs: Observation[]): FeatureCode[] {
  return obs
    .filter((o) => o.confidence >= MIN_CONFIDENCE && SEVERITY_RANK[o.severity] >= 1)
    .sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity] || b.confidence - a.confidence)
    .map((o) => o.feature_code);
}

export function maxActives(q: Questionnaire): number {
  return q.sensitive_skin || q.recent_reaction || q.age < 18 || q.starter_routine ? 1 : 2;
}

/** Observations derived from questionnaire answers. Lower authority than a confident scan result. */
export function selfReportedObservations(q: Questionnaire): Observation[] {
  const map = new Map<FeatureCode, Observation>();
  const add = (f: FeatureCode, severity: 'mild' | 'moderate', confidence: number, note: string) => {
    const cur = map.get(f);
    if (cur && SEVERITY_RANK[cur.severity] >= SEVERITY_RANK[severity]) return;
    map.set(f, { source: 'self_reported', feature_code: f, severity, confidence, note });
  };
  for (const f of q.self_reported_concerns ?? []) add(f, 'mild', 0.5, 'Reported by the customer');
  if (q.skin_type === 'oily' || q.skin_type === 'combination') add('oiliness', 'mild', 0.5, 'Self-reported skin type');
  if (q.skin_type === 'dry') add('dryness', 'mild', 0.5, 'Self-reported skin type');
  if (q.primary_goal_concern) add(q.primary_goal_concern, 'moderate', 0.6, 'Main goal of the customer');
  return [...map.values()];
}

const STRONG_NONE = 0.7; // phone readings are fixed at 0.7, so they count as real; a photo "none" below this does not

/** A confident scan observation wins per feature; otherwise the self-reported one is used. */
export function effectiveObservations(scan: Observation[], q: Questionnaire): Observation[] {
  const out = new Map<FeatureCode, Observation>();
  for (const o of scan) out.set(o.feature_code, { ...o, source: 'scan' });
  // With a usable scan, the scan leads: what the customer said still fills the gaps (features the scan cannot see), but ranks below scan findings.
  // The answers come from the customer and are certain; the scan is a prediction, so it only leads where it is confident.
  const scanLed = scan.some((o) => o.confidence >= MIN_CONFIDENCE && o.severity !== 'unknown');
  for (const s0 of selfReportedObservations(q)) {
    const s: Observation = scanLed ? { ...s0, severity: 'mild', confidence: Math.min(s0.confidence, 0.45) } : s0;
    const cur = out.get(s.feature_code);
    // A scan finding blocks the customer's own answer only when it is a real reading. A weak "none" (or any "none" on the customer's main goal)
    // is not enough to overrule what the customer told us: lighting and makeup can hide things.
    const weakNone = cur?.severity === 'none' && (cur.confidence < STRONG_NONE || s.feature_code === q.primary_goal_concern);
    if (!cur || cur.confidence < MIN_CONFIDENCE || weakNone) out.set(s.feature_code, s);
  }
  return [...out.values()];
}

function allowedByInterest(i: CatalogItem, q: Questionnaire): boolean {
  const ints = q.product_interests;
  if (!ints || ints.length === 0 || ints.includes('not_sure')) return true;
  if (i.code === 'bha_serum') return ints.includes('exfoliants');
  if (i.type === 'treatment_serum' || i.type === 'eye_care') return ints.includes('serums');
  return true; // cleanser, moisturizer and sunscreen are always part of the basic routine
}

/** Final dermatologist flag: the model can raise it; rules can force it; nothing lowers it. */
export function dermatologistNote(a: Assessment, q: Questionnaire) {
  // Only features that can have a medical side count here. Pronounced fine lines, dark circles, shine or pores are cosmetic and are not a reason to see a doctor.
  const marked = a.observations.find((o) => o.severity === 'marked' && o.confidence >= MIN_CONFIDENCE && MEDICAL_FEATURES.includes(o.feature_code));
  if (marked) {
    return { suggested: true, reason: `Marked ${marked.feature_code.replace('_', ' ')} observed; a dermatologist can assess this properly.` };
  }
  const patches = a.observations.find((o) => o.feature_code === 'pigment_patches' && SEVERITY_RANK[o.severity] >= 2 && o.confidence >= MIN_CONFIDENCE);
  if (patches) {
    return { suggested: true, reason: 'Larger darker patches can have several causes; a dermatologist can check them and advise.' };
  }
  if (q.recent_reaction) {
    return { suggested: true, reason: 'You reported a recent skin reaction; consider professional advice before trying new products.' };
  }
  return a.dermatologist_note;
}

/**
 * Weather nudges, smaller than any concern match (moisturizer: tie-break only): cold or dry air favours the richer ceramide cream, warm or humid air the light gel;
 * high UV favours SPF 50+, otherwise SPF 30+ stays the default. Without climate there is no nudge.
 */
export function weatherBonus(i: CatalogItem, q: Questionnaire): number {
  const c = q.climate;
  if (!c) return i.code === 'spf50_sunscreen' ? -1 : 0; // no weather: SPF 30 as before
  // Half a point: it only breaks ties, so oily skin keeps the light gel in winter and dry skin keeps the cream in summer when their own concerns say so.
  if (i.code === 'barrier_moisturizer') return c.heat === 'cold' || c.air === 'dry' ? 0.5 : 0;
  if (i.code === 'light_moisturizer') return c.heat === 'hot' || c.air === 'humid' ? 0.5 : 0;
  if (i.code === 'spf50_sunscreen') return c.uv === 'high' ? 2 : -1;
  return 0;
}

export function buildRoutine(a: Assessment, q: Questionnaire, catalog: CatalogItem[] = CATALOG): Routine {
  const { eligible, excluded } = filterEligible(q, catalog);
  const wanted = concerns(effectiveObservations(a.observations, q));
  const limit = maxActives(q);
  const byCode = new Map(eligible.map((i) => [i.code, i]));

  // Rank eligible treatment/eye items by how many of the customer's concerns they cover.
  // A concern the scan found counts double: the scan decides, the answers support.
  const fromScan = new Set(effectiveObservations(a.observations, q).filter((o) => o.source === 'scan' && o.confidence >= MIN_CONFIDENCE && SEVERITY_RANK[o.severity] >= 1).map((o) => o.feature_code));
  const score = (i: CatalogItem) =>
    wanted.reduce((s, c, idx) => (i.targets.includes(c) ? s + (wanted.length - idx) * (fromScan.has(c) ? 2 : 1) : s), 0);
  const optional = eligible
    .filter((i) => (i.type === 'treatment_serum' || i.type === 'eye_care') && score(i) > 0)
    .sort((x, y) => score(y) - score(x));
  for (const i of optional.filter((x) => !allowedByInterest(x, q))) {
    excluded.push({ item_code: i.code, reason: 'not in selected product interests' });
  }

  const chosen = new Set<string>();
  let actives = 0;
  for (const item of optional.filter((x) => allowedByInterest(x, q))) {
    if (item.active && actives >= limit) { excluded.push({ item_code: item.code, reason: 'active limit reached' }); continue; }
    const clash = (item.conflicts_with ?? []).find((c) => chosen.has(c));
    if (clash) { excluded.push({ item_code: item.code, reason: `not combined with ${clash}` }); continue; }
    chosen.add(item.code);
    if (item.active) actives += 1;
  }

  const pickBase = (type: ProductType, time: 'am' | 'pm'): CatalogItem | undefined => {
    const cands = eligible.filter((i) => i.type === type && i.time.includes(time));
    return cands.sort((x, y) => (score(y) + weatherBonus(y, q)) - (score(x) + weatherBonus(x, q)))[0];
  };
  const reasonFor = (i: CatalogItem): string => {
    const hit = wanted.filter((c) => i.targets.includes(c));
    return hit.length ? `Targets: ${hit.map((c) => c.replace('_', ' ')).join(', ')}` : 'Basic skin care step';
  };

  const make = (time: 'am' | 'pm'): RoutineStep[] => {
    const items: CatalogItem[] = [];
    for (const type of STEP_ORDER) {
      if (type === 'treatment_serum' || type === 'eye_care') {
        items.push(...[...chosen].map((c) => byCode.get(c)!).filter((i) => i.type === type && i.time.includes(time)));
      } else {
        const base = pickBase(type, time);
        if (base) items.push(base);
      }
    }
    return items.map((i, idx): RoutineStep => ({
      order: idx + 1, item_code: i.code, label: i.label, type: i.type, ingredients: i.ingredients, reason: reasonFor(i),
    }));
  };

  return { am: make('am'), pm: make('pm'), excluded };
}
