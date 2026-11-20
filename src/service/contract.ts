// Contract v1.1 from the Clara backend developer ("Clara AI Service - What We Need From the AI Developer").
// Types, request validation and the error shape. No model or network code here.

export const SCHEMA_VERSION = '1.1';
export const CATEGORIES = ['cleansers', 'serums', 'moisturizers', 'sunscreens', 'exfoliants'] as const;
export type Category = (typeof CATEGORIES)[number];
export const CONCERN_CODES = [
  'acne_breakouts', 'dark_spots', 'dryness_dehydration', 'fine_lines', 'redness_sensitivity', 'uneven_texture',
] as const;
export type ConcernCode = (typeof CONCERN_CODES)[number];
export type Level = 'none' | 'mild' | 'moderate' | 'high';
const LEVELS = ['none', 'mild', 'moderate', 'high'];

export const CURRENCY_OF = { US: 'USD', CA: 'CAD' } as const;
export type Market = keyof typeof CURRENCY_OF;

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfter?: number;
  constructor(status: number, code: string, message: string, retryAfter?: number) {
    super(message);
    this.status = status; this.code = code; this.retryAfter = retryAfter;
  }
}

export interface Profile {
  age_range: string;
  skin_type: string | null;
  concerns: string[];
  sensitivity_level: string | null;
  primary_goal: string | null;
  current_routine: string | null;
  reaction_history: string | null;
  /** The person's own words. Untrusted: never used as an instruction, never put in a prompt. */
  reaction_details: string | null;
  avoid_codes: string[];
  monthly_budget: string | null;
  product_interests: string[];
}
/** Option 1: findings from the phone. Option 2: a signed link to the photo. */
export interface ScanFindings { kind: 'findings'; redness?: Level; shine?: Level; darkCircles?: Level; blemishes?: Level }
export interface ScanImage { kind: 'image'; image_url: string }
export interface ApiRequest {
  schema_version: string;
  request_id: string;
  market: Market;
  currency: string;
  profile: Profile;
  scan: ScanFindings | ScanImage | null;
  limits: { max_products: number; categories: Category[] };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (m: string) => new ApiError(400, 'BAD_REQUEST', m);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function optString(o: Record<string, unknown>, k: string, max = 80): string | null {
  const v = o[k];
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw bad(`profile.${k} must be a string or null`);
  return v.slice(0, max);
}
function optStrings(o: Record<string, unknown>, k: string): string[] {
  const v = o[k];
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.some((x) => typeof x !== 'string') || v.length > 30) throw bad(`profile.${k} must be a list of strings`);
  return (v as string[]).map((x) => x.slice(0, 60));
}

/** Validates the request body. Throws ApiError (400 or 422). Unknown extra fields are ignored. */
export function parseRequest(body: unknown, headerRequestId?: string | null): ApiRequest {
  if (!isObj(body)) throw bad('Body must be a JSON object.');
  if (typeof body.schema_version !== 'string' || !/^1\.\d+$/.test(body.schema_version)) throw bad('schema_version must be 1.x');
  if (typeof body.request_id !== 'string' || !UUID.test(body.request_id)) throw bad('request_id must be a UUID');
  if (headerRequestId && headerRequestId.toLowerCase() !== body.request_id.toLowerCase()) throw bad('X-Request-Id does not match request_id');
  if (typeof body.market !== 'string') throw bad('market is required');
  if (!(body.market in CURRENCY_OF)) throw new ApiError(422, 'UNSUPPORTED_MARKET', `Market ${body.market.slice(0, 8)} is not supported.`);
  const market = body.market as Market;
  if (body.currency !== CURRENCY_OF[market]) throw bad(`currency must be ${CURRENCY_OF[market]} for market ${market}`);

  if (!isObj(body.profile)) throw bad('profile is required');
  const p = body.profile;
  if (typeof p.age_range !== 'string' || !/^(under_18|(age_)?\d\d_(\d\d|plus))$/.test(p.age_range)) throw bad('profile.age_range is required and must look like age_25_34');
  const profile: Profile = {
    age_range: p.age_range,
    skin_type: optString(p, 'skin_type'),
    concerns: optStrings(p, 'concerns'),
    sensitivity_level: optString(p, 'sensitivity_level'),
    primary_goal: optString(p, 'primary_goal'),
    current_routine: optString(p, 'current_routine'),
    reaction_history: optString(p, 'reaction_history'),
    reaction_details: optString(p, 'reaction_details', 500),
    avoid_codes: optStrings(p, 'avoid_codes'),
    monthly_budget: optString(p, 'monthly_budget'),
    product_interests: optStrings(p, 'product_interests'),
  };

  let scan: ApiRequest['scan'] = null;
  if (body.scan !== null && body.scan !== undefined) {
    if (!isObj(body.scan)) throw bad('scan must be an object or null');
    const s = body.scan;
    if (typeof s.image_url === 'string') scan = { kind: 'image', image_url: s.image_url.slice(0, 2048) };
    else {
      const f: ScanFindings = { kind: 'findings' };
      for (const k of ['redness', 'shine', 'darkCircles', 'blemishes'] as const) {
        if (s[k] === undefined || s[k] === null) continue;
        if (typeof s[k] !== 'string' || !LEVELS.includes(s[k] as string)) throw bad(`scan.${k} must be none, mild, moderate or high`);
        f[k] = s[k] as Level;
      }
      scan = f;
    }
  }

  let max = 12;
  let categories: Category[] = [...CATEGORIES];
  if (body.limits !== undefined && body.limits !== null) {
    if (!isObj(body.limits)) throw bad('limits must be an object');
    if (body.limits.max_products !== undefined) {
      const m = body.limits.max_products;
      if (typeof m !== 'number' || !Number.isInteger(m) || m < 1 || m > 40) throw bad('limits.max_products must be 1 to 40');
      max = m;
    }
    if (body.limits.categories !== undefined) {
      const c = body.limits.categories;
      if (!Array.isArray(c) || c.some((x) => !CATEGORIES.includes(x as Category))) throw bad('limits.categories has an unknown category');
      categories = c as Category[];
    }
  }
  return { schema_version: body.schema_version, request_id: body.request_id, market, currency: body.currency as string, profile, scan, limits: { max_products: max, categories } };
}

// ---- Response ----
export interface ConcernOut { code: ConcernCode; level: 'mild' | 'moderate' | 'high'; source: 'questionnaire' | 'photo'; note: string }
export interface ProductOut {
  external_id: string;
  retailer: { name: string; domain: string };
  url: string; name: string; brand: string; category: Category;
  price: { amount: string; currency: string };
  compare_at_price: null;
  in_stock: boolean; checked_at: string; image_url: string | null;
  ingredients: string[] | null; description: string | null; how_to_use: string | null; cautions: string | null;
  routine: { periods: ('morning' | 'evening')[]; frequency: 'daily' | 'alternate_days' | '2_3_per_week' | 'weekly' };
  person_cautions: string[]; concern_codes: ConcernCode[]; reason: string; reason_codes: string[];
}
export interface ApiResponse {
  schema_version: '1.1'; request_id: string; model_version: string;
  confidence: 'high' | 'medium' | 'low'; summary: string; limitations: string[];
  analysis: {
    basis: 'questionnaire_only' | 'questionnaire_and_photo';
    skin_type: { value: string | null; source: 'questionnaire' | 'photo' };
    concerns: ConcernOut[]; summary: string; limitations: string[];
  };
  products: ProductOut[];
  safety: { refer_to_professional: boolean; reason: string | null };
}
