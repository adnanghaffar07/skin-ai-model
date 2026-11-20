// Builds the service from environment variables. Used by main.ts (local / tunnel) and api/index.ts (Vercel).
import { GeminiProvider } from '../providers/gemini-provider.ts';
import { MockProvider } from '../providers/mock-provider.ts';
import { FallbackProvider } from '../providers/fallback-provider.ts';
import { authFromEnv } from '../providers/gemini-client.ts';
import type { AiProvider } from '../providers/ai-provider.ts';
import { WebProductSource } from '../products/web-source.ts';
import { liveWebDeps } from '../products/live-deps.ts';
import { DEFAULT_DOMAINS } from '../products/domains.ts';
import { CURATED_PRODUCTS } from '../products/curated.ts';
import type { FindResult } from '../products/types.ts';
import { RULE_VERSION } from '../rules/rules.ts';
import { CachedSource } from './cache.ts';
import { DemoFixtureSource } from './fixtures.ts';
import { makeFetchImage } from './image.ts';
import { createService } from './server.ts';
import type { Server } from 'node:http';


export interface Built { server: Server; models: string[]; hasProvider: boolean; demo: boolean; live: boolean; }

export function buildServer(env: NodeJS.ProcessEnv = process.env): Built {
  const key = env.AI_SERVICE_KEY ?? '';
  if (key.length < 16) throw new Error('Set AI_SERVICE_KEY (at least 16 random characters). Share it with the Clara developer privately.');

  const auth = authFromEnv();
  const primary = env.GEMINI_MODEL;
  const backup = env.GEMINI_BACKUP_MODEL;
  const canGemini = Boolean(primary && (auth.apiKey || auth.project));
  const demo = env.DEMO_FIXTURES === 'true';
  const models = [primary, backup].filter((m): m is string => Boolean(m));
  const providers: AiProvider[] = canGemini ? models.map((m) => new GeminiProvider({ ...auth, model: m })) : env.MOCK_SCAN === 'true' ? [new MockProvider()] : [];
  const provider = providers.length ? new FallbackProvider(providers, Number(env.MODEL_TRY_MS ?? 9000)) : undefined;

const allowedDomains = env.ALLOWED_DOMAINS?.split(',').map((d) => d.trim()).filter(Boolean) ?? DEFAULT_DOMAINS;
const unverifiedOk = env.ALLOW_UNVERIFIED_INGREDIENTS === 'true';
const store = new Map<string, { at: number; value: FindResult }>();
  const live = canGemini ? liveWebDeps({ ...auth, model: primary! }) : null;

  const server = createService({
    provider,
    fetchImage: makeFetchImage(env.ALLOWED_IMAGE_HOSTS?.split(',').map((h) => h.trim()).filter(Boolean) ?? []),
    productSourceFor: (q) => demo ? new DemoFixtureSource()
      : live ? new CachedSource(new WebProductSource(live, { allowedDomains, curated: CURATED_PRODUCTS, questionnaire: q, allowUnverifiedIngredients: unverifiedOk }), q, store, Number(env.PRODUCT_CACHE_HOURS ?? 6) * 3600_000)
      : null,
    checkImage: async (url) => {
    try {
      const r = await fetch(url, { method: 'GET', headers: { range: 'bytes=0-1023', 'user-agent': 'ClaraSkinBot/0.1 (demo; product details lookup)' }, redirect: 'follow', signal: AbortSignal.timeout(3000) });
      await r.body?.cancel();
      return (r.ok || r.status === 206) && /^image\//i.test(r.headers.get('content-type') ?? '');
    } catch { return false; }
  },
  onDiag: (d) => console.log(JSON.stringify({ t: new Date().toISOString(), search_failed: true, ...d })),
  modelVersion: `clara-ai/${RULE_VERSION}/${primary ?? (provider ? 'mock' : 'no-scan')}${demo ? '+demo-fixtures' : ''}${unverifiedOk ? '+unverified-ingredients' : ''}`,
    budgetMs: Number(env.SERVICE_BUDGET_MS ?? 25000),
    markup: Number(env.CLARA_MARKUP ?? 0.085),
  allowUnverifiedIngredients: unverifiedOk,
  }, {
    apiKey: key,
    rateLimitPerMin: Number(env.RATE_LIMIT_PER_MIN ?? 60),
    requireHttps: env.REQUIRE_HTTPS !== 'false',
    log: (l) => console.log(JSON.stringify({ t: new Date().toISOString(), ...l })),
  });


  return { server, models, hasProvider: Boolean(provider), demo, live: Boolean(live) };
}
