// Builds the service from environment variables. Used by main.ts (local / tunnel) and api/index.ts (Vercel).
import { readFileSync } from 'node:fs';
import { GeminiProvider } from '../providers/gemini-provider.ts';
import { MockProvider } from '../providers/mock-provider.ts';
import { FallbackProvider } from '../providers/fallback-provider.ts';
import { authFromEnv } from '../providers/gemini-client.ts';
import type { AiProvider } from '../providers/ai-provider.ts';
import { WebProductSource } from '../products/web-source.ts';
import { liveWebDeps } from '../products/live-deps.ts';
import { DEFAULT_DOMAINS } from '../products/domains.ts';
import { RoutedSource } from '../products/routed.ts';
import { CURATED_PRODUCTS } from '../products/curated.ts';
import type { FindResult } from '../products/types.ts';
import { RULE_VERSION } from '../rules/rules.ts';
import { makeFetchHtml } from '../products/live-deps.ts';
import { makeIngredientReader } from '../products/ingredients.ts';
import { ShopifyCatalogSource, ChainSource } from '../products/shopify-source.ts';
import { CachedSource } from './cache.ts';
import { ShortCache, ShortCachedSource } from '../products/short-cache.ts';
import { DemoFixtureSource } from './fixtures.ts';
import { makeFetchImage } from './image.ts';
import { createService } from './server.ts';
import { storeFromEnv } from './shared-store.ts';
import { makeGeminiWellnessWriter } from './wellness-model.ts';
import type { ServiceDeps } from './respond.ts';
import type { Server } from 'node:http';
import type { Questionnaire } from '../types.ts';


export interface Built { server: Server; models: string[]; hasProvider: boolean; demo: boolean; live: boolean; shopify: boolean; sharedStore: boolean; }

/** `overrides` is for local test scripts only (for example reading photos from disk). The running service never passes it. */
export function buildServer(env: NodeJS.ProcessEnv = process.env, overrides: Partial<ServiceDeps> = {}): Built {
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
  // Official brand stores: one file, src/products/stores.json (made by npm run brands:check). Each store has a scope: "skincare" or "other" (makeup, hair, body, nails).
  const brandsOnly = env.SHOPIFY_BRANDS_ONLY === 'true';
  const storeList: { id: string; scope: string }[] = brandsOnly ? JSON.parse(readFileSync(new URL('../products/stores.json', import.meta.url), 'utf8')) : [];
  const brandShopIds: string[] = storeList.filter((s) => s.scope === 'skincare').map((s) => s.id);
  // Makeup, hair, body and nail stores: used only for those categories, together with the skin care stores.
  const otherShopIds: string[] = storeList.filter((s) => s.scope === 'other').map((s) => s.id);
  // Brands without a Shopify store: official sites our reader can read (src/products/brand-sites.json, made by npm run sites:check). Used only by the web fallback.
  let brandSiteDomains: string[] = [];
  if (brandsOnly) { try { brandSiteDomains = (JSON.parse(readFileSync(new URL('../products/brand-sites.json', import.meta.url), 'utf8')) as { domain: string }[]).map((s) => s.domain); } catch { /* not made yet */ } }
  const webDomains = env.ALLOWED_DOMAINS ? allowedDomains : brandSiteDomains.length ? brandSiteDomains : allowedDomains;
  const shopifyOn = env.SHOPIFY_CATALOG_ENABLED === 'true' && Boolean(env.SHOPIFY_CLIENT_ID && env.SHOPIFY_CLIENT_SECRET && (env.SHOPIFY_CATALOG_ID || brandShopIds.length) && env.SHOPIFY_AGENT_PROFILE);
  if (env.SHOPIFY_CATALOG_ENABLED === 'true' && !shopifyOn) console.warn('SHOPIFY_CATALOG_ENABLED is true but SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET, SHOPIFY_AGENT_PROFILE or (SHOPIFY_CATALOG_ID or SHOPIFY_BRANDS_ONLY=true) is missing: Shopify is OFF.');

  // Shopify search results are NOT kept by default (their rules). SHOPIFY_CACHE_SECONDS (0 to 600) keeps them for a few minutes, only after Shopify's terms are confirmed to allow it. The web reader stays as a fallback.
  const shopCache = new ShortCache(Number(env.SHOPIFY_CACHE_SECONDS ?? 0) || 0);
  const ingredientReader = makeIngredientReader(makeFetchHtml(5000));
  const shopifyChain = (q: Questionnaire) => {
    const mkShop = (shopIds: string[]) => new ShopifyCatalogSource({
      readIngredients: env.SHOPIFY_READ_INGREDIENTS === 'false' ? undefined : ingredientReader,
      clientId: env.SHOPIFY_CLIENT_ID!, clientSecret: env.SHOPIFY_CLIENT_SECRET!, catalogId: brandShopIds.length ? undefined : env.SHOPIFY_CATALOG_ID, shopIds,
      profileUrl: env.SHOPIFY_AGENT_PROFILE!, questionnaire: q, allowUnverifiedIngredients: unverifiedOk,
      debug: env.SHOPIFY_DEBUG === 'true' ? (d) => console.log(JSON.stringify(d)) : undefined,
      allowedSellerDomains: env.SHOPIFY_SELLER_DOMAINS?.split(',').map((d) => d.trim()).filter(Boolean),
    });
    const skinShop = mkShop(brandShopIds);
    const routed = otherShopIds.length ? new RoutedSource(skinShop, mkShop([...new Set([...brandShopIds, ...otherShopIds])])) : skinShop;
    const shop = shopCache.on ? new ShortCachedSource(routed, q, shopCache) : routed;
    return live && env.SHOPIFY_WEB_FALLBACK === 'true' ? new ChainSource([shop, new CachedSource(new WebProductSource(live, { allowedDomains: webDomains, curated: CURATED_PRODUCTS, questionnaire: q, allowUnverifiedIngredients: unverifiedOk }), q, store, Number(env.PRODUCT_CACHE_HOURS ?? 6) * 3600_000)]) : shop;
  };

  const checker = shopifyOn ? new ShopifyCatalogSource({
    clientId: env.SHOPIFY_CLIENT_ID!, clientSecret: env.SHOPIFY_CLIENT_SECRET!, catalogId: brandShopIds.length ? undefined : env.SHOPIFY_CATALOG_ID, shopIds: brandShopIds,
    profileUrl: env.SHOPIFY_AGENT_PROFILE!, questionnaire: { age: 30, sensitive_skin: false, pregnant_or_breastfeeding: false, recent_reaction: false, allergies: [] } as unknown as Questionnaire,
  }) : null;

  const shared = storeFromEnv(env);
  const server = createService({
    productCheck: checker ? (ids) => checker.lookup(ids) : undefined,
    provider,
    // Wellness lines written fresh by the text model. WELLNESS_AI=false turns it off (safe pool lines are used instead).
    writeWellness: canGemini && env.WELLNESS_AI !== 'false' ? makeGeminiWellnessWriter({ ...auth, model: env.WELLNESS_MODEL || primary! }) : undefined,
    fetchImage: makeFetchImage(env.ALLOWED_IMAGE_HOSTS?.split(',').map((h) => h.trim()).filter(Boolean) ?? []),
    productSourceFor: (q) => demo ? new DemoFixtureSource()
      : shopifyOn ? shopifyChain(q)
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
  modelVersion: `clara-ai/${RULE_VERSION}/${primary ?? (provider ? 'mock' : 'no-scan')}${demo ? '+demo-fixtures' : ''}${unverifiedOk ? '+unverified-ingredients' : ''}${shopifyOn ? '+shopify-catalog' : ''}${shopifyOn && brandShopIds.length ? '+brand-stores' : ''}${/^[0-9a-f]{7,}/i.test(env.VERCEL_GIT_COMMIT_SHA ?? '') ? `+build-${env.VERCEL_GIT_COMMIT_SHA!.slice(0, 7)}` : ''}`,
    budgetMs: Number(env.SERVICE_BUDGET_MS ?? 25000),
    markup: Number(env.CLARA_MARKUP ?? 0.085),
  allowUnverifiedIngredients: unverifiedOk,
    ...overrides,
  }, {
    apiKey: key,
    rateLimitPerMin: Number(env.RATE_LIMIT_PER_MIN ?? 60),
    requireHttps: env.REQUIRE_HTTPS !== 'false',
    store: shared,
    log: (l) => console.log(JSON.stringify({ t: new Date().toISOString(), ...l })),
  });


  return { server, models, hasProvider: Boolean(provider), demo, live: Boolean(live), shopify: shopifyOn, sharedStore: Boolean(shared) };
}
