import type { AiProvider } from './ai-provider.ts';
import { withTimeout } from './gemini-client.ts';
import type { ScanInput } from '../types.ts';

/** Tries models in order. A slow or failing model hands over to the next one (and the slow call is cancelled, so it stops costing). */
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
  async analyze(input: ScanInput, signal?: AbortSignal): Promise<unknown> {
    let last: unknown;
    for (const p of this.list) {
      if (signal?.aborted) break; // the request already gave up: do not start another paid call
      const ac = new AbortController();
      const stop = () => ac.abort();
      signal?.addEventListener('abort', stop, { once: true });
      try { const r = await withTimeout(p.analyze(input, ac.signal), this.perTryMs, p.name); this.lastUsed = p.name; return r; }
      catch (e) { last = e; ac.abort(); }
      finally { signal?.removeEventListener('abort', stop); }
    }
    throw last ?? new Error('Photo scan cancelled');
  }
}
