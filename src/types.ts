export const FEATURE_CODES = [
  'blemishes', 'redness', 'pigmentation', 'dark_circles', 'texture', 'oiliness', 'dryness',
  // Added later: finer details and larger patches.
  'comedones', 'enlarged_pores', 'fine_lines', 'pigment_patches',
] as const;
export type FeatureCode = (typeof FEATURE_CODES)[number];

export const SEVERITIES = ['none', 'mild', 'moderate', 'marked', 'unknown'] as const;
export type Severity = (typeof SEVERITIES)[number];

export interface Observation {
  /** Set internally for questionnaire-derived observations; never accepted from the model. */
  source?: 'scan' | 'self_reported';
  feature_code: FeatureCode;
  severity: Severity;
  score?: number | null;
  confidence: number;
  note: string;
}

export interface Assessment {
  schema_version: '0.1';
  observations: Observation[];
  summary: string;
  limitations: string[];
  dermatologist_note: { suggested: boolean; reason: string };
  /** Problems with the photo itself (sunglasses, mask, bad light). Optional. */
  photo_quality?: { usable: boolean; issues: string[] };
}

export type SkinType = 'oily' | 'dry' | 'combination' | 'normal' | 'not_sure';
export type ProductInterest = 'cleansers' | 'moisturizers' | 'serums' | 'sunscreens' | 'exfoliants' | 'not_sure';

/** Rule inputs derived from the customer questionnaire (see questionnaire.ts). */
import type { Climate } from './rules/climate.ts';

export interface Questionnaire {
  /** Season and weather. Set by the service; the rules use it to choose between lighter and richer products and SPF 30 or 50. */
  climate?: Climate;
  age: number;
  sensitive_skin: boolean;
  pregnant_or_breastfeeding: boolean;
  recent_reaction: boolean;
  /** Ingredient codes the customer is allergic to, e.g. "niacinamide". */
  allergies: string[];
  skin_type?: SkinType;
  /** Concerns the customer reported themselves (used when there is no scan, or the scan is unsure). */
  self_reported_concerns?: FeatureCode[];
  /** The concern behind the customer's main goal; ranked first. */
  primary_goal_concern?: FeatureCode | null;
  /** "No routine" users get a starter routine with at most one active. */
  starter_routine?: boolean;
  product_interests?: ProductInterest[];
}

export type ProductType =
  | 'cleanser' | 'moisturizer' | 'sunscreen' | 'treatment_serum' | 'eye_care';

export interface CatalogItem {
  code: string;
  label: string;
  type: ProductType;
  ingredients: string[];
  /** Concerns this item helps with (cosmetic). */
  targets: FeatureCode[];
  /** An "active" counts toward the per-routine active limit. */
  active: boolean;
  time: ('am' | 'pm')[];
  blocked_if: {
    under_18?: boolean;
    pregnant_or_breastfeeding?: boolean;
    sensitive_skin?: boolean;
    recent_reaction?: boolean;
  };
  /** Items that must not appear in the same routine as this one. */
  conflicts_with?: string[];
}

export interface RoutineStep {
  order: number;
  item_code: string;
  label: string;
  type: ProductType;
  ingredients: string[];
  reason: string;
}

export interface Routine {
  am: RoutineStep[];
  pm: RoutineStep[];
  excluded: { item_code: string; reason: string }[];
}

export interface ScanInput {
  imageBytes: Uint8Array;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
}

export interface ScanResult {
  status: 'ok' | 'fallback';
  assessment: Assessment | null;
  routine: Routine | null;
  dermatologist_note: { suggested: boolean; reason: string };
  rule_version: string;
  provider: string;
  disclaimer: string;
  errors: string[];
  /** Plain-language findings for the customer. */
  findings?: import('./findings.ts').FindingsReport;
}
