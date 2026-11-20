// Shows what our page reader finds on real store pages. Usage: npm run page-check -- <url> [<url> ...]
import { liveWebDeps } from './products/live-deps.ts';
import { authFromEnv } from './providers/gemini-client.ts';
import { parseProductPage, stripTags } from './products/parse.ts';

const urls = process.argv.slice(2);
if (!urls.length) { console.error('Usage: npm run page-check -- <product page url> [...]'); process.exit(1); }
const deps = liveWebDeps(authFromEnv());

for (const url of urls) {
  console.log(`\n=== ${url}`);
  try {
    const html = await deps.fetchHtml(url);
    const p = parseProductPage(html, url);
    console.log(JSON.stringify({ name: p.name, brand: p.brand, price: p.price, currency: p.currency, in_stock: p.in_stock, sku: p.sku, image: Boolean(p.image_url),
      ingredients_found: p.ingredients_text !== null, ingredients_start: p.ingredients_text?.slice(0, 120) ?? null }, null, 2));
    if (p.ingredients_text === null) {
      const text = stripTags(html);
      const hits = [...text.matchAll(/ingredient/gi)].slice(0, 4).map((m) => text.slice(Math.max(0, (m.index ?? 0) - 40), (m.index ?? 0) + 200));
      console.log(`html size ${html.length}; word "ingredient" appears ${[...text.matchAll(/ingredient/gi)].length} times in page text; in scripts: ${[...html.matchAll(/ingredient/gi)].length}`);
      hits.forEach((h, i) => console.log(`  context ${i + 1}: ${h}`));
      const raw = [...html.matchAll(/ingredient/gi)].filter((m) => /["'](?:[\w-]*ingredient[\w-]*)["']\s*[:=]/i.test(html.slice(Math.max(0, (m.index ?? 0) - 2), (m.index ?? 0) + 40)) || /ingredient\w*["']\s*[:=]/i.test(html.slice(m.index ?? 0, (m.index ?? 0) + 40))).slice(0, 5);
      raw.forEach((m, i) => console.log(`  script ${i + 1}: ${html.slice(Math.max(0, (m.index ?? 0) - 30), (m.index ?? 0) + 260).replace(/\s+/g, ' ')}`));
    }
  } catch (e) { console.log('FAILED:', (e as Error).message); }
}
