// Vercel entry point. vercel.json sends /healthz and /v1/recommendations here.
import type { IncomingMessage, ServerResponse } from 'node:http';
import { buildServer } from '../src/service/app.ts';

let built: ReturnType<typeof buildServer> | undefined;

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  try {
    built ??= buildServer(process.env);
  } catch {
    res.statusCode = 500;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ code: 'SERVICE_NOT_CONFIGURED', message: 'Service is not configured.' }));
    return;
  }
  // The rewrite may show the original path or /api/...; keep only what the service routes on.
  const u = new URL(req.url ?? '/', 'http://local');
  const p = u.pathname.replace(/^\/api(?=\/|$)/, '') || '/';
  const path = u.searchParams.get('route') === 'healthz' ? '/healthz' : p === '/' || p.endsWith('/index') ? '/v1/recommendations' : p;
  req.url = path;
  built.server.emit('request', req, res);
}
