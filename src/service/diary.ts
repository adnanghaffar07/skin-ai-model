// POST /v1/diary-insights: summary of about 28 days of diary entries, things "noted together" (never a cause),
// routine checks, and a refer-to-professional flag. Rules only, no model: wording is fixed and cannot claim causation.
import { ApiError, CONCERN_CODES, type ConcernCode } from './contract.ts';
import { SEVERE } from './map.ts';

export interface DiaryEntry {
  date: string; comfort: number | null; concerns: { code: ConcernCode; severity: 1 | 2 | 3 }[];
  morning: boolean; evening: boolean; newProducts: string | null; reaction: 'none' | 'mild' | 'severe'; note: string;
}
export interface DiaryRequest { schema_version: string; request_id: string; entries: DiaryEntry[]; routine_products: string[] }
export interface DiaryResponse {
  schema_version: '1.0'; request_id: string; model_version: string; summary: string;
  associations: { text: string; dates: string[] }[]; suggested_checks: string[];
  safety: { refer_to_professional: boolean; reason: string | null }; limitations: string[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const bad = (m: string) => new ApiError(400, 'BAD_REQUEST', m);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const DAY = 86_400_000;

export function parseDiary(body: unknown): DiaryRequest {
  if (!isObj(body)) throw bad('Body must be a JSON object.');
  if (typeof body.schema_version !== 'string' || !/^1\.\d+$/.test(body.schema_version)) throw bad('schema_version must be 1.x');
  if (typeof body.request_id !== 'string' || !UUID.test(body.request_id)) throw bad('request_id must be a UUID');
  if (!Array.isArray(body.entries) || body.entries.length < 1 || body.entries.length > 62) throw bad('entries must be a list of 1 to 62 items');
  const entries = body.entries.map((e, i): DiaryEntry => {
    if (!isObj(e)) throw bad(`entries[${i}] must be an object`);
    if (typeof e.date !== 'string' || !/^\d{4}-\d\d-\d\d/.test(e.date) || Number.isNaN(Date.parse(e.date.slice(0, 10)))) throw bad(`entries[${i}].date must be YYYY-MM-DD`);
    const comfort = e.skin_comfort ?? null;
    if (comfort !== null && (typeof comfort !== 'number' || !Number.isInteger(comfort) || comfort < 1 || comfort > 5)) throw bad(`entries[${i}].skin_comfort must be 1 to 5`);
    const concerns = (Array.isArray(e.concerns) ? e.concerns : []).slice(0, 12).map((c) => {
      if (!isObj(c) || !CONCERN_CODES.includes(c.code as ConcernCode) || ![1, 2, 3].includes(c.severity as number)) throw bad(`entries[${i}].concerns needs a known code and severity 1 to 3`);
      return { code: c.code as ConcernCode, severity: c.severity as 1 | 2 | 3 };
    });
    const r = isObj(e.reaction) ? e.reaction : {};
    const level = r.level ?? 'none';
    if (!['none', 'mild', 'severe'].includes(level as string)) throw bad(`entries[${i}].reaction.level must be none, mild or severe`);
    const routine = isObj(e.routine) ? e.routine : {};
    return {
      date: e.date.slice(0, 10), comfort: comfort as number | null, concerns,
      morning: routine.morning === true, evening: routine.evening === true,
      newProducts: typeof e.new_products === 'string' && e.new_products.trim() ? e.new_products.trim().slice(0, 200) : null,
      reaction: level as DiaryEntry['reaction'], note: typeof r.note === 'string' ? r.note.slice(0, 500) : '',
    };
  }).sort((a, b) => a.date.localeCompare(b.date));
  const rp = body.routine_products ?? body.current_routine_products;
  const routine_products = Array.isArray(rp) ? rp.filter((x): x is string => typeof x === 'string').slice(0, 30).map((x) => x.slice(0, 80)) : [];
  return { schema_version: body.schema_version, request_id: body.request_id, entries, routine_products };
}

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
/** Product names come from free text: keep only plain characters so nothing odd is echoed back. */
const safeName = (s: string) => s.replace(/[^\p{L}\p{N} .&'%+-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
const WORD: Record<ConcernCode, string> = {
  acne_breakouts: 'breakouts', dark_spots: 'dark spots', dryness_dehydration: 'dryness', fine_lines: 'fine lines',
  redness_sensitivity: 'redness', uneven_texture: 'uneven texture', oiliness_shine: 'shine', dark_circles: 'dark circles',
  comedones: 'blackheads and whiteheads', enlarged_pores: 'enlarged pores', patchy_pigmentation: 'patchy pigmentation',
};

export function buildDiaryInsights(req: DiaryRequest, modelVersion: string): DiaryResponse {
  const E = req.entries;
  const n = E.length;
  const span = Math.round((Date.parse(E[n - 1]!.date) - Date.parse(E[0]!.date)) / DAY) + 1;
  const parts: string[] = [`${n} diary ${n === 1 ? 'entry' : 'entries'} over ${span} ${span === 1 ? 'day' : 'days'}.`];

  // Comfort trend: first half vs second half.
  const rated = E.filter((e) => e.comfort !== null);
  if (rated.length >= 6) {
    const h = Math.floor(rated.length / 2);
    const a = avg(rated.slice(0, h).map((e) => e.comfort!))!;
    const b = avg(rated.slice(h).map((e) => e.comfort!))!;
    parts.push(b - a >= 0.5 ? 'Skin comfort scores were higher in the later entries.' : a - b >= 0.5 ? 'Skin comfort scores were lower in the later entries.' : 'Skin comfort scores stayed about the same.');
  }
  // Routine consistency.
  const mornings = E.filter((e) => e.morning).length;
  const evenings = E.filter((e) => e.evening).length;
  const done = Math.round(((mornings + evenings) / (2 * n)) * 100);
  parts.push(`The routine was marked done for about ${done}% of mornings and evenings.`);
  // Most frequent concern.
  const freq = new Map<ConcernCode, { days: number; sum: number }>();
  for (const e of E) for (const c of e.concerns) { const f = freq.get(c.code) ?? { days: 0, sum: 0 }; f.days++; f.sum += c.severity; freq.set(c.code, f); }
  const top = [...freq.entries()].sort((x, y) => y[1].days - x[1].days)[0];
  if (top && top[1].days >= 3) parts.push(`${WORD[top[0]][0]!.toUpperCase()}${WORD[top[0]].slice(1)} was noted on ${top[1].days} of ${n} days.`);

  // Things noted together. Never a cause.
  const associations: DiaryResponse['associations'] = [];
  const checks: string[] = [];
  for (const [i, e] of E.entries()) {
    if (!e.newProducts) continue;
    const t0 = Date.parse(e.date);
    const after = E.filter((x) => Date.parse(x.date) > t0 - 1 && Date.parse(x.date) <= t0 + 3 * DAY);
    const before = E.slice(0, i).filter((x) => x.comfort !== null).slice(-5);
    const reacted = after.filter((x) => x.reaction !== 'none');
    const dropped = (() => {
      const b = avg(before.map((x) => x.comfort!)); const a = avg(after.filter((x) => x.comfort !== null).map((x) => x.comfort!));
      return b !== null && a !== null && b - a >= 1;
    })();
    if (reacted.length || dropped) {
      const name = safeName(e.newProducts) || 'a new product';
      associations.push({
        text: `${reacted.length ? 'A reaction was noted' : 'Lower skin comfort was noted'} in the days after "${name}" was added (${e.date}). These were noted together; this does not show that the product caused it.`,
        dates: [e.date, ...reacted.map((x) => x.date)].slice(0, 6),
      });
      checks.push(`Consider pausing "${name}" and checking the ingredients against anything that has bothered your skin before. Try new products one at a time on a small area first.`);
    }
  }
  const on = E.filter((e) => e.comfort !== null && e.morning && e.evening).map((e) => e.comfort!);
  const off = E.filter((e) => e.comfort !== null && !(e.morning && e.evening)).map((e) => e.comfort!);
  if (on.length >= 3 && off.length >= 3 && avg(off)! <= avg(on)! - 0.5) {
    associations.push({ text: 'Lower skin comfort was noted on days when the routine was not completed. These were noted together; many things can affect how skin feels.', dates: [] });
  }
  if (done < 50) checks.push('A shorter routine you can keep up with is usually easier to judge than a long one you often skip.');
  if (req.routine_products.length > 6) checks.push('You use several products. If something bothers your skin, it is easier to find out when you simplify first.');
  if (!checks.length) checks.push('Keep logging for another two weeks and review again; consistent entries make patterns easier to see.');

  // Safety: fixed rules. A person can raise this, nothing here lowers it.
  let reason: string | null = null;
  const severe = E.find((e) => e.reaction === 'severe');
  const worrying = E.find((e) => SEVERE.test(e.note) || SEVERE.test(e.newProducts ?? ''));
  const persistent = [...freq.entries()].find(([code]) => E.filter((e) => e.concerns.some((c) => c.code === code && c.severity === 3)).length >= 7);
  if (severe || worrying) reason = 'A strong reaction or a worrying symptom was recorded. Please stop new products and consider seeing a doctor or dermatologist, and seek urgent help if you have swelling of the face or trouble breathing.';
  else if (persistent) reason = `${WORD[persistent[0]][0]!.toUpperCase()}${WORD[persistent[0]].slice(1)} was recorded as strong on 7 or more days. A dermatologist can assess this properly.`;

  return {
    schema_version: '1.0', request_id: req.request_id, model_version: modelVersion,
    summary: parts.join(' ').slice(0, 600), associations: associations.slice(0, 5), suggested_checks: [...new Set(checks)].slice(0, 5),
    safety: { refer_to_professional: reason !== null, reason },
    limitations: ['This is a summary of what you logged, not a diagnosis. Entries noted together do not show a cause.'],
  };
}
