// Scoring helpers for the settings sweep and the labelling page (no network, no model).
export const FEATURES = ['blemishes', 'redness', 'pigmentation', 'dark_circles', 'texture', 'oiliness', 'dryness', 'comedones', 'enlarged_pores', 'fine_lines', 'pigment_patches'] as const;
export const RANK: Record<string, number> = { none: 0, mild: 1, moderate: 2, marked: 3 };

export interface Obs { severity: string; confidence: number }
export interface Pair { truth: string; obs?: Obs }

/** Reads labels.csv made by the labelling page: file, <feature>_truth columns. Blank or "unclear" values are ignored later. */
export function parseLabels(text: string): Map<string, Record<string, string>> {
  const lines = text.trim().split(/\r?\n/);
  const head = (lines.shift() ?? '').split(',').map((h) => h.trim());
  const out = new Map<string, Record<string, string>>();
  for (const l of lines) {
    const c = l.split(',');
    const row: Record<string, string> = {};
    head.forEach((h, i) => { row[h] = (c[i] ?? '').trim(); });
    if (row.file) out.set(row.file, row);
  }
  return out;
}

export interface FeatureScore { n: number; exact: number; near: number; falseAlarm: number; negatives: number; miss: number; positives: number; unknown: number }

/** Compares the model with the labels for one feature. Only pairs whose truth is none/mild/moderate/marked count. */
export function scoreFeature(pairs: Pair[]): FeatureScore {
  const s: FeatureScore = { n: 0, exact: 0, near: 0, falseAlarm: 0, negatives: 0, miss: 0, positives: 0, unknown: 0 };
  for (const p of pairs) {
    const t = RANK[p.truth];
    if (t === undefined) continue;
    const m = p.obs ? RANK[p.obs.severity] : undefined; // "unknown" or no answer -> undefined
    s.n++;
    if (m === undefined) s.unknown++;
    if (m === t) s.exact++;
    if (m !== undefined && Math.abs(m - t) <= 1) s.near++;
    if (t === 0) { s.negatives++; if (m !== undefined && m >= 1) s.falseAlarm++; }
    else { s.positives++; if (m === undefined || m === 0) s.miss++; }
  }
  return s;
}

export interface Cutoff { cutoff: number; f1: number; tp: number; fp: number; fn: number }

/** Finds the lowest confidence cut-off that gives the best balance of found and false alarms (F1) for "flagged = mild or more". */
export function bestCutoff(pairs: Pair[], cutoffs: number[] = [0, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9]): Cutoff {
  let best: Cutoff = { cutoff: 0, f1: -1, tp: 0, fp: 0, fn: 0 };
  for (const c of cutoffs) {
    let tp = 0, fp = 0, fn = 0;
    for (const p of pairs) {
      const t = RANK[p.truth];
      if (t === undefined) continue;
      const m = p.obs ? RANK[p.obs.severity] : undefined;
      const flagged = m !== undefined && m >= 1 && (p.obs?.confidence ?? 0) >= c;
      if (flagged && t >= 1) tp++; else if (flagged) fp++; else if (t >= 1) fn++;
    }
    const f1 = 2 * tp + fp + fn === 0 ? 0 : (2 * tp) / (2 * tp + fp + fn);
    if (f1 > best.f1 + 1e-9) best = { cutoff: c, f1, tp, fp, fn };
  }
  return best;
}
