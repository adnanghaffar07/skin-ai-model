export interface GeminiAuth {
  /** Gemini API key (simple route). If set, project/location are not needed. */
  apiKey?: string;
  /** Vertex AI route (Google Cloud sign-in). Used only when no apiKey. */
  project?: string;
  location?: string;
}

/** Reads auth from environment variables. The key is never logged or returned in errors. */
export function authFromEnv(env: Record<string, string | undefined> = process.env): GeminiAuth {
  return {
    apiKey: env.GEMINI_API_KEY || env.GOOGLE_API_KEY || undefined,
    project: env.GOOGLE_CLOUD_PROJECT || undefined,
    location: env.GOOGLE_CLOUD_LOCATION || 'global',
  };
}

/** Options for `new GoogleGenAI(...)`. API key wins; otherwise Vertex AI. */
export function clientOptions(auth: GeminiAuth): Record<string, unknown> {
  if (auth.apiKey) return { apiKey: auth.apiKey };
  if (!auth.project) {
    throw new Error('Set GEMINI_API_KEY, or GOOGLE_CLOUD_PROJECT for the Vertex route (see .env.example).');
  }
  return { vertexai: true, project: auth.project, location: auth.location ?? 'global' };
}

/**
 * Put in the config of every Gemini call: asks Google not to keep the request (which can hold a face photo) and its answer
 * in the project's AI Studio logs, whatever the project's own setting is. Google's separate abuse checks still apply.
 * The Vertex route does not support the option and has no such logs, so it gets nothing.
 */
export function noLogs(auth: GeminiAuth): { store?: false } {
  return auth.apiKey ? { store: false } : {};
}

/** Temporary Google errors worth retrying: too many requests, server busy or overloaded. */
export function isRetryable(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  // "You exceeded your current quota" will not fix itself in a few seconds: do not retry it.
  if (/exceeded your current quota|RESOURCE_EXHAUSTED.*quota/i.test(String((err as Error)?.message ?? ''))) return false;
  return status === 429 || status === 500 || status === 503 || status === 504;
}

/** Retries a call a few times with growing waits (1s, 2s, 4s...). Other errors fail at once. */
export async function withRetry<T>(
  fn: () => Promise<T>,
  opts: { tries?: number; baseMs?: number; sleep?: (ms: number) => Promise<void> } = {},
): Promise<T> {
  const tries = opts.tries ?? 4;
  const baseMs = opts.baseMs ?? 1000;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= tries || !isRetryable(err)) throw err;
      await sleep(baseMs * 2 ** (attempt - 1));
    }
  }
}

/** Fails with a clear message if a call takes too long, instead of waiting forever. */
export function withTimeout<T>(p: Promise<T>, ms: number, label = 'Gemini call'): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`${label} timed out after ${ms / 1000}s (no answer from Google)`), { status: 'timeout' })), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}
