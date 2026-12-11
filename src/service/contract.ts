// Contract v1.1 from the Clara backend developer ("Clara AI Service - What We Need From the AI Developer").
import { normalizeIssues, type PhotoIssue } from './photo.ts';
import { SEASONS, type EnvironmentIn, type Climate } from '../rules/climate.ts';
import { EXTRA_CATEGORIES } from '../rules/extras.ts';
// Types, request validation and the error shape. No model or network code here.

export const SCHEMA_VERSION = '1.1';
export const CATEGORIES = ['cleansers', 'serums', 'moisturizers', 'sunscreens', 'exfoliants', 'eye_care'] as const;
/** Skin care categories are the default. Makeup, hair, body and nail categories (EXTRA_CATEGORIES) appear only when the caller lists them. */
export type Category = (typeof CATEGORIES)[number] | (typeof EXTRA_CATEGORIES)[number];
export const CONCERN_CODES = [
  'acne_breakouts', 'dark_spots', 'dryness_dehydration', 'fine_lines', 'redness_sensitivity', 'uneven_texture',
  'oiliness_shine', 'dark_circles',
  // Added with the extended scan (the Clara backend must accept these three).
  'comedones', 'enlarged_pores', 'patchy_pigmentation',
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
  /** Products already on the person's shelf. Optional: older callers do not send it. */
  owned_products: OwnedProduct[];
}
export interface OwnedProduct { name: string; brand: string | null; category: string | null; catalogue_product_id: string | null }
/** Option 1: findings from the phone. Option 2: a signed link to the photo. */
export const ANGLES = ['front', 'left', 'right', 'up', 'down'] as const;
export type Angle = (typeof ANGLES)[number];
export interface ScanFindings { kind: 'findings'; angle?: Angle; photo_issues?: PhotoIssue[]; redness?: Level; shine?: Level; darkCircles?: Level; blemishes?: Level; darkSpots?: Level; comedones?: Level; pores?: Level; fineLines?: Level; patches?: Level }
export interface ScanImage { kind: 'image'; angle?: Angle; image_url: string }
/** One continuous scan: several frames (one per angle), combined by us into one result. At most 8 frames; at most 3 photos are read. */
export interface ScanFrames { kind: 'frames'; frames: (ScanFindings | ScanImage)[] }
export interface ApiRequest {
  schema_version: string;
  request_id: string;
  market: Market;
  currency: string;
  profile: Profile;
  scan: ScanFindings | ScanImage | ScanFrames | null;
  /** Optional (added after v1.1): country and weather. With nothing sent, the season is worked out from the country and today's date. */
  environment: EnvironmentIn | null;
  limits: { max_products: number; categories: Category[]; include_out_of_stock?: boolean };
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

function parseOwned(v: unknown): OwnedProduct[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > 60) throw bad('profile.owned_products must be a list of at most 60 items');
  const s = (x: unknown, max: number) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : null);
  return v.map((o) => {
    if (!isObj(o) || !s(o.name, 120)) throw bad('each owned product needs a name');
    return { name: s(o.name, 120)!, brand: s(o.brand, 80), category: s(o.category, 40), catalogue_product_id: s(o.catalogue_product_id, 80) };
  });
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
    owned_products: parseOwned(p.owned_products),
  };

  const parseOneScan = (s: Record<string, unknown>, where: string): ScanFindings | ScanImage => {
    const angle = typeof s.angle === 'string' && (ANGLES as readonly string[]).includes(s.angle) ? (s.angle as Angle) : undefined;
    if (typeof s.image_url === 'string') return { kind: 'image', image_url: s.image_url.slice(0, 2048), ...(angle ? { angle } : {}) };
    const f: ScanFindings = { kind: 'findings', ...(angle ? { angle } : {}) };
    for (const k of ['redness', 'shine', 'darkCircles', 'blemishes', 'darkSpots', 'comedones', 'pores', 'fineLines', 'patches'] as const) {
      if (s[k] === undefined || s[k] === null) continue;
      if (typeof s[k] !== 'string' || !LEVELS.includes(s[k] as string)) throw bad(`${where}.${k} must be none, mild, moderate or high`);
      f[k] = s[k] as Level;
    }
    const pi = normalizeIssues(s.photo_issues);
    if (pi.length) f.photo_issues = pi;
    return f;
  };
  let scan: ApiRequest['scan'] = null;
  if (body.scan !== null && body.scan !== undefined) {
    if (!isObj(body.scan)) throw bad('scan must be an object or null');
    const s = body.scan;
    if (s.frames !== undefined && s.frames !== null) {
      if (!Array.isArray(s.frames) || s.frames.length < 1 || s.frames.length > 8) throw bad('scan.frames must be a list of 1 to 8 frames');
      scan = { kind: 'frames', frames: s.frames.map((fr, i) => { if (!isObj(fr)) throw bad(`scan.frames[${i}] must be an object`); return parseOneScan(fr, `scan.frames[${i}]`); }) };
    } else scan = parseOneScan(s, 'scan');
  }

  let environment: EnvironmentIn | null = null;
  if (body.environment !== undefined && body.environment !== null) {
    if (!isObj(body.environment)) throw bad('environment must be an object or null');
    const e = body.environment;
    const env: EnvironmentIn = {};
    if (e.country !== undefined && e.country !== null) {
      if (typeof e.country !== 'string') throw bad('environment.country must be a two-letter country code such as US or CA');
      if (/^[A-Za-z]{2}$/.test(e.country)) env.country = e.country.toUpperCase(); // anything else is ignored: the season is then worked out as for the northern hemisphere
    }
    if (e.season !== undefined && e.season !== null) {
      if (typeof e.season !== 'string' || !SEASONS.includes(e.season as never)) throw bad('environment.season must be summer, winter, spring or autumn');
      env.season = e.season as EnvironmentIn['season'];
    }
    const num = (k: 'temperature_c' | 'humidity_pct' | 'uv_index', lo: number, hi: number) => {
      const v = e[k];
      if (v === undefined || v === null) return;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < lo || v > hi) throw bad(`environment.${k} must be a number from ${lo} to ${hi}`);
      env[k] = v;
    };
    num('temperature_c', -60, 60); num('humidity_pct', 0, 100); num('uv_index', 0, 15);
    environment = env;
  }

  let max = 12;
  let categories: Category[] = [...CATEGORIES];
  let includeOutOfStock = true; // the app has a wishlist: out-of-stock products are sent too, marked in_stock false (send false to hide them)
  if (body.limits !== undefined && body.limits !== null) {
    if (!isObj(body.limits)) throw bad('limits must be an object');
    if (body.limits.max_products !== undefined) {
      const m = body.limits.max_products;
      if (typeof m !== 'number' || !Number.isInteger(m) || m < 1 || m > 40) throw bad('limits.max_products must be 1 to 40');
      max = m;
    }
    if (body.limits.categories !== undefined) {
      const c = body.limits.categories;
      if (!Array.isArray(c) || c.some((x) => !([...CATEGORIES, ...EXTRA_CATEGORIES] as readonly string[]).includes(x as string))) throw bad('limits.categories has an unknown category');
      categories = c as Category[];
    }
    if (body.limits.include_out_of_stock !== undefined && body.limits.include_out_of_stock !== null) {
      if (typeof body.limits.include_out_of_stock !== 'boolean') throw bad('limits.include_out_of_stock must be true or false');
      includeOutOfStock = body.limits.include_out_of_stock;
    }
  }
  return { schema_version: body.schema_version, request_id: body.request_id, market, currency: body.currency as string, profile, scan, environment, limits: { max_products: max, categories, include_out_of_stock: includeOutOfStock } };
}

// ---- Response ----
export interface ConcernOut { code: ConcernCode; level: 'mild' | 'moderate' | 'high'; source: 'questionnaire' | 'photo'; note: string }
export interface RoutineStepOut { order: number; item_code: string; label: string; why: string; product_external_ids: string[] }
export const SUGGESTION_TOPICS = ['goal', 'lifestyle', 'season', 'sun', 'sleep', 'hydration', 'stress', 'diet'] as const;
export type SuggestionTopic = (typeof SUGGESTION_TOPICS)[number];
/** One wellness idea that goes beyond the concern notes: the customer's goal, everyday life or the season. */
export interface SuggestionOut { topic: SuggestionTopic; title: string; text: string; product_external_ids: string[] }
export interface ProductOut {
  external_id: string;
  retailer: { name: string; domain: string };
  url: string; name: string; brand: string; category: Category;
  price: { amount: string; currency: string };
  compare_at_price: null;
  /** false for an out-of-stock product: it can go to the wishlist but not the cart. */
  can_add_to_cart: boolean;
  in_stock: boolean; checked_at: string; image_url: string | null;
  /** Fragrance, retinol, exfoliating acids, essential oils found in the ingredient list (or, when no list is known, in the name and description). */
  ingredient_flags: ('fragrance' | 'retinol' | 'exfoliating_acid' | 'essential_oil')[];
  /** 'ingredient_list': flags are from the full list, so a missing flag means not present. 'name_and_description': a missing flag does NOT prove it is absent. */
  ingredient_flags_basis: 'ingredient_list' | 'name_and_description';
  ingredients: string[] | null; description: string | null; how_to_use: string | null; cautions: string | null;
  routine: { periods: ('morning' | 'evening')[]; frequency: 'daily' | 'alternate_days' | '2_3_per_week' | 'weekly' };
  person_cautions: string[]; concern_codes: ConcernCode[]; reason: string; reason_codes: string[];
  /** One short wellness line: what steady use can help support (for example hydration). Cosmetic wording, no guaranteed result. Null when there is none. Show it near the product; it is not a promise. */
  wellness_tip: string | null;
}
export interface ApiResponse {
  schema_version: '1.1'; request_id: string; model_version: string;
  confidence: 'high' | 'medium' | 'low'; summary: string; limitations: string[];
  analysis: {
    /** Problems found with the photo (for example eyes_covered). Empty when the photo was fine or not used. */
    photo_issues: PhotoIssue[];
    basis: 'questionnaire_only' | 'questionnaire_and_photo';
    /** Only when the phone sent scan.frames: how many frames were combined into this result. */
    scan?: { frames_used: number; frames_total: number };
    /** What the scan itself saw, neutral and complete: every feature it assessed, including "none" (not seen) and "unknown" (could not tell). Only when a scan was used. Show it first; the picks follow from it. */
    scan_results?: { code: string; level: 'none' | 'mild' | 'moderate' | 'high' | 'unknown'; confidence: 'high' | 'medium' | 'low' }[];
    skin_type: { value: string | null; source: 'questionnaire' | 'photo' };
    concerns: ConcernOut[]; summary: string; limitations: string[];
    /** The season and weather the picks were made for. basis says whether the phone sent it or we worked it out. */
    environment: Climate & { note: string };
    /** The routine in order: morning steps and evening steps. Each step lists the picked products for it (in the order of products[]). Steps with no product (store had none, category not asked) are left out. Absent only when nothing was picked. */
    routine?: { morning: RoutineStepOut[]; evening: RoutineStepOut[] };
    /** Wellness notes: what we noted per main concern, how the routine can help support it, one everyday habit, and the picked products that target it. Words differ between requests. Show them as soft hints, never as a promise. Always sent now; notes can be an empty list when there are no concerns. suggestions: 3 to 4 ideas beyond the concern notes (goal, season, everyday habits), same safe wording, show word for word. */
    wellness?: { intro: string; notes: { concern_code: ConcernCode; level: 'mild' | 'moderate' | 'high'; source: 'questionnaire' | 'photo'; note: string; habit: string; product_external_ids: string[] }[]; suggestions?: SuggestionOut[]; reminder: string };
  };
  products: ProductOut[];
  safety: { refer_to_professional: boolean; reason: string | null };
}

/** POST /v1/product-check: fresh price and stock for products we returned earlier. */
export interface CheckRequest { request_id: string; external_ids: string[] }
export function parseCheck(body: unknown): CheckRequest {
  if (!isObj(body)) throw bad('Body must be a JSON object.');
  if (typeof body.request_id !== 'string' || !UUID.test(body.request_id)) throw bad('request_id must be a UUID');
  if (body.market !== undefined && body.market !== 'US') throw bad('market must be US');
  const ids = body.external_ids;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 50) throw bad('external_ids must be a list of 1 to 50 ids');
  if (!ids.every((i) => typeof i === 'string' && i.length > 0 && i.length <= 80)) throw bad('each external_id must be a text of at most 80 characters');
  return { request_id: body.request_id, external_ids: [...new Set(ids as string[])] };
}
