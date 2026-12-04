// Finds product page addresses in a site's sitemap, so we can test whether our page reader can read a brand site.

/** All <loc> addresses in a sitemap, and whether it is an index (a list of other sitemaps). */
export function sitemapLocs(xml: string): { urls: string[]; isIndex: boolean } {
  const isIndex = /<sitemapindex/i.test(xml);
  const urls = [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?\s*([^<\s\]]+)\s*(?:\]\]>)?\s*<\/loc>/gi)].map((m) => m[1]!.replace(/&amp;/g, '&'));
  return { urls, isIndex };
}

const SKIN = /cleanser|wash|moisturi[sz]er|cream|serum|sunscreen|spf|lotion|gel|toner|essence|mask|balm|oil|treatment|eye/i;

/** Up to `max` https product pages, spread across the list, preferring skin care names. */
export function pickProductUrls(urls: string[], max = 3): string[] {
  const products = [...new Set(urls)].filter((u) => {
    try {
      const p = new URL(u);
      return p.protocol === 'https:' && /\/(products?|p|shop|item)\//i.test(p.pathname) && !/\.(jpe?g|png|gif|webp|pdf|xml)$/i.test(p.pathname);
    } catch { return false; }
  });
  const skin = products.filter((u) => SKIN.test(u));
  const list = skin.length >= max ? skin : products;
  const step = Math.max(1, Math.floor(list.length / max));
  const out: string[] = [];
  for (let i = 0; i < list.length && out.length < max; i += step) out.push(list[i]!);
  return out;
}

/** Child sitemaps of an index that most likely list products (at most `max`). */
export function productSitemaps(urls: string[], max = 2): string[] {
  const p = urls.filter((u) => /product/i.test(u) && !/\.gz$/i.test(u));
  return (p.length ? p : urls.filter((u) => !/\.gz$/i.test(u))).slice(0, max);
}
