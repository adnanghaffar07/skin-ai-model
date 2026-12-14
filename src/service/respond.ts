// One request in, one response out. Fixed steps, all safety decisions in code, a hard time budget.
import { climateFrom, climateNote } from '../rules/climate.ts';
import { avoidIngredients } from '../products/check.ts';
import { filterCards } from '../agent/safety.ts';
import { runPreview, runScan } from '../pipeline.ts';
import { routineToNeeds } from '../products/needs.ts';
import { extraNeeds } from '../rules/extras.ts';
import { withTimeout } from '../providers/gemini-client.ts';
import type { AiProvider } from '../providers/ai-provider.ts';
import type { ProductSource } from '../products/types.ts';
import type { Assessment, Questionnaire, ScanInput, ScanResult } from '../types.ts';
import { ApiError, SCHEMA_VERSION, type ApiRequest, type ApiResponse, type ConcernCode, type ConcernOut, type Market, type ProductOut } from './contract.ts';
import { combineAssessments } from './frames.ts';
import { ageRange, findingsToAssessment, goalKind, mapProfile } from './map.ts';
import { ownedConflict } from './owned.ts';
import { guardRaw, normalizeIssues, photoMessages } from './photo.ts';
import { buildWellness } from './wellness.ts';
import { buildSuggestions, type GoalKind } from './suggestions.ts';
import { parseWellness, type AiWellness, type WellnessFacts, type WellnessWriter } from './wellness-model.ts';
import { FEATURE_TO_CONCERN, candidate, categoryOf, chooseOptions, contractReject, toProductOut, WHY, type Slot } from './products.ts';

export interface ServiceDeps {
  /** Photo scan model (Option 2). Without it, a photo link is ignored and the answers are used. */
  provider?: AiProvider;
  fetchImage?: (url: string) => Promise<ScanInput>;
  productSourceFor?: (q: Questionnaire, market: Market) => ProductSource | null;
  modelVersion: string;
  /** Clock for the season when the phone sends no weather. Tests set it; default is the real date. */
  now?: () => Date;
  /** Whole-request limit in ms (contract: Clara times out at 30 s). Default 25 s. */
  budgetMs?: number;
  /** Clara's markup, only used to leave budget room. We never add it to prices. Default 0.085. */
  markup?: number;
  requireStock?: boolean;
  /** Demo only: show products even when their ingredients could not be read (a limitation line tells the customer). Default off. */
  allowUnverifiedIngredients?: boolean;
  /** Called with the search details when no product passes (the 502 case), so the log shows why. */
  onDiag?: (diag: Record<string, unknown>) => void;
  /** True if the picture link really opens as an image. A broken link is dropped (image_url becomes null) instead of shown. */
  checkImage?: (url: string) => Promise<boolean>;
  /** Writes the wellness lines fresh for each request (text model). Optional: without it, or when it fails or answers unsafely, safe pool lines are used. */
  writeWellness?: WellnessWriter;
}

class StaticProvider implements AiProvider {
  readonly name = 'phone-scan';
  private readonly a: Assessment;
  constructor(a: Assessment) { this.a = a; }
  async analyze(): Promise<unknown> { return this.a; }
}

/** Runs the photo scan within `ms`. If time runs out, the model call is cancelled (it would otherwise keep running and costing in the background). */
async function scanWithin(provider: AiProvider, img: ScanInput, q: Questionnaire, ms: number): Promise<ScanResult> {
  const ac = new AbortController();
  try { return await withTimeout(runScan(new GuardedProvider(provider), img, q, ac.signal), ms, 'Photo scan'); }
  catch (e) { ac.abort(); throw e; }
}

/** Same for the wellness writer: after a timeout its model call is cancelled. */
async function wellnessWithin(write: WellnessWriter, facts: WellnessFacts, ms: number): Promise<unknown> {
  const ac = new AbortController();
  try { return await withTimeout(write(facts, ac.signal), ms, 'Wellness writer'); }
  catch (e) { ac.abort(); throw e; }
}

/** Every scan result passes through the photo guard first, so a covered area can never become a finding. */
class GuardedProvider implements AiProvider {
  readonly name: string;
  private readonly inner: AiProvider;
  constructor(inner: AiProvider) { this.inner = inner; this.name = inner.name; }
  async analyze(input: ScanInput, signal?: AbortSignal): Promise<unknown> { return guardRaw(await this.inner.analyze(input, signal)); }
}

const WORDS: Record<ConcernCode, string> = {
  acne_breakouts: 'breakouts', dark_spots: 'dark spots', dryness_dehydration: 'dryness', fine_lines: 'fine lines',
  redness_sensitivity: 'redness', uneven_texture: 'uneven texture',
  oiliness_shine: 'shine', dark_circles: 'dark circles',
  comedones: 'blackheads and whiteheads', enlarged_pores: 'enlarged pores', patchy_pigmentation: 'patchy pigmentation',
};
const PLURAL: Record<ConcernCode, boolean> = {
  acne_breakouts: true, dark_spots: true, dryness_dehydration: false, fine_lines: true, redness_sensitivity: false, uneven_texture: false,
  oiliness_shine: false, dark_circles: true, comedones: true, enlarged_pores: true, patchy_pigmentation: false,
};
const LEVEL = { Mild: 'mild', Moderate: 'moderate', Pronounced: 'high' } as const;
const SKIN = ['oily', 'dry', 'combination', 'normal', 'sensitive'];
const singular = (c: string) => (c === 'eye_care' ? 'eye cream' : c.replace(/s$/, ''));

export interface Diagnostics { photo: 'none' | 'used' | 'unusable'; searched: number; kept: number; rejected: string[]; ms: number; photo_errors?: string[]; wellness?: 'model' | 'template' | 'partial'; wellness_error?: string }

export async function buildResponse(req: ApiRequest, deps: ServiceDeps): Promise<{ body: ApiResponse; diag: Diagnostics }> {
  const start = Date.now();
  const budget = deps.budgetMs ?? 25000;
  const left = () => Math.max(0, start + budget - Date.now());
  const m = mapProfile(req.profile);
  const q = m.questionnaire;
  const climate = climateFrom(req.environment, deps.now?.() ?? new Date());
  q.climate = climate;
  const diag: Diagnostics = { photo: 'none', searched: 0, kept: 0, rejected: [], ms: 0 };
  const analysisLimits: string[] = [];
  // Why a photo scan failed (short, no image link), for the server log only.
  const whyFailed = (why: unknown) => {
    const t = String((why as Error)?.message ?? why).replace(/https?:\/\/\S+/g, '[link]').slice(0, 120);
    const list = (diag.photo_errors ??= []);
    if (list.length < 3 && !list.includes(t)) list.push(t);
  };

  // 1. Photo (optional). Any failure falls back to the answers; never invent photo findings.
  let result: ScanResult = runPreview(q);
  let basis: ApiResponse['analysis']['basis'] = 'questionnaire_only';
  let photoUnusable = false;
  let framesInfo: { frames_used: number; frames_total: number } | undefined;
  if (req.scan?.kind === 'frames') {
    const frames = req.scan.frames;
    let photos = 0; // at most 3 photos are read (time and cost); phone readings are free
    const parts = await Promise.all(frames.map(async (f): Promise<Assessment | null> => {
      if (f.kind === 'findings') return findingsToAssessment(f);
      if (!deps.provider || !deps.fetchImage || photos++ >= 3) return null;
      try {
        const img = await withTimeout(deps.fetchImage(f.image_url), Math.min(8000, left()), 'Photo download');
        const r = await scanWithin(deps.provider, img, q, Math.max(1000, Math.min(16000, left() * 0.6)));
        if (r.status !== 'ok') { whyFailed(r.errors[0] ?? 'scan not ok'); return null; }
        return r.assessment!;
      } catch (e) { whyFailed(e); return null; }
    }));
    const good = parts.filter((a): a is Assessment => a !== null);
    if (good.length > 0) {
      const c = combineAssessments(good);
      const r = await runScan(new GuardedProvider(new StaticProvider(c.assessment)), { imageBytes: new Uint8Array(), mimeType: 'image/jpeg' }, q);
      if (r.status === 'ok') { result = r; basis = 'questionnaire_and_photo'; diag.photo = 'used'; framesInfo = { frames_used: c.used, frames_total: frames.length }; } else { photoUnusable = true; whyFailed(r.errors[0] ?? 'combined scan not ok'); }
    } else { photoUnusable = true; if (!diag.photo_errors) whyFailed(!deps.provider || !deps.fetchImage ? 'no photo model set up' : 'no photo could be read'); }
  } else if (req.scan?.kind === 'findings') {
    const r = await runScan(new GuardedProvider(new StaticProvider(findingsToAssessment(req.scan))), { imageBytes: new Uint8Array(), mimeType: 'image/jpeg' }, q);
    if (r.status === 'ok') { result = r; basis = 'questionnaire_and_photo'; diag.photo = 'used'; } else { photoUnusable = true; whyFailed(r.errors[0] ?? 'findings not ok'); }
  } else if (req.scan?.kind === 'image') {
    const url = req.scan.image_url;
    if (!deps.provider || !deps.fetchImage) { photoUnusable = true; whyFailed('no photo model set up'); }
    else {
      try {
        const img = await withTimeout(deps.fetchImage(url), Math.min(8000, left()), 'Photo download');
        const r = await scanWithin(deps.provider, img, q, Math.max(1000, Math.min(16000, left() * 0.6)));
        if (r.status === 'ok') { result = r; basis = 'questionnaire_and_photo'; diag.photo = 'used'; } else { photoUnusable = true; whyFailed(r.errors[0] ?? 'scan not ok'); }
      } catch (e) { photoUnusable = true; whyFailed(e); }
    }
  }
  if (photoUnusable) { diag.photo = 'unusable'; analysisLimits.push('The photo could not be used, so this is based on your answers only.'); }
  else if (!req.scan) analysisLimits.push('No photo was analysed, so this is based on your answers only.');
  const photoIssues = normalizeIssues(result.assessment?.photo_quality?.issues);
  analysisLimits.push(...photoMessages(photoIssues));
  analysisLimits.push('These are cosmetic suggestions, not medical advice.');

  // 2. Analysis in the contract's codes. Only mild/moderate/high are listed.
  const asked = new Set(req.profile.concerns);
  const concerns: ConcernOut[] = [];
  for (const f of result.findings!.findings) {
    const level = LEVEL[f.level as keyof typeof LEVEL];
    const base = FEATURE_TO_CONCERN[f.feature];
    if (!level || !base) continue; // "Not seen", "Couldn't tell", dark circles and oiliness have no contract code
    const photo = f.basis === 'photo';
    const codes: ConcernCode[] = [base];
    for (const code of codes) {
      const note = photo ? f.explanation.slice(0, 200)
        : asked.has(code) ? `You said ${WORDS[code]} ${PLURAL[code] ? 'are' : 'is'} a concern.` : 'Based on your answers.';
      concerns.push({ code, level, source: photo ? 'photo' : 'questionnaire', note });
    }
  }
  const skinValue = req.profile.skin_type && SKIN.includes(req.profile.skin_type) ? req.profile.skin_type : null;
  const skinWord = skinValue ? `${skinValue.charAt(0).toUpperCase()}${skinValue.slice(1)} skin` : 'Your skin';
  const top = concerns.slice(0, 2).map((c) => WORDS[c.code]);
  const analysisSummary = top.length ? `${skinWord} with ${top.join(' and ')} as the main focus.` : `${skinWord}; no clear concerns noted.`;

  // 2b. The scan's own result, neutral: only what the scan really assessed (nothing is added or assumed).
  const scanResults = basis === 'questionnaire_and_photo'
    ? (result.assessment?.observations ?? []).map((o) => ({
      code: FEATURE_TO_CONCERN[o.feature_code] ?? o.feature_code,
      level: (o.severity === 'unknown' || o.confidence < 0.4 ? 'unknown' : o.severity === 'marked' ? 'high' : o.severity) as 'none' | 'mild' | 'moderate' | 'high' | 'unknown',
      confidence: (o.confidence >= 0.75 ? 'high' : o.confidence >= 0.5 ? 'medium' : 'low') as 'high' | 'medium' | 'low',
    }))
    : undefined;

  // 3. Safety flag. Reaction text is only matched against a fixed word list, never followed as an instruction.
  let refer = false;
  let reason: string | null = null;
  if (m.severeReaction) { refer = true; reason = 'What you described can need a professional look. Please consider seeing a doctor or dermatologist before using new products.'; }
  else if (result.dermatologist_note.suggested && basis === 'questionnaire_and_photo') { refer = true; reason = 'Something in your photo is worth a professional look. Please consider seeing a dermatologist.'; }

  // 4. Confidence
  const obs = result.assessment?.observations ?? [];
  const avg = obs.length ? obs.reduce((s, o) => s + o.confidence, 0) / obs.length : 0;
  const answered = [req.profile.skin_type, req.profile.concerns.length ? 'x' : null, req.profile.sensitivity_level, req.profile.primary_goal,
    req.profile.current_routine, req.profile.reaction_history, req.profile.monthly_budget, req.profile.product_interests.length ? 'x' : null].filter(Boolean).length;
  const confidence: ApiResponse['confidence'] = photoUnusable ? 'low'
    : basis === 'questionnaire_and_photo' ? (avg >= 0.75 ? 'high' : 'medium') : answered >= 4 ? 'medium' : 'low';

  // 5. Products from real stores, within the time left.
  const routine = result.routine!;
  const source = deps.productSourceFor?.(q, req.market) ?? null;
  if (!source) throw new ApiError(502, 'UPSTREAM_SEARCH_FAILED', 'No product source is available.');
  // Wellness writer starts now and runs while the stores are searched. It never blocks or breaks the answer.
  const goal: GoalKind | null = req.profile.primary_goal ? goalKind(req.profile.primary_goal) : null;
  const wfacts: WellnessFacts = {
    skin_type: req.profile.skin_type ?? null, season: climate.season ?? null,
    concerns: concerns.map((c) => ({ code: c.code, word: WORDS[c.code], level: c.level, source: c.source })),
    steps: [...new Map([...routine.am, ...routine.pm].map((s) => [s.item_code, { item_code: s.item_code, label: s.label ?? s.item_code }])).values()],
    profile: { goal: goal, age: ageRange(req.profile.age_range), routine: req.profile.current_routine },
    climate: { season: climate.season, heat: climate.heat, air: climate.air, uv: climate.uv, country: /^[A-Za-z]{2}$/.test(req.environment?.country ?? '') ? req.environment!.country!.toUpperCase() : null },
  };
  const aiWellness: Promise<AiWellness | null> = deps.writeWellness && (wfacts.concerns.length || wfacts.steps.length)
    ? wellnessWithin(deps.writeWellness, wfacts, Math.max(1000, Math.min(6000, left() * 0.35)))
      .then((raw) => parseWellness(raw, wfacts))
      .catch((e) => { diag.wellness_error = String((e as Error)?.message ?? e).replace(/https?:\/\/\S+/g, '[link]').slice(0, 120); return null; })
    : Promise.resolve(null);
  const slots: Slot[] = [];
  const ownedNotes: string[] = [];
  for (const need of routineToNeeds(routine)) {
    const category = categoryOf(need);
    if (!category || !req.limits.categories.includes(category)) continue;
    const skip = ownedConflict(req.profile.owned_products, need, category);
    if (skip) { ownedNotes.push(skip); continue; }
    slots.push({ need, category, cands: [] });
  }
  // Makeup, hair, body and nails: only when the caller listed the category and the customer picked it.
  for (const need of extraNeeds(req.limits.categories, req.profile.product_interests, { skin_type: req.profile.skin_type, sensitive: q.sensitive_skin, concerns: concerns.map((c) => c.code) })) {
    slots.push({ need, category: categoryOf(need)!, cands: [] });
  }
  if (req.limits.include_out_of_stock) for (const s of slots) s.need = { ...s.need, include_out_of_stock: true };
  const searchMs = Math.max(500, left() - 300);
  const settled = await Promise.allSettled(slots.map((s) => withTimeout(source.find(s.need, req.market), searchMs, 'Store search')));
  const opts = { avoidFragrance: m.avoidFragrance, avoidEssentialOils: m.avoidEssentialOils, requireStock: (deps.requireStock ?? true) && !req.limits.include_out_of_stock, stockMustBeKnown: req.limits.include_out_of_stock === true, allowUnknownIngredients: deps.allowUnverifiedIngredients };
  const weights: Partial<Record<ConcernCode, number>> = {};
  for (const c of concerns) weights[c.code] = { mild: 1, moderate: 2, high: 3 }[c.level];
  const productLimits: string[] = [];
  let timedOut = false;
  settled.forEach((r, i) => {
    const slot = slots[i]!;
    if (r.status === 'rejected') { diag.rejected.push(`${slot.need.item_code}: ${String(r.reason?.message ?? r.reason).slice(0, 120)}`); timedOut ||= /timed out/i.test(String(r.reason?.message)); return; }
    diag.searched += r.value.cards.length;
    r.value.rejected.forEach((x) => diag.rejected.push(`${slot.need.item_code}: ${x.reason}`.slice(0, 160)));
    const { kept, dropped } = filterCards(r.value.cards, q, req.market, deps.allowUnverifiedIngredients);
    dropped.forEach((d) => diag.rejected.push(`${slot.need.item_code}: ${d.reason}`));
    for (const c of kept) {
      const rej = contractReject(c, opts);
      if (rej) diag.rejected.push(`${slot.need.item_code}: ${rej.reason}`); else slot.cands.push(candidate(c, slot.need, q, weights));
    }
  });
  diag.kept = slots.reduce((n, s) => n + s.cands.length, 0);
  if (diag.kept === 0 && !(slots.length === 0 && ownedNotes.length > 0)) {
    deps.onDiag?.({ request_id: req.request_id, ...diag, ms: Date.now() - start, searched_needs: slots.length });
    throw new ApiError(502, 'UPSTREAM_SEARCH_FAILED', timedOut ? 'Store search timed out' : 'Store search returned no products that passed our checks');
  }
  for (const s of slots) if (s.cands.length === 0) productLimits.push(`No ${singular(s.category)} could be verified right now.`);

  const cap = m.budgetCap === null ? null : m.budgetCap / (1 + (deps.markup ?? 0.085));
  const { picks, limitations: budgetLimits } = chooseOptions(slots, cap, q);
  const conc = concerns.map((c) => c.code);
  const ai = await aiWellness;
  const groups = slots.filter((s) => picks.has(s.need.item_code)).map((s) =>
    picks.get(s.need.item_code)!.map((c, idx) => toProductOut(c, s.need, s.category, routine, q, conc, m.avoidFragrance, req.request_id, ai?.tips, idx)));
  // Trim to max_products by removing the weakest extra option from the longest group.
  while (groups.reduce((n, g) => n + g.length, 0) > req.limits.max_products) {
    const longest = groups.reduce((bi, g, i) => (g.length >= groups[bi]!.length ? i : bi), 0);
    if (groups[longest]!.length <= 1) break;
    groups[longest]!.pop();
  }
  const products: ProductOut[] = groups.flat().slice(0, req.limits.max_products);
  // Which routine step each picked product belongs to (groups are in the same order as the picked slots).
  const stepOf = new Map<string, string>();
  slots.filter((s) => picks.has(s.need.item_code)).forEach((s, i) => groups[i]!.forEach((p) => stepOf.set(p.external_id, s.need.item_code)));
  const stepOut = (steps: typeof routine.am) => steps.map((st, i) => ({
    order: i + 1, item_code: st.item_code, label: st.label, why: WHY[st.item_code] ?? '',
    product_external_ids: products.filter((p) => stepOf.get(p.external_id) === st.item_code).map((p) => p.external_id),
  })).filter((x) => x.product_external_ids.length > 0).map((x, i) => ({ ...x, order: i + 1 }));
  const routineOut = { morning: stepOut(routine.am), evening: stepOut(routine.pm) };
  if (products.some((p) => !p.in_stock)) productLimits.push('Some products are out of stock at the store right now. They are marked in_stock: false.');
  if (deps.allowUnverifiedIngredients && (m.avoidFragrance || m.avoidEssentialOils || avoidIngredients(q).size > 0) && products.some((p) => p.ingredients === null)) {
    productLimits.push('The ingredients of some products could not be read, so they were not checked against what you want to avoid. Please read the label before using them.');
  }
  if (deps.checkImage && left() > 1500) {
    const ok = await Promise.all(products.map((p) => (p.image_url ? deps.checkImage!(p.image_url).catch(() => false) : Promise.resolve(false))));
    products.forEach((p, i) => { if (p.image_url && !ok[i]) { diag.rejected.push(`${p.category}: picture link does not open, picture removed`); p.image_url = null; } });
  }

  diag.ms = Date.now() - start;
  const suggestions = buildSuggestions(
    { goal, goalConcern: (q.primary_goal_concern ? FEATURE_TO_CONCERN[q.primary_goal_concern] : undefined) ?? null, age: ageRange(req.profile.age_range), skin_type: req.profile.skin_type ?? null, season: climate.season ?? null },
    products, req.request_id, ai?.suggestions ?? []);
  const wellness = buildWellness(concerns, products, req.request_id, ai, suggestions);
  diag.wellness = !ai ? 'template' : ai.notes.size >= Math.min(1, concerns.length) && (ai.tips.size > 0 || routine.am.length + routine.pm.length === 0) ? 'model' : 'partial';
  const summary = `${analysisSummary} ${products.length} products picked for your routine.`.slice(0, 300);
  return {
    diag,
    body: {
      schema_version: SCHEMA_VERSION, request_id: req.request_id, model_version: deps.modelVersion,
      confidence, summary, limitations: [...analysisLimits, ...budgetLimits, ...productLimits, ...ownedNotes],
      analysis: { photo_issues: photoIssues, basis, ...(framesInfo ? { scan: framesInfo } : {}), ...(scanResults ? { scan_results: scanResults } : {}), skin_type: { value: skinValue, source: 'questionnaire' }, concerns, summary: analysisSummary, limitations: analysisLimits, environment: { ...climate, note: climateNote(climate) }, ...(routineOut.morning.length + routineOut.evening.length ? { routine: routineOut } : {}), ...(wellness ? { wellness } : {}) },
      products,
      safety: { refer_to_professional: refer, reason },
    },
  };
}
