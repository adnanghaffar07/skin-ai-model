import { clientOptions, noLogs, withRetry, type GeminiAuth } from '../providers/gemini-client.ts';

/** Anything that turns a prompt into text: Gemini, a local Ollama model (e.g. qwen2.5:0.5b), or a test double. */
export type TextGenerator = (prompt: string) => Promise<string>;

/**
 * Local model through Ollama's HTTP API. UNTESTED here.
 * Example: ollamaGenerator({ baseUrl: 'http://localhost:11434', model: 'qwen2.5:0.5b' })
 * Send text only. Never send face photos to this.
 */
export function ollamaGenerator(cfg: { baseUrl: string; model: string }): TextGenerator {
  return async (prompt) => {
    const res = await fetch(`${cfg.baseUrl}/api/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: cfg.model, prompt, stream: false }),
    });
    if (!res.ok) throw new Error(`ollama ${res.status}`);
    const json = (await res.json()) as { response?: string };
    return json.response ?? '';
  };
}

/** Gemini for text only (API key or Vertex). UNTESTED; needs @google/genai, key or project, and model ID. */
export function geminiTextGenerator(cfg: GeminiAuth & { model: string }): TextGenerator {
  return async (prompt) => {
    // @ts-ignore optional dependency
    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI(clientOptions(cfg));
    const r = await withRetry(() => ai.models.generateContent({ model: cfg.model, contents: prompt, config: noLogs(cfg) }));
    return r.text ?? '';
  };
}
