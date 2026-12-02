// Weather and season. The phone may send the real weather; if it sends nothing, the season is worked out from the country and today's date.
// Pure functions, no network. The numbers below are rules in code, not model output.
export type Season = 'summer' | 'winter' | 'spring' | 'autumn';
export const SEASONS: Season[] = ['summer', 'winter', 'spring', 'autumn'];

/** What the phone may send (all optional). */
/** country: two-letter code (US, CA, AU ...). With only a country sent, the season and weather are worked out from it and today's date. */
export interface EnvironmentIn { country?: string; season?: Season; temperature_c?: number; humidity_pct?: number; uv_index?: number }

export interface Climate {
  season: Season;
  heat: 'hot' | 'mild' | 'cold';
  air: 'humid' | 'dry' | 'normal';
  uv: 'high' | 'moderate' | 'low';
  /** sent_by_app: the phone gave season or readings. country_and_date: we worked the season out ourselves. */
  basis: 'sent_by_app' | 'country_and_date';
}

/** Countries whose seasons are the other way round (mostly south of the equator). Everything else is treated as northern hemisphere. */
const SOUTHERN = new Set(['AU', 'NZ', 'ZA', 'AR', 'CL', 'UY', 'PY', 'BO', 'LS', 'SZ', 'NA', 'BW']);
/** Countries near the equator: no real seasons, warm and humid with strong sun all year. */
const TROPICAL = new Set(['SG', 'MY', 'ID', 'TH', 'VN', 'PH', 'LK', 'BN', 'KH', 'EC', 'CO', 'VE', 'PA', 'CR', 'GH', 'NG', 'KE', 'UG', 'JM', 'DO', 'PR', 'HN', 'NI', 'GT']);
export const isTropical = (country?: string) => Boolean(country && TROPICAL.has(country.toUpperCase()));

/** Northern hemisphere (US, Canada ...): Dec-Feb winter, Mar-May spring, Jun-Aug summer, Sep-Nov autumn. Southern countries are 6 months apart. */
export function seasonFor(date: Date, country?: string): Season {
  const m = date.getUTCMonth() + 1;
  const north: Season = m === 12 || m <= 2 ? 'winter' : m <= 5 ? 'spring' : m <= 8 ? 'summer' : 'autumn';
  if (country && SOUTHERN.has(country.toUpperCase())) return ({ winter: 'summer', summer: 'winter', spring: 'autumn', autumn: 'spring' } as const)[north];
  return north;
}

export function climateFrom(env: EnvironmentIn | null | undefined, now: Date): Climate {
  const sent = Boolean(env && (env.season || env.temperature_c !== undefined || env.humidity_pct !== undefined || env.uv_index !== undefined));
  const tropical = !env?.season && isTropical(env?.country);
  const season = env?.season ?? (tropical ? 'summer' : seasonFor(now, env?.country));
  const t = env?.temperature_c;
  const heat: Climate['heat'] = t !== undefined ? (t >= 27 ? 'hot' : t <= 5 ? 'cold' : 'mild') : season === 'summer' ? 'hot' : season === 'winter' ? 'cold' : 'mild';
  const h = env?.humidity_pct;
  const air: Climate['air'] = h !== undefined ? (h >= 65 ? 'humid' : h <= 35 ? 'dry' : 'normal') : tropical ? 'humid' : season === 'winter' ? 'dry' : 'normal';
  const u = env?.uv_index;
  const uv: Climate['uv'] = u !== undefined ? (u >= 6 ? 'high' : u >= 3 ? 'moderate' : 'low') : heat === 'hot' ? 'high' : season === 'winter' ? 'low' : 'moderate';
  return { season, heat, air, uv, basis: sent ? 'sent_by_app' : 'country_and_date' };
}

/** One plain sentence for the response, so the app can show why advice changed. */
export function climateNote(c: Climate): string {
  const parts: string[] = [];
  if (c.heat === 'hot') parts.push('warm weather');
  if (c.heat === 'cold') parts.push('cold weather');
  if (c.air === 'humid') parts.push('humid air');
  if (c.air === 'dry') parts.push('dry air');
  if (c.uv === 'high') parts.push('high UV');
  const what = parts.length ? parts.join(', ') : 'mild weather';
  return `Picked with ${c.season} in mind (${what}).`;
}
