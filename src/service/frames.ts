// One continuous scan sends several frames (front, left, right, up, down). This combines them into ONE assessment:
// per feature the upper middle value wins (one bad frame cannot change the result), and frames that disagree lower the confidence.
import type { Assessment, FeatureCode, Observation } from '../types.ts';

const RANK: Record<string, number> = { none: 0, mild: 1, moderate: 2, marked: 3 };
const NAME = ['none', 'mild', 'moderate', 'marked'] as const;
const NO_FACE = 'no_face';
const EYES_HIDDEN = ['eyes_covered', 'face_partly_hidden'];

const issuesOf = (a: Assessment): string[] => a.photo_quality?.issues ?? [];

export function combineAssessments(list: Assessment[]): { assessment: Assessment; used: number; total: number } {
  const total = list.length;
  let kept = list.filter((a) => !issuesOf(a).includes(NO_FACE));
  if (kept.length === 0) kept = list;

  const features = new Map<FeatureCode, { votes: { rank: number; conf: number; note: string }[]; unknown?: Observation }>();
  for (const a of kept) {
    const eyesHidden = issuesOf(a).some((i) => EYES_HIDDEN.includes(i));
    for (const o of a.observations) {
      const slot = features.get(o.feature_code) ?? { votes: [] };
      features.set(o.feature_code, slot);
      if (o.severity in RANK && !(o.feature_code === 'dark_circles' && eyesHidden)) slot.votes.push({ rank: RANK[o.severity]!, conf: o.confidence, note: o.note });
      else slot.unknown ??= o;
    }
  }

  const observations: Observation[] = [];
  for (const [feature, s] of features) {
    if (s.votes.length === 0) { if (s.unknown) observations.push(s.unknown); continue; }
    const ranks = s.votes.map((v) => v.rank).sort((x, y) => x - y);
    const med = ranks[Math.floor(ranks.length / 2)]!;
    const agree = ranks.filter((r) => r === med).length / ranks.length;
    const mean = s.votes.reduce((n, v) => n + v.conf, 0) / s.votes.length;
    observations.push({
      feature_code: feature, severity: NAME[med]!, score: null,
      confidence: Math.round(Math.min(0.95, mean * (0.7 + 0.3 * agree)) * 100) / 100,
      note: s.votes.find((v) => v.rank === med)!.note,
    });
  }

  const count = new Map<string, number>();
  for (const a of kept) for (const i of new Set(issuesOf(a))) count.set(i, (count.get(i) ?? 0) + 1);
  const issues = [...count].filter(([, n]) => n * 2 >= kept.length).map(([i]) => i);

  // With 3 or more frames, one frame alone cannot raise the doctor flag (one odd angle should not decide it, as for the other features);
  // it needs 2 frames. With 1 or 2 frames any single flag counts. The rule-based flag (marked medical features) is applied again after combining.
  const flagged = kept.filter((a) => a.dermatologist_note.suggested);
  const derm = flagged.length >= (kept.length >= 3 ? 2 : 1) ? flagged[0]!.dermatologist_note : { suggested: false, reason: '' };
  return {
    used: kept.length, total,
    assessment: {
      schema_version: '0.1', observations,
      summary: total > 1 ? `Combined from ${kept.length} scan angles.` : list[0]!.summary,
      limitations: [...new Set(list.flatMap((a) => a.limitations))].slice(0, 6),
      dermatologist_note: derm,
      ...(issues.length ? { photo_quality: { usable: true, issues } } : {}),
    },
  };
}
