import type { ScanInput } from '../types.ts';

/** Anything that can turn a face photo into raw (unvalidated) assessment JSON. */
export interface AiProvider {
  readonly name: string;
  /** Returns parsed JSON; the pipeline validates it. May throw on transport errors. */
  /** `signal` is optional: when it is aborted (the request gave up waiting), the provider should stop the call. Providers may ignore it. */
  analyze(input: ScanInput, signal?: AbortSignal): Promise<unknown>;
}
