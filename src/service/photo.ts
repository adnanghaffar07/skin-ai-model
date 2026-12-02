// Photo problems (sunglasses, mask, hair, no face, bad light). A covered area must never be read as a skin finding:
// the affected observation becomes "unknown" and the customer is told what to change before scanning again.
export const PHOTO_ISSUES = ['eyes_covered', 'face_partly_hidden', 'no_face', 'low_light', 'blurry', 'heavy_filter_or_makeup', 'face_too_far'] as const;
export type PhotoIssue = (typeof PHOTO_ISSUES)[number];

export function normalizeIssues(v: unknown): PhotoIssue[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x): x is PhotoIssue => (PHOTO_ISSUES as readonly unknown[]).includes(x)))];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Applied to every scan result (phone readings or photo model) before it is validated. */
export function guardRaw(raw: unknown): unknown {
  if (!isObj(raw)) return raw;
  const issues = normalizeIssues(isObj(raw.photo_quality) ? raw.photo_quality.issues : undefined);
  if (!issues.length) return raw;
  const noFace = issues.includes('no_face');
  const eyesHidden = noFace || issues.includes('eyes_covered');
  const unknown = (feature: string, why: string) => ({ feature_code: feature, severity: 'unknown', score: null, confidence: 0.1, note: why });
  const list = Array.isArray(raw.observations) ? (raw.observations as Record<string, unknown>[]) : [];
  const observations = list.map((o) => {
    if (noFace) return unknown(String(o.feature_code), 'No face could be seen, so this could not be checked.');
    if (eyesHidden && o.feature_code === 'dark_circles') return unknown('dark_circles', 'The eyes were covered, so this could not be checked.');
    return o;
  });
  if (eyesHidden && !observations.some((o) => o.feature_code === 'dark_circles')) observations.push(unknown('dark_circles', 'The eyes were covered, so this could not be checked.'));
  return { ...raw, observations, photo_quality: { usable: !noFace, issues } };
}

/** Plain sentences for the customer, one per kind of problem. */
export function photoMessages(issues: PhotoIssue[]): string[] {
  const out: string[] = [];
  if (issues.includes('eyes_covered')) out.push('Your eyes were covered (for example by sunglasses), so dark circles could not be checked. Please take them off and scan again in even light.');
  if (issues.includes('face_partly_hidden')) out.push('Part of your face was hidden (for example by hair, a mask or a hand), so some features could not be checked. Please uncover your face and scan again.');
  if (issues.includes('no_face')) out.push('We could not see a face clearly in the photo. Please face the camera and scan again.');
  if (issues.some((i) => ['low_light', 'blurry', 'face_too_far'].includes(i))) out.push('The photo was dark, blurry or too far away, so results may be less accurate. Please scan again in even light, close to the camera.');
  if (issues.includes('heavy_filter_or_makeup')) out.push('A filter or heavy makeup can hide skin features. Please remove it for a more accurate scan.');
  return out;
}
