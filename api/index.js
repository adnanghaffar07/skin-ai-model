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
    // The reason goes to the Vercel runtime log only, never to the caller.
    console.error('SERVICE_NOT_STARTED', startError && startError.code, startError && startError.message);
    res.statusCode = 500;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ code: 'SERVICE_NOT_CONFIGURED', message: 'Service is not configured.' }));
    return;
  }
  // The rewrite may show the original path or /api/...; keep only what the service routes on.
  const u = new URL(req.url ?? '/', 'http://local');
  const p = u.pathname.replace(/^\/api(?=\/|$)/, '') || '/';
  req.url = u.searchParams.get('route') === 'healthz' ? '/healthz' : p === '/' || p.endsWith('/index') ? '/v1/recommendations' : p;
  built.server.emit('request', req, res);
}
