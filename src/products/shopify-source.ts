// Live products from Shopify's Global Catalog (saved catalog = our allowed American brand stores).
// Rules we follow: data is fetched at request time and shown to our own users; links are used exactly as returned
// (they carry tracking); pictures are shown from Shopify's address, never copied; nothing is stored between requests.
import { makeCard, hostMatches } from './check.ts';
import { extractIngredients, stripTags } from './parse.ts';
import type { IngredientReader } from './ingredients.ts';
import type { Questionnaire } from '../types.ts';
import type { FindResult, Market, ParsedPage, ProductCard, ProductNeed, ProductSource, Rejected } from './types.ts';

export interface ShopifyConfig {
  clientId: string;
  clientSecret: string;
  /** Saved catalogue id. Leave empty when shopIds is used (a saved catalogue would narrow the stores a second time). */
  catalogId?: string;
  /** Only search these stores (Shopify shop ids). Up to 1000. */
  shopIds?: string[];
  /** Agent profile address, copied from the Request JSON in the Dev Dashboard. */
  profileUrl: string;
  questionnaire: Questionnaire;
  /** Optional extra check on seller.url. Empty = trust the saved catalog. */
  allowedSellerDomains?: string[];
  allowUnverifiedIngredients?: boolean;
  limit?: number;
  maxCards?: number;
  fetchFn?: typeof fetch;
  now?: () => Date;
  /** Called once per search with counts and rejection reasons (for finding out why a step got no products). */
  debug?: (info: Record<string, unknown>) => void;
  /** Reads ingredients from the brand's own product page. Optional: without it, ingredients stay unknown. */
  readIngredients?: IngredientReader;
  /** Minimum gap between searches in ms (Shopify's default limit is 5 per second). Default 250. */
  paceMs?: number;
  endpoint?: string;
  tokenUrl?: string;
}

type Obj = Record<string, any>;
const NOT_A_SINGLE_PRODUCT = /\b(set|kit|bundle|duo|trio|gift|sample|discovery|collection|refill pack|subscription)\b/i;
const BIG = /\b(jumbo|value size|bulk)\b/i;

/** Plain search words per routine step. The generic search_text carries ingredient codes (e.g. "surfactants mild") that stores do not use. */
const QUERY: Record<string, string> = {
  gentle_cleanser: 'gentle face cleanser', barrier_moisturizer: 'ceramide face moisturizer',
  light_moisturizer: 'lightweight oil-free gel moisturizer', spf30_sunscreen: 'face sunscreen SPF 30', spf50_sunscreen: 'face sunscreen SPF 50',
  niacinamide_serum: 'niacinamide serum', azelaic_acid_serum: 'azelaic acid serum', bha_serum: 'BHA salicylic acid exfoliant',
  vitamin_c_serum: 'vitamin C serum', retinol_serum: 'retinol serum', caffeine_eye_care: 'caffeine eye serum',
  vitamin_c_eye_care: 'vitamin C eye cream',
};
/** Words a store title may use for an active ("Vitamin C", not "ascorbic acid"). */
const ACTIVE_TITLE_WORDS: Record<string, string[]> = {
  ascorbic_acid: ['vitamin c', 'ascorb'], salicylic_acid: ['salicylic', 'bha'], retinol: ['retinol', 'retinal'],
  azelaic_acid: ['azelaic'], niacinamide: ['niacinamide'], caffeine: ['caffeine'],
};
export const queryFor = (need: ProductNeed): string => QUERY[need.item_code] ?? need.search_text;

let tokenCache: { key: string; token: string; exp: number } | null = null;
let tokenInFlight: Promise<string> | null = null;
let nextSlot = 0;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function pace(gap: number): Promise<void> {
  const now = Date.now(); const at = Math.max(now, nextSlot); nextSlot = at + gap;
  if (at > now) await sleep(at - now);
}

export interface CheckedItem {
  external_id: string;
  status: 'ok' | 'out_of_stock' | 'not_found';
  price: { amount: string; currency: string } | null;
  in_stock: boolean; url: string | null; checked_at: string;
}

export class ShopifyCatalogSource implements ProductSource {
  readonly name = 'shopify-catalog';
  private readonly c: ShopifyConfig;
  constructor(c: ShopifyConfig) { this.c = c; }

  private token(): Promise<string> {
    // Several searches start together: they must share one token request, not send one each.
    tokenInFlight ??= this.fetchToken().finally(() => { tokenInFlight = null; });
    return tokenInFlight;
  }

  private async fetchToken(): Promise<string> {
    const f = this.c.fetchFn ?? fetch;
    const now = (this.c.now ?? (() => new Date()))().getTime();
    const key = this.c.clientId;
    if (tokenCache && tokenCache.key === key && tokenCache.exp - 60_000 > now) return tokenCache.token;
    const r = await f(this.c.tokenUrl ?? 'https://api.shopify.com/auth/access_token', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ client_id: this.c.clientId, client_secret: this.c.clientSecret, grant_type: 'client_credentials' }),
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`Shopify token request failed (${r.status})`);
    const j = (await r.json()) as Obj;
    if (typeof j.access_token !== 'string') throw new Error('Shopify token response had no access_token');
    tokenCache = { key, token: j.access_token, exp: now + Number(j.expires_in ?? 3600) * 1000 };
    return j.access_token;
  }

  async find(need: ProductNeed, market: Market): Promise<FindResult> {
    if (market !== 'US') return { cards: [], rejected: [{ url: 'shopify', reason: 'Shopify source is set up for the US market only' }] };
    const f = this.c.fetchFn ?? fetch;
    const call = async (): Promise<Response> => f(this.c.endpoint ?? 'https://catalog.shopify.com/api/ucp/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${await this.token()}` },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'search_catalog', arguments: {
          meta: { 'ucp-agent': { profile: this.c.profileUrl } },
          catalog: {
            query: queryFor(need), ...(this.c.catalogId ? { catalog_id: this.c.catalogId } : {}),
            context: { address_country: 'US' },
            filters: { ships_to: { country: 'US' }, ships_from: [{ country: 'US' }], ...(need.include_out_of_stock ? {} : { available: true }), ...(this.c.shopIds?.length ? { shops: this.c.shopIds } : {}) },
            pagination: { limit: this.c.limit ?? 10 },
          },
        } },
      }),
      signal: AbortSignal.timeout(10000),
    });
    const gap = this.c.paceMs ?? 250;
    let r!: Response;
    try {
      await pace(gap);
      r = await call();
      if (r.status === 401) { tokenCache = null; r = await call(); }
      if (r.status === 429) { await sleep(Math.min(2000, Number(r.headers.get('retry-after') ?? 1) * 1000 || 1000)); await pace(gap); r = await call(); }
      if (!r.ok) throw new Error(`Shopify catalog search failed (${r.status}) ${(await r.text().catch(() => '')).slice(0, 200)}`);
    } catch (e) {
      this.c.debug?.({ shopify_search: need.item_code, query: queryFor(need), error: String((e as Error).message).slice(0, 300) });
      throw e;
    }
    const json = await r.json();
    const ingredients = new Map<string, string>();
    if (this.c.readIngredients) {
      // Pass 1 finds the products that are otherwise fine; their own pages are then read for ingredients; pass 2 applies the safety rules.
      const sink = new Map<string, string>();
      const first = this.map(json, need, market, { allowUnverified: true, sink, keepAll: true }); // read every page found (up to 10), not only the first 6: some pages cannot be read
      const read = this.c.readIngredients;
      await Promise.all(first.cards.filter((c) => !c.ingredients_inci && c.external_id && sink.has(c.external_id)).map(async (c) => {
        const t = await Promise.race([read(sink.get(c.external_id!)!), new Promise<null>((res) => setTimeout(() => res(null), 6000))]).catch(() => null);
        if (t) ingredients.set(c.external_id!, t);
      }));
    }
    const out = this.map(json, need, market, { ingredients });
    this.c.debug?.({ shopify_search: need.item_code, query: queryFor(need), kept: out.cards.length, ingredients_read: ingredients.size, rejected: out.rejected.slice(0, 8).map((x) => `${x.url} -> ${x.reason}`) });
    return out;
  }

  /** Fresh price and stock for known variant ids (Shopify lookup_catalog, up to 50 per call). Nothing is cached. */
  async lookup(ids: string[]): Promise<CheckedItem[]> {
    const f = this.c.fetchFn ?? fetch;
    const wanted = ids.filter((i) => /^\d{1,20}$/.test(i));
    const checkedAt = (this.c.now ?? (() => new Date()))().toISOString();
    const missing = (id: string): CheckedItem => ({ external_id: id, status: 'not_found', price: null, in_stock: false, url: null, checked_at: checkedAt });
    if (!wanted.length) return ids.map(missing);
    const call = async (): Promise<Response> => f(this.c.endpoint ?? 'https://catalog.shopify.com/api/ucp/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${await this.token()}` },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: { name: 'lookup_catalog', arguments: {
          meta: { 'ucp-agent': { profile: this.c.profileUrl } },
          catalog: { ids: wanted.map((i) => `gid://shopify/ProductVariant/${i}`), context: { address_country: 'US' } },
        } },
      }),
      signal: AbortSignal.timeout(10000),
    });
    const gap = this.c.paceMs ?? 250;
    await pace(gap);
    let r = await call();
    if (r.status === 401) { tokenCache = null; r = await call(); }
    if (r.status === 429) { await sleep(1000); await pace(gap); r = await call(); }
    if (!r.ok) throw new Error(`Shopify lookup failed (${r.status})`);
    const root = (await r.json()) as Obj;
    let products: Obj[] = root?.result?.structuredContent?.products ?? [];
    if (!products.length) { try { products = JSON.parse(root?.result?.content?.[0]?.text ?? '{}').products ?? []; } catch { /* none */ } }
    const byId = new Map<string, Obj>();
    for (const p of products) for (const v of Array.isArray(p.variants) ? p.variants : []) byId.set(String(v.id ?? '').split('/').pop()!, v);
    return ids.map((id): CheckedItem => {
      const v = byId.get(id);
      if (!v) return missing(id);
      const okPrice = v.price?.currency === 'USD' && Number(v.price?.amount) > 0;
      const inStock = v.availability?.available === true && okPrice;
      return {
        external_id: id, status: !okPrice ? 'not_found' : inStock ? 'ok' : 'out_of_stock',
        price: okPrice ? { amount: (Number(v.price.amount) / 100).toFixed(2), currency: 'USD' } : null,
        in_stock: inStock, url: typeof v.url === 'string' && v.url.startsWith('https://') ? v.url : null, checked_at: checkedAt,
      };
    });
  }

  /** Public so tests can feed real saved responses. */
  map(json: unknown, need: ProductNeed, market: Market, opts: { ingredients?: Map<string, string>; allowUnverified?: boolean; sink?: Map<string, string>; keepAll?: boolean } = {}): FindResult {
    const now = (this.c.now ?? (() => new Date()))();
    const root = json as Obj;
    let products: Obj[] = root?.result?.structuredContent?.products ?? [];
    if (!products.length) {
      try { products = JSON.parse(root?.result?.content?.[0]?.text ?? '{}').products ?? []; } catch { /* none */ }
    }
    const cards: ProductCard[] = [];
    const rejected: Rejected[] = [];
    const seen = new Set<string>();
    for (const p of products) {
      const title = String(p.title ?? '').replace(/\s+/g, ' ').trim();
      const tag = title.slice(0, 60) || String(p.id);
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      if (NOT_A_SINGLE_PRODUCT.test(title)) { rejected.push({ url: tag, reason: 'set, kit or bundle, not a single product' }); continue; }
      const needsNamedActive = need.type === 'treatment_serum' || need.type === 'eye_care'; // cleansers, moisturizers and sunscreens have no single active to name
      const actives = !needsNamedActive ? [] : need.ingredients.flatMap((i) => ACTIVE_TITLE_WORDS[i] ?? [i.replace(/_/g, ' ').replace(/ acid$/, '').toLowerCase()]);
      if (actives.length && !actives.some((a) => title.toLowerCase().includes(a))) { rejected.push({ url: tag, reason: `title does not name the needed active (${actives.join('/')})` }); continue; }
      const variants: Obj[] = Array.isArray(p.variants) ? p.variants : [];
      const ok = variants.filter((v) => (need.include_out_of_stock || v?.availability?.available === true) && v?.price?.currency === 'USD' && Number(v?.price?.amount) > 0 && typeof v?.url === 'string' && v.url.startsWith('https://'));
      if (!ok.length) { rejected.push({ url: tag, reason: 'no available USD variant with a link' }); continue; }
      const v = [...ok].sort((a, b) => Number(b?.availability?.available === true) - Number(a?.availability?.available === true) || Number(BIG.test(a.title ?? '')) - Number(BIG.test(b.title ?? '')) || a.price.amount - b.price.amount)[0]!;
      const sellerUrl: string = v.seller?.url ?? '';
      if (this.c.allowedSellerDomains?.length && !hostMatches(sellerUrl, this.c.allowedSellerDomains)) { rejected.push({ url: tag, reason: `store ${sellerUrl || 'unknown'} is not on our list` }); continue; }
      const media: Obj[] = [...(v.media ?? []), ...(p.media ?? [])];
      const img = media.find((m) => m?.type === 'image' && typeof m.url === 'string' && m.url.startsWith('https://'))?.url ?? null;
      const desc = stripTags(String(v.description?.plain ?? p.description?.plain ?? '')) || null;
      const sku = String(v.id ?? '').split('/').pop() || null;
      const handle = typeof p.handle === 'string' ? p.handle : typeof v.handle === 'string' ? v.handle : null;
      if (sku && handle && sellerUrl.startsWith('https://')) opts.sink?.set(sku, `${sellerUrl.replace(/\/$/, '')}/products/${handle}`);
      const ing = (desc ? extractIngredients(desc) : null) ?? (sku ? opts.ingredients?.get(sku) ?? null : null);
      const parsed: ParsedPage = {
        name: title || null, brand: v.seller?.name ?? null, price: Number(v.price.amount) / 100, currency: 'USD',
        image_url: img, description: desc, in_stock: v?.availability?.available === true, ingredients_text: ing, looks_prescription_only: false,
        sku,
      };
      const res = makeCard(parsed, need, v.url, market, this.c.questionnaire, now, opts.allowUnverified ?? this.c.allowUnverifiedIngredients ?? false, need.include_out_of_stock === true);
      if (res.ok) cards.push(res.card); else rejected.push({ url: tag, reason: res.reason });
    }
    return { cards: opts.keepAll ? cards : cards.slice(0, this.c.maxCards ?? 6), rejected };
  }
}

/** Tries each source in order; falls back when one fails or finds nothing. */
export class ChainSource implements ProductSource {
  readonly name: string;
  private readonly sources: ProductSource[];
  constructor(sources: ProductSource[]) { this.sources = sources; this.name = `chain(${sources.map((s) => s.name).join('>')})`; }
  async find(need: ProductNeed, market: Market): Promise<FindResult> {
    const rejected: Rejected[] = [];
    for (const s of this.sources) {
      try {
        const r = await s.find(need, market);
        rejected.push(...r.rejected);
        if (r.cards.length) return { cards: r.cards, rejected };
      } catch (e) { rejected.push({ url: s.name, reason: String((e as Error).message).slice(0, 120) }); }
    }
    return { cards: [], rejected };
  }
}
