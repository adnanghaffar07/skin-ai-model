// Photo problems (sunglasses, mask, hair, no face, bad light). A covered area must never be read as a skin finding:
// the affected observation becomes "unknown" and the customer is told what to change before scanning again.
export const PHOTO_ISSUES = ['eyes_covered', 'face_partly_hidden', 'no_face', 'low_light', 'blurry', 'heavy_filter_or_makeup', 'face_too_far'] as const;
export type PhotoIssue = (typeof PHOTO_ISSUES)[number];

export function normalizeIssues(v: unknown): PhotoIssue[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((x): x is PhotoIssue => (PHOTO_ISSUES as readonly unknown[]).includes(x)))];
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const FINE_DETAIL = ['comedones', 'enlarged_pores', 'fine_lines'];
const NEW_FEATURES = [...FINE_DETAIL, 'pigment_patches'];
/** The new features are the hardest to judge, so they need more certainty than the first seven: unsure = "unknown", "marked" needs high confidence. */
const NEW_MIN_CONFIDENCE = 0.55;
const MARKED_MIN_CONFIDENCE = 0.7;

function stricterForNew(o: Record<string, unknown>): Record<string, unknown> {
  if (!NEW_FEATURES.includes(String(o.feature_code)) || typeof o.confidence !== 'number') return o;
  if (o.severity !== 'none' && o.severity !== 'unknown' && o.confidence < NEW_MIN_CONFIDENCE) {
    return { ...o, severity: 'unknown', score: null, note: 'Not clear enough in the photo to judge.' };
  }
  if (o.severity === 'marked' && o.confidence < MARKED_MIN_CONFIDENCE) return { ...o, severity: 'moderate' };
  return o;
}

/**
 * Photo-model output only (never the phone readings, which carry a fixed confidence): on sharp test photos the model called dark circles "mild" on about 8 of 10 faces
 * and shine on about half, always with medium confidence. A faint finding only counts when the model is clearly sure; otherwise it is "unknown" (not assessed),
 * which keeps the customer's own answers in charge and does not add products on a weak signal.
 */
const MILD_NEEDS: Record<string, number> = { dark_circles: 0.75, oiliness: 0.75 };
/**
 * True only when a pigmentation note is about freckles and nothing else: "freckles" must be named in a positive sentence part
 * ("dark spots, not freckles" is not freckles), and no other kind of mark may be named (moles, scars, breakouts, patches, irregular or distinct marks).
 */
export function isFreckleOnly(note: unknown): boolean {
  if (typeof note !== 'string') return false;
  // Drop everything after a negation up to the end of the sentence: "freckles, not dark spots" -> "freckles,"; "dark spots, not freckles" -> "dark spots,".
  const positive = note.toLowerCase().replace(/\b(no|not|without|isn't|aren't|rather than|instead of|other than|apart from|besides|aside from)\b[^.;]*/g, ' ');
  if (!/freckl/.test(positive)) return false;
  return !/\b(moles?|scars?|acne|breakouts?|pimples?|blemish\w*|patch\w*|distinct|irregular|larger|raised|crust\w*|sores?|sun ?spots?|age spots?|marks? (from|left))\b/.test(positive);
}
/** A doctor reason that is about a mole, an irregular look or a sore stays, even when freckles are also mentioned. */
const KEEP_REASON = /\b(mole|irregular|border|asymmetr\w*|bleed\w*|crust\w*|sore|chang\w*|growth|raised)\b/i;

export function calibrateModelOutput(raw: unknown): unknown {
  if (!isObj(raw) || !Array.isArray(raw.observations)) return raw;
  let changed = false;
  let freckleCapped = false;
  const observations = (raw.observations as unknown[]).map((o) => {
    if (!isObj(o)) return o;
    // Freckles are natural. A pigmentation finding whose own note is about freckles can be "mild" at most, whatever level the model gave.
    if ((o.feature_code === 'pigmentation' || o.feature_code === 'pigment_patches') && (o.severity === 'moderate' || o.severity === 'marked') && isFreckleOnly(o.note)) {
      changed = true; freckleCapped = true;
      return { ...o, severity: 'mild' };
    }
    if (o.severity !== 'mild' || typeof o.confidence !== 'number') return o;
    const need = MILD_NEEDS[String(o.feature_code)];
    if (need === undefined || o.confidence >= need) return o;
    changed = true;
    return { ...o, severity: 'unknown', score: null, note: 'Not clear enough in the photo to judge.' };
  });
  if (!changed) return raw;
  const out: Record<string, unknown> = { ...raw, observations };
  // The model asked for a doctor because of freckles: take that back, unless another medical feature is still marked or the reason is about a mole or sore.
  const dn = raw.dermatologist_note;
  const otherMarked = observations.some((o) => isObj(o) && o.severity === 'marked' && ['blemishes', 'redness', 'pigmentation', 'pigment_patches'].includes(String(o.feature_code)));
  if (freckleCapped && !otherMarked && isObj(dn) && dn.suggested === true) {
    const why = String(dn.reason ?? '');
    if (/spot|pigment|freckl|dark|patch|tone/i.test(why) && !KEEP_REASON.test(why)) out.dermatologist_note = { ...dn, suggested: false, reason: '' };
  }
  return out;
}

/** Applied to every scan result (phone readings or photo model) before it is validated. */
export function guardRaw(input: unknown): unknown {
  if (!isObj(input)) return input;
  let raw: Record<string, unknown> = input;
  if (Array.isArray(input.observations)) {
    const mapped = (input.observations as unknown[]).map((o) => (isObj(o) ? stricterForNew(o) : o));
    if (mapped.some((o, i) => o !== (input.observations as unknown[])[i])) raw = { ...input, observations: mapped };
  }
  const issues = normalizeIssues(isObj(raw.photo_quality) ? raw.photo_quality.issues : undefined);
  if (!issues.length) return raw;
  const noFace = issues.includes('no_face');
  const eyesHidden = noFace || issues.includes('eyes_covered');
  const unknown = (feature: string, why: string) => ({ feature_code: feature, severity: 'unknown', score: null, confidence: 0.1, note: why });
  // Fine details (blackheads, pores, fine lines) cannot be judged on a blurry, dark or distant photo.
  const blurry = issues.some((i) => ['blurry', 'low_light', 'face_too_far'].includes(i));
  const covered = issues.includes('heavy_filter_or_makeup');
  const list = Array.isArray(raw.observations) ? (raw.observations as Record<string, unknown>[]) : [];
  const observations = list.map((o) => {
    if (noFace) return unknown(String(o.feature_code), 'No face could be seen, so this could not be checked.');
    if (eyesHidden && o.feature_code === 'dark_circles') return unknown('dark_circles', 'The eyes were covered, so this could not be checked.');
    if (blurry && FINE_DETAIL.includes(String(o.feature_code))) return unknown(String(o.feature_code), 'The photo was too blurry, dark or far away to judge fine detail.');
    // Heavy makeup or a filter hides the skin: "none" is then not evidence that the skin is clear, so it must not be shown as "all clear". Findings the model did see are kept.
    if (covered && o.severity === 'none') return unknown(String(o.feature_code), 'Makeup or a filter covers the skin, so this could not be checked.');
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
