// Asks the text model to WRITE the wellness lines fresh for each request, then checks every piece in code.
// A piece that fails the check is dropped and the safe pool line from wellness.ts is used for that piece only.
// If the model is slow, down or answers badly, the response is still complete (pool lines). Nothing the model writes is trusted blindly.
import { clientOptions, withRetry, type GeminiAuth } from '../providers/gemini-client.ts';
import type { ConcernCode } from './contract.ts';

export interface WellnessFacts {
  skin_type: string | null;
  season: string | null;
  concerns: { code: ConcernCode; word: string; level: 'mild' | 'moderate' | 'high'; source: 'photo' | 'questionnaire' }[];
  steps: { item_code: string; label: string }[];
}
export type WellnessWriter = (facts: WellnessFacts) => Promise<unknown>;
export interface AiWellness { intro: string | null; notes: Map<ConcernCode, { note: string; habit: string | null }>; tips: Map<string, string[]> }

/** Wording that must never reach a customer: whitening or clearing promises, cures, diagnosis, medicines, guaranteed results, numbers. */
export const UNSAFE = /\b(whiten\w*|lighten\w*|bleach\w*|bright\w*|radian\w*|luminous\w*|glow\w*|clarity|flawless\w*|perfect\w*|fad(e|es|ed|ing)|fix(es|ed|ing)?|fairer|fair skin|white skin|clear skin|clears?\b|cure[sd]?|curing|treat\w*|heal(s|ed|ing)?|therap\w*|remed\w*|eliminat\w*|erase[sd]?|remov\w+ (your )?(spots|marks|scars|wrinkles)|guarantee\w*|permanent\w*|forever|miracle\w*|instant\w*|overnight|you will|you'll|will (be|become|get|disappear|fade|go away)|diagnos\w*|disease\w*|condition\w*|medic\w*|prescri\w*|drug\w*|dermatitis|eczema|rosacea|melasma|acne scars?|fda|clinically|proven|\d+\s?%|\d+\s?mg)\b|https?:|www\./i;
const HEDGE = /\b(help|helps|can|may|support|supports|could)\b/i;
const SEEN = /\b(scan|photo|picture|image|saw|seen|noticed|showed|detected)\b/i;

const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  return t.length >= 12 && t.length <= max && !UNSAFE.test(t) && HEDGE.test(t) ? t : null;
};

export function buildPrompt(f: WellnessFacts): string {
  return `You write short, friendly skin WELLNESS notes for a skin-care app. Write fresh wording every time; do not copy stock phrases.
Customer: ${f.skin_type ?? 'skin type unknown'}${f.season ? `, season: ${f.season}` : ''}.
Main concerns (code, plain word, level, where it came from):
${f.concerns.map((c) => `- ${c.code}: ${c.word}, ${c.level}, from the ${c.source === 'photo' ? 'photo scan' : 'customer\'s own answers'}`).join('\n') || '- none'}
Routine steps (code, name):
${f.steps.map((s) => `- ${s.item_code}: ${s.label}`).join('\n')}

Return JSON only: {"intro": string, "notes": [{"concern_code": string, "note": string, "habit": string}], "tips": {"<routine step code>": [string, string, string]}}
- "notes": one per concern listed above, same concern_code. "note" (max 230 characters): if the concern came from the photo scan, begin by saying the scan noticed it, using the level word; if it came from the customer's answers, say they mentioned it and do NOT mention a scan or photo. Then say how steady care can help support how the skin looks or feels. "habit" (max 150 characters): one everyday habit (water, sleep, sun, pillowcase, showers, etc.).
- "tips": for every routine step code, 3 different one-sentence lines (max 150 characters each) on what steady use can help support, for example hydration or the look of an even tone.
- "intro": one short opening line (max 150 characters).
Strict rules: English only. Cosmetic wellness wording only: use "can help", "supports", "the look of". Never promise a result. Never say whiter, lighter, brightening, radiant, glowing, luminous, clarity, clear skin, cured, treats, heals, removes, fades, fixes, perfect, guaranteed, permanent. No diagnosis or disease or medical words. No medicine names. No numbers or percentages. No brand names. Do not use "you will". Do not tell the customer they are healthy or sick.`;
}

/** Keeps only the pieces that pass the checks. Anything else is left out, so the caller falls back to the safe pool line. */
export function parseWellness(raw: unknown, f: WellnessFacts): AiWellness {
  const out: AiWellness = { intro: null, notes: new Map(), tips: new Map() };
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
  return out;
}
const safeJson = (s: string) => { try { return JSON.parse(s); } catch { return null; } };

/** Real writer: one text-only Gemini call (no photo), JSON answer, temperature 1 so the words differ each time. */
export function makeGeminiWellnessWriter(cfg: GeminiAuth & { model: string }): WellnessWriter {
  return async (facts) => {
    // @ts-ignore optional dependency, installed only when the Gemini route is enabled
    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI(clientOptions(cfg));
    const res = await withRetry(() => ai.models.generateContent({
      model: cfg.model, contents: buildPrompt(facts),
      config: { responseMimeType: 'application/json', temperature: 1, maxOutputTokens: 1800 },
    }), { tries: 2, baseMs: 500 });
    return res.text ?? '';
  };
}
