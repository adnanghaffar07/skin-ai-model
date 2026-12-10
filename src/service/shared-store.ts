// Small shared store so several server copies (Vercel starts many) agree on the rate limit and on repeated request_ids.
// Talks to Upstash Redis over plain HTTPS (REST). No extra package. Everything using it FAILS OPEN: if the store is down,
// the service keeps working as before (per-server memory); it only loses the sharing.

export interface SharedStore {
  /** Add 1 to a counter. The counter expires after ttlSec (set on the first add). Returns the new value. */
  incr(key: string, ttlSec: number): Promise<number>;
  get(key: string): Promise<string | null>;
  /** Set only when the key does not exist yet. True if this call created it. */
  setNx(key: string, value: string, ttlSec: number): Promise<boolean>;
  set(key: string, value: string, ttlSec: number): Promise<void>;
  del(key: string): Promise<void>;
}

/** In-process store. Used in tests, and as the reference for how the real one must behave. */
export class MemoryStore implements SharedStore {
  private m = new Map<string, { v: string; exp: number }>();
  private now: () => number;
  constructor(now: () => number = Date.now) { this.now = now; }
  private live(key: string) {
    const e = this.m.get(key);
    if (e && e.exp <= this.now()) { this.m.delete(key); return undefined; }
    return e;
  }
  async incr(key: string, ttlSec: number) {
    const e = this.live(key);
    const n = (e ? Number(e.v) : 0) + 1;
    this.m.set(key, { v: String(n), exp: e ? e.exp : this.now() + ttlSec * 1000 });
    return n;
  }
  async get(key: string) { return this.live(key)?.v ?? null; }
  async setNx(key: string, value: string, ttlSec: number) {
    if (this.live(key)) return false;
    this.m.set(key, { v: value, exp: this.now() + ttlSec * 1000 });
    return true;
  }
  async set(key: string, value: string, ttlSec: number) { this.m.set(key, { v: value, exp: this.now() + ttlSec * 1000 }); }
  async del(key: string) { this.m.delete(key); }
}

export interface RestRedisOptions { url: string; token: string; fetchFn?: typeof fetch; timeoutMs?: number }

/** Upstash Redis REST: POST a JSON array command to the base URL, or many to /pipeline. Answers look like {"result": ...}. */
export class RestRedisStore implements SharedStore {
  private url: string;
  private token: string;
  private f: typeof fetch;
  private timeoutMs: number;
  constructor(o: RestRedisOptions) {
    if (!/^https:\/\//i.test(o.url)) throw new Error('Shared store URL must start with https://');
    this.url = o.url.replace(/\/+$/, '');
    this.token = o.token;
    this.f = o.fetchFn ?? fetch;
    this.timeoutMs = o.timeoutMs ?? 1500;
  }
  private async call(path: string, body: unknown): Promise<unknown> {
    const res = await this.f(this.url + path, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`shared store answered ${res.status}`);
    return res.json();
  }
  private async cmd(...args: (string | number)[]): Promise<unknown> {
    const j = (await this.call('', args)) as { result?: unknown; error?: string };
    if (j.error) throw new Error('shared store error');
    return j.result ?? null;
  }
  async incr(key: string, ttlSec: number) {
    const out = (await this.call('/pipeline', [['INCR', key], ['EXPIRE', key, ttlSec, 'NX']])) as { result?: unknown; error?: string }[];
    const first = out?.[0];
    if (!first || first.error || typeof first.result !== 'number') throw new Error('shared store error');
    return first.result;
  }
  async get(key: string) { const r = await this.cmd('GET', key); return typeof r === 'string' ? r : null; }
  async setNx(key: string, value: string, ttlSec: number) { return (await this.cmd('SET', key, value, 'EX', ttlSec, 'NX')) === 'OK'; }
  async set(key: string, value: string, ttlSec: number) { await this.cmd('SET', key, value, 'EX', ttlSec); }
  async del(key: string) { await this.cmd('DEL', key); }
}

/** Reads the two env values (Upstash names, or the Vercel Marketplace names). Returns undefined when not set. */
export function storeFromEnv(env: NodeJS.ProcessEnv): SharedStore | undefined {
  const url = env.UPSTASH_REDIS_REST_URL || env.KV_REST_API_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN;
  if (!url || !token) return undefined;
  return new RestRedisStore({ url, token });
}
