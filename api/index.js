// Vercel entry point (plain JavaScript on purpose: Vercel does not have to compile it). vercel.json sends /healthz and /v1/recommendations here.
// The service itself is TypeScript, run by Node's built-in type stripping (Node 22.18+, see "engines" in package.json).
let built;
let startError;

async function start() {
  if (built || startError) return;
  try {
    const { buildServer } = await import('../src/service/app.ts');
    built = buildServer(process.env);
  } catch (e) {
    startError = e;
  }
}

export default async function handler(req, res) {
  await start();
  if (startError) {
    // Shows why the service did not start (no secrets are in these messages). Remove `detail` once the deploy works.
    res.statusCode = 500;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({
      code: 'SERVICE_NOT_STARTED',
      message: 'Service did not start.',
      detail: `${startError && startError.code ? startError.code + ': ' : ''}${String(startError && startError.message).slice(0, 300)}`,
      node: process.version,
    }));
    return;
  }
  // The rewrite may show the original path or /api/...; keep only what the service routes on.
  const u = new URL(req.url ?? '/', 'http://local');
  const p = u.pathname.replace(/^\/api(?=\/|$)/, '') || '/';
  req.url = u.searchParams.get('route') === 'healthz' ? '/healthz' : p === '/' || p.endsWith('/index') ? '/v1/recommendations' : p;
  built.server.emit('request', req, res);
}
