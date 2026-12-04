// Tests which brand websites WITHOUT a Shopify store our page reader can read (name, price in USD, image).
// Needs brands-check-results.csv (from npm run brands:check). Writes src/products/brand-sites.json (the sites the service may read).
// Polite: robots.txt is respected, a few pages per site, clear user agent. Sites that block us are simply left out.
// Usage: npm run sites:check
import { readFileSync, writeFileSync } from 'node:fs';
import { makeFetchHtml } from './products/live-deps.ts';
import { hostMatches } from './products/check.ts';
import { parseProductPage } from './products/parse.ts';
import { pickProductUrls, productSitemaps, sitemapLocs } from './products/sitemap.ts';

const fetchHtml = makeFetchHtml(12000);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const rows = readFileSync('brands-check-results.csv', 'utf8').split(/\r?\n/).slice(1).filter(Boolean)
  .map((l) => (l.match(/"([^"]*)"/g) ?? []).map((x) => x.slice(1, -1)));
const targets = rows.filter((r) => r[4] === 'no' && r[3]).map((r) => ({ brand: r[1]!, domain: r[3]! }));

async function productPages(domain: string): Promise<{ urls: string[]; note: string }> {
  const origin = `https://${domain}`;
  const starts = [`${origin}/sitemap.xml`];
  try {
    const rt = await fetch(`${origin}/robots.txt`, { signal: AbortSignal.timeout(8000) });
    if (rt.ok) for (const m of (await rt.text()).matchAll(/^\s*sitemap:\s*(\S+)/gim)) starts.push(m[1]!);
  } catch { /* no robots file: fine */ }
  let note = 'no sitemap found';
  for (const s of [...new Set(starts)].slice(0, 3)) {
    try {
      await sleep(300);
      const first = sitemapLocs(await fetchHtml(s));
      let pages = first.urls;
      if (first.isIndex) {
        pages = [];
        for (const child of productSitemaps(first.urls)) {
          try { await sleep(300); pages.push(...sitemapLocs(await fetchHtml(child)).urls); } catch (e) { note = (e as Error).message; }
        }
      }
      const urls = pickProductUrls(pages.filter((u) => hostMatches(u, [domain])), 3);
      if (urls.length) return { urls, note: '' };
      note = 'sitemap has no product pages';
    } catch (e) { note = (e as Error).message; }
  }
  return { urls: [], note };
}

interface Result { brand: string; domain: string; status: string; readable: number; tested: number; currency: string | null; sample_url: string | null }

async function check(t: { brand: string; domain: string }): Promise<Result> {
  const { urls, note } = await productPages(t.domain);
  if (!urls.length) return { ...t, status: note, readable: 0, tested: 0, currency: null, sample_url: null };
  let readable = 0, currency: string | null = null, sample: string | null = null, why = '';
  for (const u of urls) {
    try {
      await sleep(400);
      const p = parseProductPage(await fetchHtml(u), u);
      if (!p.name) why = 'no product name';
      else if (p.price === null || p.price <= 0) why = 'no price (the brand sells through other stores)';
      else if (p.currency !== 'USD') why = `price is in ${p.currency ?? 'unknown currency'}, not USD`;
      else if (!p.image_url) why = 'no image';
      else { readable++; currency = p.currency; sample ??= u; }
    } catch (e) { why = (e as Error).message; }
  }
  return { ...t, status: readable >= 2 ? 'OK' : readable === 1 ? `partial: ${why}` : why, readable, tested: urls.length, currency, sample_url: sample };
}

const results: Result[] = [];
let next = 0;
async function worker() {
  while (next < targets.length) {
    const i = next++;
    const r = await check(targets[i]!);
    results[i] = r;
    console.log(`${String(i + 1).padStart(3)} ${r.brand.padEnd(28)} ${r.status === 'OK' ? `OK  ${r.readable}/${r.tested} pages` : `no  ${r.status}`}`);
  }
}
await Promise.all([worker(), worker(), worker(), worker()]);

const ok = results.filter((r) => r.status === 'OK');
writeFileSync(new URL('./products/brand-sites.json', import.meta.url),
  JSON.stringify(ok.map((r) => ({ brand: r.brand, domain: r.domain, sample_url: r.sample_url })), null, 1) + '\n');
console.log(`\n${ok.length} of ${targets.length} brand sites can be read: ${ok.map((r) => r.brand).join(', ')}`);
console.log('Saved src/products/brand-sites.json (the service reads only these sites, and only when SHOPIFY_WEB_FALLBACK=true).');
const why = new Map<string, number>();
for (const r of results.filter((x) => x.status !== 'OK')) { const k = r.status.replace(/^partial: /, '').replace(/\d+/g, 'N').slice(0, 60); why.set(k, (why.get(k) ?? 0) + 1); }
console.log('Why the others cannot be read:', [...why.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} (${n})`).join('; '));
