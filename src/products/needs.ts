import type { Routine } from '../types.ts';
import type { ProductNeed } from './types.ts';

/** One need per distinct routine item (AM and PM share a product when the item is the same). */
export function routineToNeeds(routine: Routine): ProductNeed[] {
  const seen = new Map<string, ProductNeed>();
  for (const s of [...routine.am, ...routine.pm]) {
    if (seen.has(s.item_code)) continue;
    const ing = s.ingredients.map((i) => i.replace(/_/g, ' ')).join(' ');
    seen.set(s.item_code, {
      item_code: s.item_code, type: s.type, label: s.label, ingredients: s.ingredients, reason: s.reason,
      search_text: `${s.label} ${ing}`.replace(/\(.*?\)/g, '').trim(),
    });
  }
  return [...seen.values()];
}
