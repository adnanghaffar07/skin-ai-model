// npm run stock:check
// For every official store in src/products/stores.json: searches that store alone (in stock AND out of stock) and counts
// how many of its products are in stock and how many are out of stock right now.
// Writes stock-check-results.csv. Uses the same keys as the service (.env). Read-only, changes nothing.
import { readFileSync, writeFileSync } from 'node:fs';

const need = (k: string) => { const v = process.env[k]; if (!v) { console.log(`Missing ${k} in .env`); process.exit(2); } return v; };
const clientId = need('SHOPIFY_CLIENT_ID'), clientSecret = need('SHOPIFY_CLIENT_SECRET'), profile = need('SHOPIFY_AGENT_PROFILE');
const stores: { id: string; brand: string; scope: string; domain: string }[] = JSON.parse(readFileSync(new URL('./products/stores.json', import.meta.url), 'utf8'));
const QUERIES: Record<string, string[]> = {
  skincare: ['face cleanser', 'face moisturizer', 'serum', 'sunscreen'],
  other: ['foundation', 'lip color', 'shampoo', 'body lotion', 'nail polish'],
};

const tok = await fetch('https://api.shopify.com/auth/access_token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' }) });
if (!tok.ok) { console.log(`Could not get a Shopify token (${tok.status}). Check the keys in .env.`); process.exit(1); }
const token = ((await tok.json()) as any).access_token as string;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function search(query: string, shop: string): Promise<any[]> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await fetch('https://catalog.shopify.com/api/ucp/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_catalog', arguments: {
        meta: { 'ucp-agent': { profile } },
        // No "available" filter: in-stock and out-of-stock products are both returned.
        catalog: { query, context: { address_country: 'US' }, filters: { ships_to: { country: 'US' }, ships_from: [{ country: 'US' }], shops: [shop] }, pagination: { limit: 10 } } } } }),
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

type Row = { brand: string; scope: string; domain: string; products: number; in_stock: number; out_of_stock: number; error: string };
const rows: Row[] = [];
for (const s of stores) {
  const seen = new Map<string, boolean>(); // product id -> has at least one available variant
  let error = '';
  for (const q of QUERIES[s.scope] ?? QUERIES.skincare!) {
    await sleep(250);
    try {
      for (const p of await search(q, s.id)) {
        const variants: any[] = Array.isArray(p.variants) ? p.variants : [];
        const inStock = variants.some((v) => v?.availability?.available === true);
        seen.set(String(p.id), (seen.get(String(p.id)) ?? false) || inStock);
      }
    } catch (e) { error = (e as Error).message; }
  }
  const inStock = [...seen.values()].filter(Boolean).length;
  rows.push({ brand: s.brand, scope: s.scope, domain: s.domain, products: seen.size, in_stock: inStock, out_of_stock: seen.size - inStock, error });
  process.stdout.write(`${s.brand.padEnd(30)} ${String(seen.size).padStart(3)} products  ${String(inStock).padStart(3)} in stock  ${String(seen.size - inStock).padStart(3)} out of stock${error ? '  ERROR ' + error : ''}\n`);
}

const asked = rows.filter((r) => r.products > 0);
const withOut = asked.filter((r) => r.out_of_stock > 0);
const allIn = asked.filter((r) => r.out_of_stock === 0);
const none = rows.filter((r) => r.products === 0);
const total = (k: 'products' | 'in_stock' | 'out_of_stock') => rows.reduce((n, r) => n + r[k], 0);
console.log(`\nStores checked: ${rows.length}`);
console.log(`  With at least one out-of-stock product: ${withOut.length}`);
console.log(`  With every product in stock:            ${allIn.length}`);
console.log(`  No products returned (or errors):       ${none.length}`);
console.log(`Products seen: ${total('products')} (${total('in_stock')} in stock, ${total('out_of_stock')} out of stock)`);
if (withOut.length) console.log('Stores with out-of-stock products: ' + withOut.sort((a, b) => b.out_of_stock - a.out_of_stock).map((r) => `${r.brand} (${r.out_of_stock})`).join(', '));
if (none.length) console.log('No products returned: ' + none.map((r) => r.brand).join(', '));
const csv = ['brand,scope,domain,products,in_stock,out_of_stock,error', ...rows.map((r) => [r.brand, r.scope, r.domain, r.products, r.in_stock, r.out_of_stock, r.error].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(','))].join('\n');
writeFileSync('stock-check-results.csv', csv + '\n');
console.log('Saved stock-check-results.csv');
