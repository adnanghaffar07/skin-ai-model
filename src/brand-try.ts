// npm run brand:try -- "Brand One" "Brand Two" ...        (optional: "Brand=domain.com" to require that exact website)
// Looks up each brand in Shopify's whole catalogue (US, ships from the US) and shows who sells it, whether the seller's website
// looks like the brand's OWN site, how many products come back, how many are in stock, and one example. Read-only: saves nothing.
// Uses the same keys as the service (.env).
const need = (k: string) => { const v = process.env[k]; if (!v) { console.log(`Missing ${k} in .env`); process.exit(2); } return v; };
const clientId = need('SHOPIFY_CLIENT_ID'), clientSecret = need('SHOPIFY_CLIENT_SECRET'), profile = need('SHOPIFY_AGENT_PROFILE');
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!args.length) { console.log('Give brand names, for example: npm run brand:try -- "Tatcha" "Glow Recipe=glowrecipe.com"'); process.exit(2); }

const tok = await fetch('https://api.shopify.com/auth/access_token', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' }) });
if (!tok.ok) { console.log(`Could not get a Shopify token (${tok.status}). Check the keys in .env.`); process.exit(1); }
const token = ((await tok.json()) as any).access_token as string;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const root = (d: string) => norm(d.split('.').slice(-2)[0] ?? '');
const hostOf = (v: any) => { try { return new URL(v.seller?.url ?? '').hostname; } catch { return ''; } };
const B2B = /wholesale|b2b|professional|\bpro\b|trade/i;

async function search(query: string): Promise<any[]> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await fetch('https://catalog.shopify.com/api/ucp/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'search_catalog', arguments: {
        meta: { 'ucp-agent': { profile } },
        catalog: { query, context: { address_country: 'US' }, filters: { ships_to: { country: 'US' }, ships_from: [{ country: 'US' }] }, pagination: { limit: 10 } } } } }),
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

let official = 0;
for (const arg of args) {
  const [name, domain] = arg.split('=').map((s) => s.trim());
  const seen = new Map<string, { title: string; inStock: boolean; seller: string; host: string; price: string }>();
  let err = '';
  for (const q of [`${name} face cleanser`, `${name} moisturizer serum`, `${name} sunscreen`]) {
    await sleep(250);
    try {
      for (const p of await search(q)) for (const v of p.variants ?? []) {
        const sellerName = String(v.seller?.name ?? ''), host = hostOf(v);
        // Brand's own store: the seller's website matches the given domain, or (no domain given) the brand name is in the seller's website name.
        const mine = domain ? root(host) === root(domain) : norm(root(host)).includes(norm(name!).slice(0, 8)) || norm(sellerName).includes(norm(name!));
        if (!mine || B2B.test(sellerName) || /gift ?card/i.test(String(p.title ?? ''))) continue;
        const key = `${p.id}`;
        const inStock = v?.availability?.available === true;
        const prev = seen.get(key);
        seen.set(key, { title: String(p.title ?? ''), inStock: (prev?.inStock ?? false) || inStock, seller: sellerName, host, price: String(v.price?.amount ?? v.price ?? '') });
      }
    } catch (e) { err = (e as Error).message; }
  }
  const list = [...seen.values()];
  const inStock = list.filter((x) => x.inStock).length;
  if (list.length) official++;
  const sellers = [...new Set(list.map((x) => `${x.seller} (${x.host})`))].slice(0, 2).join(' | ');
  console.log(`${name!.padEnd(26)} ${err ? 'ERROR ' + err : list.length ? `FOUND ${String(list.length).padStart(2)} products, ${inStock} in stock` : 'not found as an own store'}`);
  if (list.length) console.log(`      seller: ${sellers}\n      example: ${list[0]!.title.slice(0, 60)} ${list[0]!.price}`);
}
console.log(`\n${official} of ${args.length} brands have their own store in Shopify's catalogue.`);
console.log('Check the seller website in each line yourself: it must be the brand\'s official site. To add a brand to the service, run npm run brands:check after adding it to src/products/brands-extra.json.');
