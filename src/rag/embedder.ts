export interface Embedder {
  readonly name: string;
  readonly dims: number;
  embed(texts: string[]): Promise<number[][]>;
}

const STOP = new Set(['the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'is', 'it', 'my', 'i', 'can', 'do', 'what', 'how', 'with', 'should', 'does', 'use', 'when', 'which', 'that', 'are', 'be', 'at']);

function norm(v: number[]): number[] {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / n);
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/**
 * Deterministic bag-of-words hashing embedder. Lexical only: for tests and offline demos.
 * NOT a replacement for a real embedding model.
 */
export class HashEmbedder implements Embedder {
  readonly name = 'hash-bow';
  readonly dims: number;
  constructor(dims = 512) { this.dims = dims; }
  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((t) => {
      const v = new Array<number>(this.dims).fill(0);
      for (const w of t.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
        if (STOP.has(w) || w.length < 2) continue;
        v[hash(w) % this.dims] += 1;
        if (w.length > 4) v[hash(w.slice(0, 4)) % this.dims] += 0.5; // crude stemming
      }
      return norm(v);
    });
  }
}

/**
 * Real model via Transformers.js (ONNX, CPU). UNTESTED here.
 * Needs: npm install @huggingface/transformers, and a model download from Hugging Face
 * e.g. "Xenova/bge-small-en-v1.5" or "Xenova/all-MiniLM-L6-v2" (both 384 dims).
 * Verify the pipeline call against the library docs before relying on it.
 */
export class TransformersEmbedder implements Embedder {
  readonly name: string;
  readonly dims = 384;
  private extractor: ((t: string[], o: object) => Promise<{ tolist(): number[][] }>) | null = null;
  private readonly model: string;
  constructor(model: string) { this.model = model; this.name = `transformers:${model}`; }
  async embed(texts: string[]): Promise<number[][]> {
    if (!this.extractor) {
      // @ts-ignore optional dependency
      const { pipeline } = await import('@huggingface/transformers');
      this.extractor = await pipeline('feature-extraction', this.model);
    }
    const out = await this.extractor!(texts, { pooling: 'mean', normalize: true });
    return out.tolist();
  }
}
