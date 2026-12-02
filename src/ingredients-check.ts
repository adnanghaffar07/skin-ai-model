// npm run ingredients:check -- <product page url> [more urls]
// Shows why the service can or cannot read the ingredient list of a brand's product page.
// With no address it tries a few sunscreen pages the service could not read.
import { makeFetchHtml } from './products/live-deps.ts';
import { parseProductPage, extractIngredients, jsonIngredients, activeIngredients } from './products/parse.ts';

const urls = process.argv.slice(2).filter((a) => a.startsWith('https://'));
const list = urls.length ? urls : [
  'https://dermae.com/products/sun-defense-mineral-oil-free-sunscreen-spf30-face',
  'https://www.sunbum.com/products/original-spf-30-sunscreen-face-stick-0-45-oz',
  'https://v1.goodmolecules.com/products/moisturizing-rich-sunscreen-spf-30',
  'https://checkout.elfcosmetics.com/products/suntouchable-whoa-glow-spf-30-sunlight',
  'https://www.herocosmetics.us/products/gentle-cleanser',
];
const fetchHtml = makeFetchHtml(8000);
for (const url of list) {
  console.log(`\n== ${url}`);
  let html = '';
  try { html = await fetchHtml(url); } catch (e) { console.log(`   NOT FETCHED: ${(e as Error).message}`); continue; }
  const text = parseProductPage(html, url);
  const plain = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  console.log(`   fetched ${html.length} bytes; in visible text: ${extractIngredients(plain) ? 'LIST FOUND' : 'no list'}; in script data: ${jsonIngredients(html) ? 'LIST FOUND' : 'no list'}; active line: ${activeIngredients(plain) ?? 'none'}`);
  console.log(`   result used by the service: ${text.ingredients_text ? text.ingredients_text.slice(0, 120) + '...' : 'NOT READABLE'}`);
  if (!text.ingredients_text) {
    const at = [...plain.matchAll(/ingredient/gi)].slice(0, 3).map((m) => plain.slice(Math.max(0, (m.index ?? 0) - 40), (m.index ?? 0) + 160));
    console.log(at.length ? '   text near the word "ingredient":\n     - ' + at.join('\n     - ') : '   the word "ingredient" is not in the page (likely built by JavaScript or sits in an image)');
  }
}
