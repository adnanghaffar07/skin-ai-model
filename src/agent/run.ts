import { DISCLAIMER, RULE_VERSION } from '../rules/rules.ts';
import { runPreview, runScan } from '../pipeline.ts';
import { routineToNeeds } from '../products/needs.ts';
import { suggestProducts } from '../products/recommend.ts';
import { buildGroundedPrompt, verifyCitations } from '../rag/ground.ts';
import type { Hit } from '../rag/types.ts';
import type { ScanResult } from '../types.ts';
import { explanationIsSafe, filterCards } from './safety.ts';
import type { AgentDeps, AgentInput, AgentOutput, AgentStep, SourceRef } from './types.ts';

const firstSentence = (s: string) => {
  const m = s.match(/^.*?[.!?](\s|$)/);
  return (m ? m[0] : s).trim();
};

function templateText(headline: string, am: string[], pm: string[], hits: Hit[]): string {
  const parts = [headline, `Your routine: ${am.join(', ')} in the morning, and ${pm.join(', ')} in the evening.`];
  hits.forEach((h, i) => parts.push(`${firstSentence(h.chunk.content)} [${i + 1}]`));
  return parts.join(' ');
}

/**
 * Fixed, auditable workflow (not an autonomous loop):
 * consent gate -> scan or questionnaire preview -> rules routine -> sources -> products -> explanation -> safety re-check.
 * The model only describes the photo and optionally words the explanation. Code decides everything else.
 */
export async function runAgent(deps: AgentDeps, input: AgentInput): Promise<AgentOutput> {
  const now = (deps.now ?? (() => new Date()))();
  const q = input.questionnaire;
  const diag: AgentOutput['diagnostics'] = { notes: [...(input.mapper_notes ?? [])], errors: [], rejected: [] };
  let status: AgentOutput['status'] = 'ok';
  let mode: AgentOutput['mode'] = 'preview';
  let result: ScanResult;

  if (input.scan && !input.scan_consent) {
    diag.notes.push('Photo ignored: no scan consent.');
    result = runPreview(q);
  } else if (input.scan) {
    const r = await runScan(deps.provider, input.scan, q);
    if (r.status === 'ok') { result = r; mode = 'scan'; }
    else {
      diag.errors.push(...r.errors);
      diag.notes.push('Scan could not be analysed; used questionnaire answers only.');
      status = 'degraded';
      result = runPreview(q);
    }
  } else {
    result = runPreview(q);
  }

  const routine = result.routine!;
  const needs = routineToNeeds(routine);

  // Sources from approved content (one best chunk per need), numbered for citation.
  const hits: Hit[] = [];
  const hitIndex = new Map<string, number>();
  const sourcesByItem = new Map<string, SourceRef[]>();
  if (deps.knowledge) {
    for (const n of needs) {
      const h = (await deps.knowledge.search(n.search_text, 1))[0];
      if (!h) continue;
      if (!hitIndex.has(h.chunk.id)) { hits.push(h); hitIndex.set(h.chunk.id, hits.length); }
      sourcesByItem.set(n.item_code, [{ n: hitIndex.get(h.chunk.id)!, label: h.chunk.citation_label }]);
    }
  }
  const withSources = (s: typeof routine.am[number]): AgentStep => ({ ...s, sources: sourcesByItem.get(s.item_code) ?? [] });

  // Real products (optional), then re-checked here regardless of what the source claims.
  const products: AgentOutput['products'] = [];
  if (deps.productSource) {
    try {
      for (const s of await suggestProducts(routine, deps.productSource, input.market)) {
        const { kept, dropped } = filterCards(s.cards, q, input.market);
        s.rejected.forEach((r) => diag.rejected.push({ need_code: s.need.item_code, url: r.url, reason: r.reason }));
        dropped.forEach((d) => diag.rejected.push({ need_code: s.need.item_code, url: d.card.source_url, reason: d.reason }));
        products.push({ need: s.need, cards: kept });
      }
    } catch (e) {
      diag.errors.push(`product lookup failed: ${(e as Error).message}`);
      status = 'degraded';
    }
  }

  // Explanation: model wording if available and verified, else deterministic template.
  const am = routine.am.map((s) => s.label.toLowerCase());
  const pm = routine.pm.map((s) => s.label.toLowerCase());
  const template = templateText(result.findings!.headline, am, pm, hits);
  let text = template;
  let writtenBy: AgentOutput['explanation']['written_by'] = 'template';
  if (deps.generate) {
    try {
      const facts = [result.findings!.headline, `Morning: ${am.join(', ')}`, `Evening: ${pm.join(', ')}`];
      const candidate = (await deps.generate(buildGroundedPrompt(facts, hits))).trim();
      const cites = verifyCitations(candidate, hits.length);
      if (explanationIsSafe(candidate) && cites.ok) { text = candidate; writtenBy = 'model'; }
      else diag.notes.push(`Model explanation rejected: ${cites.ok ? 'unsafe wording' : cites.errors.join('; ')}. Template used.`);
    } catch (e) {
      diag.errors.push(`explanation model failed: ${(e as Error).message}`);
    }
  }

  return {
    schema_version: '0.1',
    mode, status,
    market: input.market,
    generated_at: now.toISOString(),
    rule_version: RULE_VERSION,
    scan_provider: mode === 'scan' ? result.provider : null,
    findings: result.findings!,
    routine: { am: routine.am.map(withSources), pm: routine.pm.map(withSources), excluded: routine.excluded },
    products,
    explanation: { text, written_by: writtenBy, sources: hits.map((h, i) => ({ n: i + 1, label: h.chunk.citation_label })) },
    dermatologist_note: result.dermatologist_note,
    disclaimer: DISCLAIMER,
    diagnostics: diag,
  };
}
