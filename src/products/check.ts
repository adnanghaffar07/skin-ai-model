import { CATALOG } from '../rules/catalog.ts';
import { filterEligible } from '../rules/rules.ts';
import { mapReactionText } from '../questionnaire.ts';
import type { Questionnaire } from '../types.ts';
import { needMismatch } from './match.ts';
import type { Market, ParsedPage, ProductCard, ProductNeed } from './types.ts';

const CURRENCY: Record<Market, 'USD' | 'CAD'> = { US: 'USD', CA: 'CAD' };

/** Ingredients this customer must avoid: allergies plus every ingredient of items the safety rules excluded. */
export function avoidIngredients(q: Questionnaire): Set<string> {
  const avoid = new Set(q.allergies.map((a) => a.toLowerCase()));
  const { excluded } = filterEligible(q);
  for (const e of excluded) {
    const item = CATALOG.find((c) => c.code === e.item_code);
    item?.ingredients.forEach((i) => avoid.add(i));
  }
  return avoid;
}

export function hostMatches(url: string, allowed: string[]): string | null {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return allowed.some((d) => host === d || host.endsWith(`.${d}`)) ? host : null;
  } catch { return null; }
}

export type CardCheck = { ok: true; card: ProductCard } | { ok: false; reason: string };

/** Turns a parsed page into a card, or says why it was rejected. All safety checks happen here, in code. */
export function makeCard(
  p: ParsedPage, need: ProductNeed, url: string, market: Market, q: Questionnaire, now = new Date(), allowUnverified = false, allowOutOfStock = false,
): CardCheck {
  if (p.looks_prescription_only) return { ok: false, reason: 'prescription-only product' };
  if (!p.name) return { ok: false, reason: 'no product name' };
  if (p.price === null || p.price <= 0) return { ok: false, reason: 'no valid price' };
  if (p.currency !== CURRENCY[market]) return { ok: false, reason: `currency ${p.currency ?? 'missing'} does not match market ${market}` };
  if (!p.image_url || !p.image_url.startsWith('https://')) return { ok: false, reason: 'no https image' };
  if (p.in_stock === false && !allowOutOfStock) return { ok: false, reason: 'out of stock' };

  const detected = p.ingredients_text ? mapReactionText(p.ingredients_text).ingredients : [];
  const verified = p.ingredients_text !== null;
  const mismatch = needMismatch(p.name, p.description, need, detected);
  if (mismatch) return { ok: false, reason: `does not match this step: ${mismatch}` };
  const avoid = avoidIngredients(q);
  if (!verified && avoid.size > 0 && !allowUnverified) return { ok: false, reason: 'ingredients not readable; cannot confirm it is safe for this customer' };
  const clash = detected.find((i) => avoid.has(i));
  if (clash) return { ok: false, reason: `contains ${clash}, which this customer should avoid` };

  return {
    ok: true,
    card: {
      need_code: need.item_code, name: p.name, brand: p.brand, price: p.price, currency: CURRENCY[market],
      image_url: p.image_url, description: p.description, in_stock: p.in_stock,
      source_url: url, source_domain: new URL(url).hostname, fetched_at: now.toISOString(),
      ingredients_verified: verified, detected_ingredients: detected,
      external_id: p.sku ?? null,
      ingredients_inci: p.ingredients_text
        ? p.ingredients_text.split(/[,;]/).map((x) => x.replace(/\.$/, '').trim()).filter(Boolean).slice(0, 120)
        : null,
    },
  };
}
