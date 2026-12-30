// Asks the text model to WRITE the wellness lines fresh for each request, then checks every piece in code.
// A piece that fails the check is dropped and the safe pool line from wellness.ts is used for that piece only.
// If the model is slow, down or answers badly, the response is still complete (pool lines). Nothing the model writes is trusted blindly.
import { clientOptions, noLogs, withRetry, type GeminiAuth } from '../providers/gemini-client.ts';
import { SUGGESTION_TOPICS, type ConcernCode, type SuggestionTopic } from './contract.ts';

export interface WellnessFacts {
  skin_type: string | null;
  season: string | null;
  concerns: { code: ConcernCode; word: string; level: 'mild' | 'moderate' | 'high'; source: 'photo' | 'questionnaire' }[];
  steps: { item_code: string; label: string }[];
  /** For wellness.suggestions. Optional so older callers keep working. goal is the customer's main goal as a code, never their own words. */
  profile?: { goal: string | null; age: string; routine: string | null };
  climate?: { season: string; heat: string; air: string; uv: string; country: string | null };
}
export type WellnessWriter = (facts: WellnessFacts, signal?: AbortSignal) => Promise<unknown>;
export interface AiWellness { intro: string | null; notes: Map<ConcernCode, { note: string; habit: string | null }>; tips: Map<string, string[]>; suggestions?: { topic: SuggestionTopic; title: string; text: string }[] }

/** Wording that must never reach a customer: whitening or clearing promises, cures, diagnosis, medicines, guaranteed results, numbers. */
export const UNSAFE = /\b(whiten\w*|whiter|whitening|paler|lighter (skin|tone|complexion|look|color|colour)|lighten\w*|bleach\w*|bright\w*|radian\w*|luminous\w*|glow\w*|clarity|flawless\w*|perfect\w*|free of|free from|elasticity|collagen|renewal|regenerat\w*|rejuvenat\w*|anti-?aging|demeanor|mindset|mood|vitality|immun\w*|hormon\w*|detox\w*|toxin\w*|inflammat\w*|metabolis\w*|fad(e|es|ed|ing)|fix(es|ed|ing)?|fairer|fair skin|white skin|clear skin|clears?\b|cure[sd]?|curing|treat\w*|heal(s|ed|ing)?|therap\w*|remed\w*|eliminat\w*|erase[sd]?|remov\w+ (your )?(spots|marks|scars|wrinkles)|guarantee\w*|permanent\w*|forever|miracle\w*|instant\w*|overnight|you will|you'll|will (be|become|get|disappear|fade|go away)|diagnos\w*|disease\w*|condition\w*|medic\w*|prescri\w*|drug\w*|dermatitis|eczema|rosacea|melasma|acne scars?|fda|clinically|proven|\d+\s?%|\d+\s?mg)\b|https?:|www\./i;
const HEDGE = /\b(help|helps|can|may|support|supports|could)\b/i;
const SEEN = /\b(scan|photo|picture|image|saw|seen|noticed|showed|detected)\b/i;

const GOAL_PHRASE: Record<string, string> = {
  breakouts: 'calmer, balanced-looking skin', hydration: 'comfortable hydration', dark_spots: 'a more even-looking tone',
  fine_lines: 'smoother-looking skin', maintain: 'keeping skin looking as it does', healthy_routine: 'a healthy skin routine',
};
const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  return t.length >= 12 && t.length <= max && !UNSAFE.test(t) && HEDGE.test(t) ? t : null;
};

/** Words of the customer's own concerns. A suggestion must go BEYOND the concern notes, so it may not repeat them. */
const ECHO: Record<string, RegExp> = {
  acne_breakouts: /\b(breakouts?|acne|pimples?|blemish\w*)\b/i, dark_spots: /\b(dark spots?|age spots?|sun spots?)\b/i,
  dryness_dehydration: /\b(dryness|dehydrat\w*)\b/i, fine_lines: /\b(fine lines?|wrinkles?)\b/i, redness_sensitivity: /\b(redness|flushing)\b/i,
  uneven_texture: /\b(uneven texture|rough texture|bumpy)\b/i, oiliness_shine: /\b(shine|shiny|oiliness|greasy)\b/i, dark_circles: /\b(dark circles?|under-?eye circles?)\b/i,
  comedones: /\b(blackheads?|whiteheads?|comedones?)\b/i, enlarged_pores: /\b(pores?)\b/i, patchy_pigmentation: /\b(pigmentation|patchy|patches)\b/i,
};
const cleanTitle = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  return t.length >= 8 && t.length <= 60 && !UNSAFE.test(t) && !SEEN.test(t) ? t : null;
};

export function buildPrompt(f: WellnessFacts): string {
  return `You write short, friendly skin WELLNESS notes for a skin-care app. Write fresh wording every time; do not copy stock phrases.
Customer: ${f.skin_type ?? 'skin type unknown'}${f.season ? `, season: ${f.season}` : ''}.
Main concerns (code, plain word, level, where it came from):
${f.concerns.map((c) => `- ${c.code}: ${c.word}, ${c.level}, from the ${c.source === 'photo' ? 'photo scan' : 'customer\'s own answers'}`).join('\n') || '- none'}
${f.profile ? `Profile: age range ${f.profile.age}; routine level ${f.profile.routine ?? 'unknown'}; main goal: ${GOAL_PHRASE[f.profile.goal ?? ''] ?? 'a healthy skin routine'}.` : ''}${f.climate ? `\nWeather: ${f.climate.season}, ${f.climate.heat}, ${f.climate.air} air, ${f.climate.uv} UV${f.climate.country ? `, country ${f.climate.country}` : ''}.` : ''}
Routine steps (code, name):
${f.steps.map((s) => `- ${s.item_code}: ${s.label}`).join('\n')}

Return JSON only: {"intro": string, "notes": [{"concern_code": string, "note": string, "habit": string}], "tips": {"<routine step code>": [string, string, string]}, "suggestions": [{"topic": string, "title": string, "text": string}]}
- "notes": one per concern listed above, same concern_code. "note" (max 230 characters): if the concern came from the photo scan, begin by saying the scan noticed it, using the level word; if it came from the customer's answers, say they mentioned it and do NOT mention a scan or photo. Then say how steady care can help support how the skin looks or feels. "habit" (max 150 characters): one everyday habit (water, sleep, sun, pillowcase, showers, etc.).
- "tips": for every routine step code, 3 different one-sentence lines (max 150 characters each) on what steady use can help support, for example hydration or the look of an even tone.
- "intro": one short, plain opening line (max 150 characters). Do not start with a greeting (no "Hello", "Hi"), do not use exclamation marks, and do not compliment the customer's skin or looks.
- "suggestions": exactly 4 items that go BEYOND the concern notes. "topic" is one of: goal, season, sleep, hydration, stress, diet, sun, lifestyle. "title": short heading (max 50 characters). "text": 1 or 2 sentences (max 240 characters). Include one "goal" item about the main goal above ONLY when it is a specific goal (even if no concern note covers it; for an even tone say "a more even-looking tone"); when the goal is only keeping skin as it is or a healthy routine, skip the "goal" item and write another topic instead. Include one "season" item about the weather above. The others are everyday habits (sleep, water, stress, diet, sun) chosen for the customer's age range and skin type. Do NOT mention or repeat the concerns listed above, a scan or a photo, products or brands, or the customer's age range. No compliments about looks or beauty. Talk only about how skin looks or feels: no claims about body functions, vitality, immunity, hormones, toxins or inflammation. Keep the tone warm and simple, and do not overuse the word "consistent". Never say pores or skin will be free of anything. Do not describe the customer's mood, mind or body state; only how skin looks or feels. Use "can help" rather than a flat "helps".
Strict rules: English only. Cosmetic wellness wording only: use "can help", "supports", "the look of". Never promise a result. Never say whiter, lighter, brightening, radiant, glowing, luminous, clarity, clear skin, cured, treats, heals, removes, fades, fixes, perfect, guaranteed, permanent. No diagnosis or disease or medical words. No medicine names. No numbers or percentages. No brand names. Do not use "you will". Do not tell the customer they are healthy or sick.`;
}

/** Keeps only the pieces that pass the checks. Anything else is left out, so the caller falls back to the safe pool line. */
export function parseWellness(raw: unknown, f: WellnessFacts): AiWellness {
  const out: AiWellness = { intro: null, notes: new Map(), tips: new Map(), suggestions: [] };
  const o = (typeof raw === 'string' ? safeJson(raw) : raw) as Record<string, any> | null;
  if (!o || typeof o !== 'object') return out;
  out.intro = clean(o.intro, 160);
  if (Array.isArray(o.notes)) {
    for (const n of o.notes) {
      const c = f.concerns.find((x) => x.code === n?.concern_code);
      if (!c || out.notes.has(c.code)) continue;
      const note = clean(n.note, 240);
      if (!note) continue;
      if (c.source === 'questionnaire' && SEEN.test(note)) continue; // the customer said it; we must not claim we saw it
      out.notes.set(c.code, { note, habit: clean(n.habit, 160) });
    }
  }
  if (o.tips && typeof o.tips === 'object') {
    for (const s of f.steps) {
      const arr = Array.isArray(o.tips[s.item_code]) ? (o.tips[s.item_code] as unknown[]) : [];
      const good = [...new Set(arr.map((t) => clean(t, 160)).filter((t): t is string => t !== null))].slice(0, 3);
      if (good.length) out.tips.set(s.item_code, good);
    }
  }
  if (Array.isArray(o.suggestions)) {
    const echo = f.concerns.map((c) => ECHO[c.code]).filter((r): r is RegExp => Boolean(r));
    const seen = new Set<string>();
    for (const x of o.suggestions) {
      const topic = x?.topic as SuggestionTopic;
      if (!(SUGGESTION_TOPICS as readonly string[]).includes(topic) || seen.has(topic)) continue;
      const title = cleanTitle(x.title); const text = clean(x.text, 260);
      if (!title || !text || SEEN.test(text)) continue;
      if (echo.some((r) => r.test(title) || r.test(text))) continue;
      seen.add(topic); out.suggestions!.push({ topic, title, text });
      if (out.suggestions!.length >= 4) break;
    }
  }
  return out;
}
const safeJson = (s: string) => { try { return JSON.parse(s); } catch { return null; } };

/** Real writer: one text-only Gemini call (no photo), JSON answer, temperature 1 so the words differ each time. */
export function makeGeminiWellnessWriter(cfg: GeminiAuth & { model: string }): WellnessWriter {
  return async (facts, signal) => {
    // @ts-ignore optional dependency, installed only when the Gemini route is enabled
    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI(clientOptions(cfg));
    const res = await withRetry(() => { if (signal?.aborted) throw new Error('Wellness writer cancelled'); return ai.models.generateContent({
      model: cfg.model, contents: buildPrompt(facts),
      config: { ...noLogs(cfg), responseMimeType: 'application/json', temperature: 1, maxOutputTokens: 2800, ...(signal ? { abortSignal: signal } : {}) },
    }); }, { tries: 2, baseMs: 500 });
    return res.text ?? '';
  };
}
