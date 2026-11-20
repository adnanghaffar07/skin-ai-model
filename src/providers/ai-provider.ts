import type { ScanInput } from '../types.ts';

/** Anything that can turn a face photo into raw (unvalidated) assessment JSON. */
export interface AiProvider {
  readonly name: string;
  /** Returns parsed JSON; the pipeline validates it. May throw on transport errors. */
  analyze(input: ScanInput): Promise<unknown>;
}
