import type { Hit } from './types.ts';
import type { Routine, RoutineStep } from '../types.ts';
import type { MemoryStore } from './store.ts';

/**
 * Prompt for the wording step (Gemini or a small local model). The model may only use the numbered
 * excerpts and must cite them as [1], [2]. Safety decisions are NOT delegated to the model.
 */
export function buildGroundedPrompt(facts: string[], hits: Hit[]): string {
  const excerpts = hits.map((h, i) => `[${i + 1}] ${h.chunk.content}`).join('\n');
  return `Write a short, friendly explanation for the customer.
Use ONLY the facts and excerpts below. Do not add medical claims, diagnoses or medicines.
After each claim taken from an excerpt, add its number like [1]. If the excerpts do not cover something, leave it out.

Facts:
${facts.map((f) => `- ${f}`).join('\n')}

Excerpts:
${excerpts || '(none)'}`;
}

export interface CitationCheck { ok: boolean; errors: string[] }

/** Rejects answers that cite excerpts that do not exist, or that make claims with no citation at all. */
export function verifyCitations(answer: string, hitCount: number): CitationCheck {
  const errors: string[] = [];
  const refs = [...answer.matchAll(/\[(\d+)\]/g)].map((m) => Number(m[1]));
  if (hitCount === 0 && refs.length > 0) errors.push('answer cites sources but none were retrieved');
  if (hitCount > 0 && refs.length === 0) errors.push('answer has no citations');
  for (const r of refs) if (r < 1 || r > hitCount) errors.push(`citation [${r}] does not exist`);
  return { ok: errors.length === 0, errors };
}

export interface CitedStep extends RoutineStep { sources: { label: string; score: number }[] }
export interface CitedRoutine { am: CitedStep[]; pm: CitedStep[]; excluded: Routine['excluded'] }

/** Attaches the best matching approved source(s) to each routine step. Empty if nothing relevant. */
export async function attachSources(routine: Routine, store: MemoryStore, k = 1): Promise<CitedRoutine> {
  const cache = new Map<string, { label: string; score: number }[]>();
  const cite = async (s: RoutineStep) => {
    const key = s.item_code;
    if (!cache.has(key)) {
      const q = `${s.label} ${s.ingredients.join(' ').replace(/_/g, ' ')}`;
      cache.set(key, (await store.search(q, k)).map((h) => ({ label: h.chunk.citation_label, score: Number(h.score.toFixed(3)) })));
    }
    return { ...s, sources: cache.get(key)! };
  };
  return {
    am: await Promise.all(routine.am.map(cite)),
    pm: await Promise.all(routine.pm.map(cite)),
    excluded: routine.excluded,
  };
}
