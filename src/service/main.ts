// Starts the AI service locally. Usage: npm run service   (reads .env). Put a Cloudflare tunnel in front for a demo link.
import { buildServer } from './app.ts';

let built: ReturnType<typeof buildServer>;
try { built = buildServer(process.env); } catch (e) { console.error((e as Error).message); process.exit(1); }
const { server, models, hasProvider, demo, live, shopify, sharedStore } = built;

const port = Number(process.env.PORT ?? 8787);
server.listen(port, '127.0.0.1', () => {
  console.log(`Clara AI service on http://127.0.0.1:${port}  (POST /v1/recommendations)`);
  console.log(`scan models: ${models.join(' -> ') || (hasProvider ? 'mock' : 'none (photo links will be ignored)')}`);
  console.log(`shared store (rate limit + repeated requests across servers): ${sharedStore ? 'ON' : 'off (each server counts alone)'}`);
  console.log(`products: ${demo ? 'DEMO FIXTURES (fake products)' : shopify ? `Shopify catalog${live && process.env.SHOPIFY_WEB_FALLBACK === 'true' ? ' + live web search as fallback' : ' only (no web fallback)'}` : live ? 'live web search' : 'none (every request returns UPSTREAM_SEARCH_FAILED)'}`);
  if (demo) console.log('WARNING: demo fixtures are fake. Do not share this URL as real results.');
});
