// Shared helpers for the AI service tests (not a test file itself).
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { CATEGORIES } from '../../src/service/contract.ts';
import { createService } from '../../src/service/server.ts';
import { DemoFixtureSource } from '../../src/service/fixtures.ts';
import type { FindResult, ProductCard, ProductNeed, ProductSource } from '../../src/products/types.ts';
import type { Assessment } from '../../src/types.ts';
import type { ServiceDeps } from '../../src/service/respond.ts';

export const KEY = 'test-key-0123456789abcdef';
export const NOW = () => new Date('2026-11-25T09:14:00Z');
export { randomUUID };

export const profile = (over: Record<string, unknown> = {}) => ({
  age_range: 'age_25_34', skin_type: 'combination', concerns: ['acne_breakouts'], sensitivity_level: 'sometimes_sensitive',
  primary_goal: 'reduce_breakouts', current_routine: 'cleanser_only', reaction_history: 'knows_ingredient',
  reaction_details: 'Stings with fragrance', avoid_codes: ['fragrance'], monthly_budget: '20_50',
  product_interests: ['cleansers', 'serums'], ...over,
});
export const body = (over: Record<string, unknown> = {}, prof: Record<string, unknown> = {}) => ({
  schema_version: '1.1', request_id: randomUUID(), market: 'US', currency: 'USD', profile: profile(prof), scan: null,
  limits: { max_products: 12, categories: [...CATEGORIES] }, ...over,
});
/** A profile with no avoid list, no reaction and no budget limit. */
export const open = { avoid_codes: [], reaction_history: 'none', reaction_details: null, monthly_budget: 'no_budget', sensitivity_level: 'rarely_sensitive' };

export async function start(deps: Partial<ServiceDeps> = {}, cfg: Record<string, unknown> = {}) {
  const server: Server = createService({
    modelVersion: 'test-model-1', budgetMs: 5000, productSourceFor: () => new DemoFixtureSource(NOW), ...deps,
  }, { apiKey: KEY, ...cfg });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/recommendations`;
  return { url, close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }) };
}
export type Res = { status: number; json: any; text: string; headers: Headers };
export async function post(url: string, b: unknown, headers: Record<string, string> = {}, raw?: string): Promise<Res> {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${KEY}`, ...headers }, body: raw ?? JSON.stringify(b) });
  const text = await r.text();
  let json: any = null; try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: r.status, json, text, headers: r.headers };
}
export async function withService<T>(deps: Partial<ServiceDeps>, fn: (url: string) => Promise<T>, cfg: Record<string, unknown> = {}): Promise<T> {
  const s = await start(deps, cfg);
  try { return await fn(s.url); } finally { await s.close(); }
}

export type Spec = { price: number; fit?: boolean; fragrance?: boolean; inci?: string[] | null; stock?: boolean | null; brand?: string | null; desc?: string | null };
/** A product source where the test decides exactly which cards exist. */
export function customSource(specs: Spec[], counter?: { n: number }): ProductSource {
  return {
    name: 'custom',
    async find(need: ProductNeed): Promise<FindResult> {
      if (counter) counter.n++;
      const cards: ProductCard[] = specs.map((s, i) => ({
        need_code: need.item_code, name: `${need.label} ${i}`, brand: s.brand === undefined ? 'BrandX' : s.brand, price: s.price, currency: 'USD',
        image_url: 'https://img.example.com/a.jpg', description: s.desc ?? 'A simple product.', in_stock: s.stock === undefined ? true : s.stock,
        source_url: `https://www.shop.example.com/p/${need.item_code}-${i}`, source_domain: 'www.shop.example.com', fetched_at: NOW().toISOString(),
        ingredients_verified: s.inci !== null, detected_ingredients: s.fit ? [...need.ingredients] : [],
        external_id: `X-${need.item_code}-${i}`,
        ingredients_inci: s.inci === undefined ? ['Aqua', 'Glycerin', ...(s.fragrance ? ['Parfum'] : [])] : s.inci,
      }));
      return { cards, rejected: [] };
    },
  };
}
export const needOf = (p: any) => /^(?:DEMO|X)-(.+)-\d$/.exec(p.external_id)![1]!;
export const groupByNeed = (res: Res) => {
  const g = new Map<string, any[]>();
  for (const p of res.json.products) g.set(needOf(p), [...(g.get(needOf(p)) ?? []), p]);
  return g;
};
export const allText = (j: any) => JSON.stringify([j.summary, j.limitations, j.analysis, j.safety, j.products.map((p: any) => [p.reason, p.person_cautions, p.description])]);

export const PIGMENT: Assessment = {
  schema_version: '0.1', summary: 's', limitations: ['l'], dermatologist_note: { suggested: false, reason: '' },
  observations: [{ feature_code: 'pigmentation', severity: 'moderate', confidence: 0.9, note: 'Freckles are visible on the cheeks.' },
    { feature_code: 'blemishes', severity: 'none', confidence: 0.9, note: 'No breakouts.' }],
};
export const img = async () => ({ imageBytes: new Uint8Array([1, 2, 3]), mimeType: 'image/jpeg' as const });
