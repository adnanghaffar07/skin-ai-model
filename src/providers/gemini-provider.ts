import { readFileSync } from 'node:fs';
import type { AiProvider } from './ai-provider.ts';
import type { ScanInput } from '../types.ts';
import { calibrateModelOutput } from '../service/photo.ts';
import { clientOptions, noLogs, withRetry, type GeminiAuth } from './gemini-client.ts';

const SCHEMA_TEXT = readFileSync(new URL('../../schemas/assessment.schema.json', import.meta.url), 'utf8');

export const PROMPT = `You describe only visible, cosmetic skin features in one face photo.
Rules: do not diagnose any disease; do not name or suggest medicines; use "unknown" severity and low
confidence when you cannot tell (poor light, blur, makeup, filters). Never invent features.
Give one observation for each of the 11 feature codes, even when severity is "none".
Write each note as one short sentence in plain everyday words a customer understands (say "redness",
not "erythema"; "freckles", not "ephelides"). Do not say the skin is healthy or has no disease;
only describe what is visible. The word "you" must not be used in notes.
Photo problems: first check the photo itself and list what you see in photo_quality.issues, using only these codes:
eyes_covered (sunglasses, tinted glasses or anything hiding the eyes or the skin under them), face_partly_hidden (hair, mask, hand,
scarf), no_face, low_light, blurry, heavy_filter_or_makeup, face_too_far. Use an empty list when the photo is fine.
heavy_filter_or_makeup: list it ONLY when the skin itself is hidden: thick foundation or concealer that masks the skin's texture, an obvious
beauty filter, or obvious smoothing or airbrushing where pores and fine texture are missing across the whole face. Light makeup is NOT a problem:
mascara, eyeliner, eyeshadow, lipstick, lip gloss, light blush, shaped brows, a little powder, or bare skin. Soft, studio or professional lighting
is not a filter. When you are unsure, do not list it.
Never describe skin under a covered area: if the eyes are covered, dark_circles must be "unknown" with low confidence; if part of the
face is hidden, mark the hidden features "unknown". A dark lens, shadow or frame is not a dark circle. Set usable to false only when no
feature can be judged.
How to judge each feature (blemishes, redness, pigmentation = dark spots or uneven tone, dark_circles, texture, oiliness, dryness, comedones = blackheads and whiteheads, enlarged_pores, fine_lines, pigment_patches = larger darker patches):
look at the whole visible face, not one spot, and compare areas (cheeks, forehead, nose, chin, under the eyes). Scale for severity:
none = not visible; mild = faint or in a small area; moderate = clearly visible in several places or one clear area; marked = strong,
widespread or very noticeable. Choose the lower level when you are between two. Confidence is how sure you are from THIS photo
(0.8 or more only for a sharp, evenly lit, uncovered view; 0.5 to 0.7 when light or angle is imperfect; below 0.4 when you are guessing).
Judge skin of every tone the same way: redness and dark circles look different on deep skin tones, so do not mark them just because
the tone is darker, and do not miss real marks because of it. Natural features are not findings: freckles, moles, beauty marks, natural
lip color, facial hair and normal pores. Freckles are many small, flat, light-to-medium brown spots spread across the nose and cheeks: answer
pigmentation as "none" when they are the only marks, or at most "mild" when they are clearly many; never "moderate" or "marked", never
pigment_patches, never a reason for dermatologist_note, and use the word "freckles" in the note. Only distinct darker marks that differ from the
freckles (single dark spots, sun spots, marks left by breakouts) can count at a higher level. Shadows, glare, a shiny forehead from flash light and makeup are not skin features: lower your
confidence or answer "unknown" instead of guessing. Judge only what is visible; never use age, gender or anything else to fill a feature.
Feature notes. Redness: on light skin it looks pink or red; on medium and deep skin it often looks darker, purplish, brownish or ashen
instead. Judge it as an uneven, irritated-looking color change compared with the same person's surrounding skin, whatever the tone.
Do not answer "none" for redness only because you cannot see pink: if color cannot be judged reliably on this skin in this photo, answer
"unknown". Dark circles: natural shading in the eye socket from the brow and eyelid is not a dark circle; mark one only when the skin
under the eye is clearly darker than the cheek next to it, on both sides; if unsure, answer "none" or "unknown". Oiliness: look for
small bright patches on the forehead, nose and cheeks that follow the skin; a broad glare from flash or sun is not oiliness.
Pigmentation: an evenly deeper skin tone, or natural variation around the mouth, nose and eyes, is not pigmentation; mark it only for
distinct small spots that differ from the skin around them. pigment_patches is different: use it for larger, flat, darker areas with soft edges
(for example on the cheeks, upper lip or forehead) that differ from the skin around them. Never name a condition and never say melasma; describe
only "larger darker patches". Small spots go to pigmentation, large patches to pigment_patches.
Comedones: small dark dots (blackheads) or small flesh-colored or white bumps (whiteheads) mostly on the nose, chin and forehead; they are not
inflamed. Red, swollen or pus-filled bumps are blemishes, not comedones. Enlarged pores: visibly open pores on the nose and cheeks; normal fine
pores are not a finding, mark it only when pores are clearly visible and widened. Fine lines: thin shallow creases around the eyes, on the
forehead or around the mouth; expression lines that only appear when smiling or frowning, and deep folds, are not fine lines. Comedones, enlarged
pores and fine lines need a sharp, well lit photo: if the photo is blurry, dark or far away, answer "unknown" with low confidence for them.
dermatologist_note.suggested: set it to true only when something could need a medical look: widespread or painful-looking inflamed
breakouts, strong lasting redness, sores or crusting, a mole or spot with an irregular look, or large dark patches. Fine lines, dark circles,
shine, pores, blackheads, mild redness and light spots are cosmetic and are never a reason: use false and an empty reason for them.
Return JSON only, matching this JSON Schema exactly:\n${SCHEMA_TEXT}`;

export interface GeminiConfig extends GeminiAuth { model: string }

/**
 * Gemini via API key (simple) or Vertex AI. UNTESTED against the live API: needs the key
 * (or a Google Cloud project) and the exact model ID. Install first: npm install @google/genai
 */
export class GeminiProvider implements AiProvider {
  readonly name: string;
  /** Token counts of the last call (for cost checks). */
  lastUsage?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  private readonly cfg: GeminiConfig;
  constructor(cfg: GeminiConfig) {
    this.cfg = cfg;
    this.name = `gemini:${cfg.model}`;
  }

  async analyze(input: ScanInput, signal?: AbortSignal): Promise<unknown> {
    // @ts-ignore optional dependency, installed only when the Gemini route is enabled
    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI(clientOptions(this.cfg));
    // Optional accuracy knobs (off unless set): GEMINI_THINKING = MINIMAL|LOW|MEDIUM|HIGH, GEMINI_MEDIA_RES = LOW|MEDIUM|HIGH|ULTRA_HIGH (how much detail of the photo the model reads).
    const pick = (v: string | undefined, ok: string[]) => (v && ok.includes(v.trim().toUpperCase()) ? v.trim().toUpperCase() : undefined);
    const thinking = pick(process.env.GEMINI_THINKING, ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH']);
    const temp = Number.isFinite(Number(process.env.GEMINI_TEMPERATURE)) && process.env.GEMINI_TEMPERATURE ? Number(process.env.GEMINI_TEMPERATURE) : 0; // Google suggests the default (1.0) for Gemini 3; we use 0 unless GEMINI_TEMPERATURE says otherwise
    const mediaRes = pick(process.env.GEMINI_MEDIA_RES, ['LOW', 'MEDIUM', 'HIGH', 'ULTRA_HIGH']);
    const response = await withRetry(() => { if (signal?.aborted) throw new Error('Photo scan cancelled'); return ai.models.generateContent({
      model: this.cfg.model,
      contents: [{
        role: 'user',
        parts: [
          { inlineData: { mimeType: input.mimeType, data: Buffer.from(input.imageBytes).toString('base64') }, ...(mediaRes ? { mediaResolution: { level: `MEDIA_RESOLUTION_${mediaRes}` } } : {}) },
          { text: PROMPT },
        ],
      }],
      config: { ...noLogs(this.cfg), responseMimeType: 'application/json', temperature: temp, ...(thinking ? { thinkingConfig: { thinkingLevel: thinking } } : {}), ...(signal ? { abortSignal: signal } : {}) }, // same photo, same answer
    }); });
    this.lastUsage = response.usageMetadata;
    return calibrateModelOutput(JSON.parse(response.text ?? ''));
  }
}
