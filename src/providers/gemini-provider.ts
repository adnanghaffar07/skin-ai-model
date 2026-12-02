import { readFileSync } from 'node:fs';
import type { AiProvider } from './ai-provider.ts';
import type { ScanInput } from '../types.ts';
import { clientOptions, withRetry, type GeminiAuth } from './gemini-client.ts';

const SCHEMA_TEXT = readFileSync(new URL('../../schemas/assessment.schema.json', import.meta.url), 'utf8');

export const PROMPT = `You describe only visible, cosmetic skin features in one face photo.
Rules: do not diagnose any disease; do not name or suggest medicines; use "unknown" severity and low
confidence when you cannot tell (poor light, blur, makeup, filters). Never invent features.
Give one observation for each of the 7 feature codes, even when severity is "none".
Write each note as one short sentence in plain everyday words a customer understands (say "redness",
not "erythema"; "freckles", not "ephelides"). Do not say the skin is healthy or has no disease;
only describe what is visible. The word "you" must not be used in notes.
Photo problems: first check the photo itself and list what you see in photo_quality.issues, using only these codes:
eyes_covered (sunglasses, tinted glasses or anything hiding the eyes or the skin under them), face_partly_hidden (hair, mask, hand,
scarf), no_face, low_light, blurry, heavy_filter_or_makeup, face_too_far. Use an empty list when the photo is fine.
Never describe skin under a covered area: if the eyes are covered, dark_circles must be "unknown" with low confidence; if part of the
face is hidden, mark the hidden features "unknown". A dark lens, shadow or frame is not a dark circle. Set usable to false only when no
feature can be judged.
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

  async analyze(input: ScanInput): Promise<unknown> {
    // @ts-ignore optional dependency, installed only when the Gemini route is enabled
    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI(clientOptions(this.cfg));
    const response = await withRetry(() => ai.models.generateContent({
      model: this.cfg.model,
      contents: [{
        role: 'user',
        parts: [
          { inlineData: { mimeType: input.mimeType, data: Buffer.from(input.imageBytes).toString('base64') } },
          { text: PROMPT },
        ],
      }],
      config: { responseMimeType: 'application/json' },
    }));
    this.lastUsage = response.usageMetadata;
    return JSON.parse(response.text ?? '');
  }
}
