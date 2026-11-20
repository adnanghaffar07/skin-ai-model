import type { AiProvider } from './ai-provider.ts';
import { withTimeout } from './gemini-client.ts';
import type { ScanInput } from '../types.ts';

/** Tries models in order. A slow or failing model hands over to the next one. */
export class FallbackProvider implements AiProvider {
  readonly name: string;
  private readonly list: AiProvider[];
  private readonly perTryMs: number;
  /** Name of the model that answered last, for logs. */
  lastUsed: string | null = null;
  constructor(list: AiProvider[], perTryMs = 9000) {
    if (list.length === 0) throw new Error('FallbackProvider needs at least one provider');
    this.list = list; this.perTryMs = perTryMs; this.name = list.map((p) => p.name).join(' -> ');
  }
  async analyze(input: ScanInput): Promise<unknown> {
    let last: unknown;
    for (const p of this.list) {
      try { const r = await withTimeout(p.analyze(input), this.perTryMs, p.name); this.lastUsed = p.name; return r; }
      catch (e) { last = e; }
    }
    throw last;
  }
}
