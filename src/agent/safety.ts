import { avoidIngredients } from '../products/check.ts';
import type { ProductCard } from '../products/types.ts';
import type { Questionnaire } from '../types.ts';
import type { AgentOutput } from './types.ts';

const CURRENCY = { US: 'USD', CA: 'CAD' } as const;

/** Last line of defence: drops any card that breaks a safety rule, whatever the source claimed. */
export function filterCards(cards: ProductCard[], q: Questionnaire, market: 'US' | 'CA', allowUnverified = false) {
  const avoid = avoidIngredients(q);
  const kept: ProductCard[] = [];
  const dropped: { card: ProductCard; reason: string }[] = [];
  for (const c of cards) {
    const clash = c.detected_ingredients.find((i) => avoid.has(i));
    if (clash) dropped.push({ card: c, reason: `post-check: contains ${clash}` });
    else if (!c.ingredients_verified && avoid.size > 0 && !allowUnverified) dropped.push({ card: c, reason: 'post-check: ingredients unverified' });
    else if (c.currency !== CURRENCY[market]) dropped.push({ card: c, reason: 'post-check: wrong currency' });
    else if (!c.source_url.startsWith('https://') || !c.image_url.startsWith('https://')) dropped.push({ card: c, reason: 'post-check: non-https link' });
    else if (!(c.price > 0)) dropped.push({ card: c, reason: 'post-check: invalid price' });
    else kept.push(c);
  }
  return { kept, dropped };
}

/** Words a model-written explanation must not contain (diagnosis, medicines, dosing). */
const DENY = /\b(you have|you suffer|diagnos\w*|prescri\w*|dosage|dose|\d+\s?mg)\b/i;
export const explanationIsSafe = (text: string) => text.length > 0 && text.length <= 1200 && !DENY.test(text);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Structural check of the final JSON the mobile app will receive. */
export function validateAgentOutput(o: unknown): { ok: true } | { ok: false; errors: string[] } {
  const e: string[] = [];
  if (!isObj(o)) return { ok: false, errors: ['output must be an object'] };
  if (o.schema_version !== '0.1') e.push('schema_version');
  if (!['scan', 'preview'].includes(o.mode as string)) e.push('mode');
  if (!['ok', 'degraded'].includes(o.status as string)) e.push('status');
  if (!['US', 'CA'].includes(o.market as string)) e.push('market');
  for (const k of ['generated_at', 'rule_version', 'disclaimer']) if (typeof o[k] !== 'string') e.push(k);
  if (!isObj(o.findings) || typeof o.findings.headline !== 'string' || !Array.isArray(o.findings.findings)) e.push('findings');
  const r = o.routine;
  if (!isObj(r) || !Array.isArray(r.am) || !Array.isArray(r.pm) || !Array.isArray(r.excluded)) e.push('routine');
  else for (const s of [...(r.am as unknown[]), ...(r.pm as unknown[])]) {
    if (!isObj(s) || typeof s.item_code !== 'string' || typeof s.order !== 'number' || !Array.isArray(s.sources)) { e.push('routine step'); break; }
  }
  if (!Array.isArray(o.products)) e.push('products');
  else for (const p of o.products as unknown[]) {
    if (!isObj(p) || !Array.isArray(p.cards)) { e.push('products entry'); break; }
    for (const c of p.cards as unknown[]) {
      if (!isObj(c) || typeof c.name !== 'string' || typeof c.price !== 'number' || typeof c.source_url !== 'string' || typeof c.image_url !== 'string') { e.push('product card'); break; }
    }
  }
  const x = o.explanation;
  if (!isObj(x) || typeof x.text !== 'string' || !['template', 'model'].includes(x.written_by as string) || !Array.isArray(x.sources)) e.push('explanation');
  const d = o.dermatologist_note;
  if (!isObj(d) || typeof d.suggested !== 'boolean' || typeof d.reason !== 'string') e.push('dermatologist_note');
  if (!isObj(o.diagnostics)) e.push('diagnostics');
  return e.length ? { ok: false, errors: e } : { ok: true };
}
