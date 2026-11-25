// HTTP layer: POST /v1/recommendations. Auth, https check, rate limit, request_id cache, error shape. No database writes.
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { ApiError, parseCheck, parseRequest, type ApiResponse } from './contract.ts';
import { buildResponse, type ServiceDeps } from './respond.ts';
import { buildDiaryInsights, parseDiary } from './diary.ts';

export interface CheckDeps { productCheck?: (ids: string[]) => Promise<unknown[]> }

export interface ServerConfig {
  /** Shared key Clara sends as "Authorization: Bearer <key>". */
  apiKey: string;
  rateLimitPerMin?: number;
  cacheTtlMs?: number;
  /** Set false only for tests; when true, non-local requests must arrive with X-Forwarded-Proto: https (Cloudflare sets it). */
  requireHttps?: boolean;
  log?: (line: Record<string, unknown>) => void;
}

const MAX_BODY = 64 * 1024;

function sameKey(given: string, expected: string): boolean {
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > MAX_BODY) throw new ApiError(400, 'BAD_REQUEST', 'Body is too large.');
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function send(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text), ...extra });
  res.end(text);
}

export function createService(deps: ServiceDeps & CheckDeps, cfg: ServerConfig): Server {
  if (!cfg.apiKey || cfg.apiKey.length < 16) throw new Error('apiKey must be set and at least 16 characters');
  const limit = cfg.rateLimitPerMin ?? 60;
  const ttl = cfg.cacheTtlMs ?? 10 * 60_000; // Shopify allows prices to be kept for 10 minutes
  const log = cfg.log ?? (() => {});
  const hits: number[] = [];
  const cache = new Map<string, { at: number; bodyHash: string; promise: Promise<ApiResponse> }>();

  return createServer(async (req, res) => {
    const t0 = Date.now();
    let requestId: string | null = null;
    let status = 500;
    try {
      const url = new URL(req.url ?? '/', 'http://local');
      if (req.method === 'GET' && url.pathname === '/healthz') { status = 200; return send(res, 200, { ok: true }); }
      if (url.pathname !== '/v1/recommendations' && url.pathname !== '/v1/diary-insights' && url.pathname !== '/v1/product-check') throw new ApiError(404, 'NOT_FOUND', 'Unknown path.');
      if (req.method !== 'POST') throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Use POST.');

      // HTTPS only: behind a tunnel or proxy the header says so; direct local calls are allowed for testing.
      const proto = String(req.headers['x-forwarded-proto'] ?? '').split(',')[0]!.trim().toLowerCase();
      const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress ?? '');
      if ((cfg.requireHttps ?? true) && (proto ? proto !== 'https' : !local)) throw new ApiError(400, 'HTTPS_REQUIRED', 'HTTPS is required.');

      const auth = String(req.headers.authorization ?? '');
      const given = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
      if (!given || !sameKey(given, cfg.apiKey)) throw new ApiError(401, 'UNAUTHORIZED', 'Wrong or missing key.');

      const now = Date.now();
      while (hits.length && now - hits[0]! > 60_000) hits.shift();
      if (hits.length >= limit) {
        const wait = Math.max(1, Math.ceil((60_000 - (now - hits[0]!)) / 1000));
        throw new ApiError(429, 'RATE_LIMITED', 'Too many requests.', wait);
      }
      hits.push(now);

      if (!String(req.headers['content-type'] ?? '').toLowerCase().includes('application/json')) throw new ApiError(400, 'BAD_REQUEST', 'Content-Type must be application/json.');
      const raw = await readBody(req);
      let json: unknown;
      try { json = JSON.parse(raw); } catch { throw new ApiError(400, 'BAD_REQUEST', 'Body is not valid JSON.'); }
      if (url.pathname === '/v1/product-check') {
        const c = parseCheck(json);
        requestId = c.request_id;
        if (!deps.productCheck) throw new ApiError(503, 'CHECK_UNAVAILABLE', 'Live price check is not set up.');
        let items: unknown[];
        try { items = await deps.productCheck(c.external_ids); } catch { throw new ApiError(502, 'UPSTREAM_FAILED', 'The store catalogue could not be reached. Try again.'); }
        status = 200;
        return send(res, 200, { schema_version: '1.1', request_id: c.request_id, checked_at: new Date().toISOString(), items }, { 'x-request-id': c.request_id });
      }
      if (url.pathname === '/v1/diary-insights') {
        const d = parseDiary(json);
        requestId = d.request_id;
        status = 200;
        return send(res, 200, buildDiaryInsights(d, deps.modelVersion), { 'x-request-id': d.request_id });
      }
      const parsed = parseRequest(json, (req.headers['x-request-id'] as string | undefined) ?? null);
      requestId = parsed.request_id;

      // Same request_id = same answer (also while the first call is still running).
      const bodyHash = createHash('sha256').update(raw).digest('hex');
      for (const [k, v] of cache) if (now - v.at > ttl) cache.delete(k);
      let entry = cache.get(parsed.request_id);
      if (entry && entry.bodyHash !== bodyHash) throw new ApiError(400, 'REQUEST_ID_REUSED', 'This request_id was already used with different content.');
      if (!entry) {
        const promise = buildResponse(parsed, deps).then((r) => { log({ request_id: requestId, ...r.diag, basis: r.body.analysis.basis }); return r.body; });
        entry = { at: now, bodyHash, promise };
        cache.set(parsed.request_id, entry);
        promise.catch(() => cache.delete(parsed.request_id)); // only successful answers stay cached
      }
      const body = await entry.promise;
      status = 200;
      send(res, 200, body, { 'x-request-id': parsed.request_id });
    } catch (e) {
      const err = e instanceof ApiError ? e : new ApiError(500, 'INTERNAL_ERROR', 'Something went wrong.');
      status = err.status;
      const extra: Record<string, string> = err.retryAfter ? { 'retry-after': String(err.retryAfter) } : {};
      if (requestId) extra['x-request-id'] = requestId;
      if (!(e instanceof ApiError)) log({ request_id: requestId, error: String((e as Error)?.message ?? e).slice(0, 200) });
      send(res, err.status, { code: err.code, message: err.message }, extra);
    } finally {
      log({ request_id: requestId, status, ms: Date.now() - t0 });
    }
  });
}
