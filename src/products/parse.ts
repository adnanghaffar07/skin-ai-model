import type { ParsedPage } from './types.ts';

const RX = /prescription[- ]only|\brx only\b|requires a prescription|prescription required/i;

const decode = (s: string) =>
  s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
export const stripTags = (s: string) => decode(s.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

function jsonLdBlocks(html: string): unknown[] {
  const out: unknown[] = [];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try { out.push(JSON.parse(m[1])); } catch { /* ignore malformed block */ }
  }
  return out;
}

function findProducts(node: unknown, acc: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(node)) node.forEach((n) => findProducts(n, acc));
  else if (node && typeof node === 'object') {
    const o = node as Record<string, unknown>;
    const t = o['@type'];
    if (t === 'Product' || (Array.isArray(t) && t.includes('Product'))) acc.push(o);
    if (o['@graph']) findProducts(o['@graph'], acc);
  }
  return acc;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

function firstImage(v: unknown): string | null {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return firstImage(v[0]);
  if (v && typeof v === 'object') return str((v as Record<string, unknown>).url);
  return null;
}

function meta(html: string, key: string): string | null {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*content=["']([^"']*)["']|<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${key}["']`, 'i');
  const m = html.match(re);
  return m ? decode(m[1] ?? m[2]) : null;
}

const toNumber = (v: unknown): number | null => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.replace(/[^0-9.]/g, '')) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : null;
};

function absolute(url: string | null, base: string): string | null {
  if (!url) return null;
  try { return new URL(url, base).toString(); } catch { return null; }
}


const STOP_RX = /\b(directions|how to use|warnings?|cautions?|storage|made in|distributed by|manufactured|shop now|reviews?|you may also like)\b/i;

/** A real ingredient list: at least 6 short items. `strict` rejects the whole list if any item is long (we cannot tell where it ends). */
function asList(seg: string, strict: boolean): string | null { return asListEnd(seg, strict).list; }

/**
 * Same as asList, and also says whether the list clearly ended inside the text (a long sentence or a new "Label:" follows it).
 * Only a long sentence after the list counts as a clear end; a label glued to the last item still rejects the list.
 */
function asListEnd(seg: string, strict: boolean): { list: string | null; ended: boolean } {
  const items: string[] = [];
  let ended = false;
  for (const raw of seg.split(/[,;]/)) {
    const it = raw.trim();
    if (!it) continue;
    if (/&[a-z#0-9]+/i.test(it)) return { list: null, ended: false };
    if (it.includes(':')) return { list: null, ended: false }; // a label glued to the last item: we cannot tell where the list ends
    if (items.length === 0 && /^(that|which|such|and|the|this|these)\b/i.test(it)) return { list: null, ended: false };
    // Marketing sentences or glued page text are not an ingredient list; reading them could hide a real ingredient such as fragrance.
    if (it.length > 80) { if (strict) return { list: null, ended: false }; ended = true; break; }
    items.push(it);
  }
  return { list: items.length >= 6 ? items.join(', ').replace(/\.$/, '') : null, ended };
}

/**
 * Finds a full ingredient list in page text, or null. Safety rules: never accept "key / active ingredients" marketing lists,
 * need at least 6 items, and if we cannot tell where the list ends we return null (a cut-off list could hide "Parfum").
 */
export function extractIngredients(text: string): string | null {
  for (const m of text.matchAll(/(?:\b(key|active|hero|star|featured|free from|without)\s+)?\bingredients?\b\s*(?:list)?\s*[:\-]?\s*/gi)) {
    if (m[1]) continue;
    const start = (m.index ?? 0) + m[0].length;
    let seg = text.slice(start, start + 2500);
    const runsToCutoff = seg.length >= 2500;
    // Pages often repeat the heading ("Ingredients Ingredients Active Ingredient: Zinc Oxide ..."): skip the repeats and the active label, keep the actives in the list.
    seg = seg.replace(/^(?:ingredients?\b\s*:?\s*)+/i, '').replace(/^(?:active ingredients?(?:\s*\(s\))?\s*:\s*)/i, '');
    const stop = seg.search(STOP_RX);
    if (stop >= 0) seg = seg.slice(0, stop);
    const got = asListEnd(seg, false);
    // Without a stop word, the list must have ended by itself inside the text; a list that runs to the cut-off might be incomplete.
    if (got.list && (stop >= 0 || got.ended || !runsToCutoff)) return got.list;
  }
  return null;
}

const unescapeJson = (v: string): string =>
  stripTags(v.replace(/\\u([0-9a-f]{4})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))).replace(/\\[nrt]/g, ' ').replace(/\\"/g, '"').replace(/\\\//g, '/'));

/** Some stores keep the list in script data ("ingredients": "Aqua, ..."), not in visible text. */
export function jsonIngredients(html: string): string | null {
  for (const m of html.matchAll(/["'](?:ingredients?|inci|ingredient_?list|ingredients_?list|fullIngredients?)["']\s*[:=]\s*"((?:[^"\\]|\\.){40,6000})"/gi)) {
    const got = asList(unescapeJson(m[1]!), true);
    if (got) return got;
  }
  return null;
}

/** Drug-style "Active Ingredient(s): ..." line, so an active such as retinol is not missed when only the inactive list is read. */
export function activeIngredients(text: string): string | null {
  const m = text.match(/\bactive ingredients?(?:\(s\))?(?:\s*&\s*concentrations?)?\s*[:\-]\s*(.{3,200}?)(?=\s(?:ingredient insights|inactive|purpose|uses|directions)|$)/i);
  return m ? m[1]!.trim().replace(/\.$/, '') : null;
}

function ingredientsText(text: string, html: string): string | null {
  const list = extractIngredients(text) ?? jsonIngredients(html);
  if (!list) return null;
  const actives = activeIngredients(text);
  return actives && !list.includes(actives) ? `${actives}, ${list}` : list;
}

/** Reads name, price, image etc. from a product page using structured data first, then Open Graph. Pure function. */
export function parseProductPage(html: string, pageUrl: string): ParsedPage {
  const product = jsonLdBlocks(html).flatMap((b) => findProducts(b))[0];
  let name: string | null = null, brand: string | null = null, price: number | null = null;
  let currency: string | null = null, image: string | null = null, desc: string | null = null;
  let inStock: boolean | null = null;
  let sku: string | null = null;

  if (product) {
    name = str(product.name);
    desc = str(product.description);
    sku = str(product.sku) ?? str(product.productID) ?? str(product.mpn);
    image = firstImage(product.image);
    const b = product.brand;
    brand = typeof b === 'string' ? b : b && typeof b === 'object' ? str((b as Record<string, unknown>).name) : null;
    const offers = Array.isArray(product.offers) ? product.offers[0] : product.offers;
    if (offers && typeof offers === 'object') {
      const o = offers as Record<string, unknown>;
      price = toNumber(o.price ?? o.lowPrice);
      currency = str(o.priceCurrency);
      const av = str(o.availability);
      if (av) inStock = /InStock/i.test(av) ? true : /OutOfStock|SoldOut/i.test(av) ? false : null;
    }
  }
  name ??= meta(html, 'og:title');
  desc ??= meta(html, 'og:description');
  image ??= meta(html, 'og:image');
  price ??= toNumber(meta(html, 'product:price:amount'));
  currency ??= meta(html, 'product:price:currency');

  const text = stripTags(html);

  return {
    name, brand, price, currency: currency ? currency.toUpperCase() : null,
    image_url: absolute(image, pageUrl), description: desc, in_stock: inStock,
    ingredients_text: ingredientsText(text, html),
    looks_prescription_only: RX.test(text),
    sku,
  };
}
