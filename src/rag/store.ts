import type { Chunk, Hit } from './types.ts';
import type { Embedder } from './embedder.ts';

const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i], 0);

/** In-memory vector store (cosine on normalised vectors). Stand-in for pgvector during development. */
export class MemoryStore {
  private chunks: Chunk[] = [];
  private readonly embedder: Embedder;
  constructor(embedder: Embedder) { this.embedder = embedder; }

  async add(chunks: Chunk[]): Promise<void> {
    const vecs = await this.embedder.embed(chunks.map((c) => c.content));
    chunks.forEach((c, i) => this.chunks.push({ ...c, embedding: vecs[i] }));
  }

  get size(): number { return this.chunks.length; }

  async search(query: string, k = 3, minScore = 0.15): Promise<Hit[]> {
    const [q] = await this.embedder.embed([query]);
    return this.chunks
      .map((chunk) => ({ chunk, score: dot(q, chunk.embedding!) }))
      .filter((h) => h.score >= minScore)
      .sort((a, b) => b.score - a.score)
      .slice(0, k);
  }
}
