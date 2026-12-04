// npm run brands:check
// Asks Shopify's catalogue which of the 100 listed brands it can return products for (US, in stock, ships from the US).
// Searches the WHOLE Shopify catalogue (not only our saved catalogue), so it shows which brand stores could be added.
// Writes brands-check-results.csv next to where you run it. Uses the same keys as the service (.env).
import { readFileSync, writeFileSync } from 'node:fs';

const need = (k: string) => { const v = process.env[k]; if (!v) { console.log(`Missing ${k} in .env`); process.exit(2); } return v; };
const clientId = need('SHOPIFY_CLIENT_ID'), clientSecret = need('SHOPIFY_CLIENT_SECRET'), profile = need('SHOPIFY_AGENT_PROFILE');
const brands: { rank: number; name: string; origin: string; domain: string; tier: string; evidence: string[] }[] =
  JSON.parse(readFileSync(new URL('./products/brands.json', import.meta.url), 'utf8'));
// Extra well-known brands, added so the official-store list can reach 100. Ranks continue after the first 100.
const extra: { name: string; origin: string; domain: string; scope?: string }[] = JSON.parse(readFileSync(new URL('./products/brands-extra.json', import.meta.url), 'utf8'));
extra.forEach((e, i) => brands.push({ rank: 101 + i, name: e.name, origin: e.origin, domain: e.domain, tier: e.scope === 'other' ? 'other' : 'extra', evidence: ['K'] }));

const tok = await fetch('https://api.shopify.com/auth/access_token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' }) });
if (!tok.ok) { console.log(`Could not get a Shopify token (${tok.status}). Check the keys in .env.`); process.exit(1); }
const token = ((await tok.json()) as any).access_token as string;

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
// Compare the main part of the address (drops www., shop., store., us. and the .com/.us ending): shop.annmariegianni.com == annmariegianni.com.
const root = (d: string) => norm(d.split('.').slice(-2)[0] ?? '');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function search(query: string, shops?: string[]): Promise<any[]> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await fetch('https://catalog.shopify.com/api/ucp/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_catalog', arguments: {
        meta: { 'ucp-agent': { profile } },
        catalog: { query, context: { address_country: 'US' }, filters: { ships_to: { country: 'US' }, ships_from: [{ country: 'US' }], available: true, ...(shops ? { shops } : {}) }, pagination: { limit: 10 } } } } }),
    });
    if (r.status === 429) { await sleep(1500); continue; }
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const j: any = await r.json();
    let products: any[] = j?.result?.structuredContent?.products ?? [];
    if (!products.length) { try { products = JSON.parse(j?.result?.content?.[0]?.text ?? '{}').products ?? []; } catch { /* none */ } }
    return products;
  }
  return [];
}

type Row = { rank: number; name: string; origin: string; domain: string; on_shopify: string; products: number; sellers: string; example: string };
const rows: Row[] = [];
const shops = new Map<string, { brand: string; seller: string; domain: string; shop_domain: string }>();
// Makeup, hair, body and nails brands (tier 'other'): checked and saved separately. The service uses only the skincare stores for now.
const otherShops = new Map<string, { brand: string; seller: string; domain: string; shop_domain: string }>();
const B2B = /wholesale|b2b|professional|\bpro\b|trade/i;
for (const b of brands) {
  await sleep(250);
  let err = '';
  // OFFICIAL stores only: the store's own web address must be the brand's website. Same-name resellers do not count.
  const hostOf = (v: any) => { try { return new URL(v.seller?.url ?? '').hostname; } catch { return ''; } };
  const official = (v: any) => root(hostOf(v)) === root(b.domain) && !B2B.test(v.seller?.name ?? '');
  const real = (p: any) => !/gift ?card|e-?gift/i.test(String(p.title ?? ''));
  let mine: any[] = [];
  const nearMiss = new Set<string>();
  for (const q of [`${b.name} face skincare`, `${b.name} ${root(b.domain)}`]) {
    let products: any[] = [];
    try { products = await search(q); } catch (e) { err = (e as Error).message; }
    for (const p of products) for (const v of p.variants ?? []) if (!official(v) && norm(v.seller?.name ?? '').includes(norm(b.name))) nearMiss.add(`${v.seller?.name} (${hostOf(v)})`);
    mine = products.filter((p) => real(p) && (p.variants ?? []).some(official));
    if (mine.length) break;
    await sleep(250);
  }
  for (const p of mine) for (const v of p.variants ?? []) { const sl = v.seller; if (sl?.id && official(v)) (b.tier === 'other' ? otherShops : shops).set(sl.id, { brand: b.name, seller: sl.name, domain: b.domain, shop_domain: sl.domain ?? '' }); }
  if (!mine.length && nearMiss.size) console.log(`      not official, skipped: ${[...nearMiss].slice(0, 3).join(' | ')}`);
  const sellers = [...new Set(mine.flatMap((p) => (p.variants ?? []).map((v: any) => v.seller?.name)).filter(Boolean))].join('; ');
  rows.push({ rank: b.rank, name: b.name, origin: b.origin, domain: b.domain, on_shopify: err ? `error ${err}` : mine.length ? 'YES' : 'no', products: mine.length, sellers, example: String(mine[0]?.title ?? '').slice(0, 60) });
  process.stdout.write(`${String(b.rank).padStart(3)} ${b.name.padEnd(28)} ${rows.at(-1)!.on_shopify.padEnd(6)} ${mine.length ? mine.length + ' products' : ''}\n`);
}
const yes = rows.filter((r) => r.on_shopify === 'YES');
console.log(`\n${yes.length} of ${rows.length} brands returned products from Shopify (${yes.filter((r) => r.origin === 'CA').length} Canadian).`);
console.log('Brands found: ' + (yes.map((r) => r.name).join(', ') || 'none'));
const csv = ['rank,brand,origin,domain,on_shopify,products,sellers,example', ...rows.map((r) => [r.rank, r.name, r.origin, r.domain, r.on_shopify, r.products, r.sellers, r.example].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(','))].join('\n');
writeFileSync('brands-check-results.csv', csv + '\n');
console.log('Saved brands-check-results.csv');

// Step 2: can we restrict a search to just these shops? (filters.shops with shop ids)
const list = [...shops.entries()].map(([id, v]) => ({ id, ...v }));
const otherList = [...otherShops.entries()].map(([id, v]) => ({ id, ...v }));
// One file for all stores. scope: skincare (face care) or other (makeup, hair, body, nails).
const stores = [
  ...list.map((x) => ({ id: x.id, brand: x.brand, scope: 'skincare', domain: x.domain, seller: x.seller, shop_domain: x.shop_domain })),
  ...otherList.map((x) => ({ id: x.id, brand: x.brand, scope: 'other', domain: x.domain, seller: x.seller, shop_domain: x.shop_domain })),
].sort((x, y) => (x.scope === y.scope ? x.brand.localeCompare(y.brand) : x.scope === 'skincare' ? -1 : 1));
writeFileSync(new URL('./products/stores.json', import.meta.url), JSON.stringify(stores, null, 1) + '\n');
console.log(`\nSaved src/products/stores.json: ${stores.length} OFFICIAL brand stores (${list.length} skin care, ${otherList.length} makeup, hair, body and nails). Store address must be the brand's own site; wholesale, professional and gift-card-only stores left out.`);
for (const q of ['gentle face cleanser', 'face sunscreen SPF 30', 'niacinamide serum', 'caffeine eye cream']) {
  await sleep(300);
  try {
    const res = await search(q, list.map((x) => x.id));
    const names = [...new Set(res.flatMap((p) => (p.variants ?? []).map((v: any) => v.seller?.name)).filter(Boolean))];
    const outside = res.filter((p) => !(p.variants ?? []).some((v: any) => shops.has(v.seller?.id))).length;
    console.log(`shop filter test "${q}": ${res.length} products from ${names.length} stores; ${outside} outside the list. ${names.slice(0, 6).join(', ')}`);
  } catch (e) { console.log(`shop filter test "${q}": FAILED ${(e as Error).message}`); }
}
