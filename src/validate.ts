import { FEATURE_CODES, SEVERITIES } from './types.ts';
import type { Assessment } from './types.ts';

export type ValidationResult =
  | { ok: true; value: Assessment }
  | { ok: false; errors: string[] };

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Hand-written validator mirroring schemas/assessment.schema.json (no dependencies). */
export function validateAssessment(input: unknown): ValidationResult {
  const errors: string[] = [];
  if (!isObj(input)) return { ok: false, errors: ['root must be an object'] };

  const allowedRoot = ['schema_version', 'observations', 'summary', 'limitations', 'dermatologist_note', 'photo_quality'];
  for (const k of Object.keys(input)) if (!allowedRoot.includes(k)) errors.push(`unexpected key: ${k}`);
  if (input.schema_version !== '0.1') errors.push('schema_version must be "0.1"');
  if (typeof input.summary !== 'string' || input.summary.length > 800) errors.push('summary must be a string (<=800 chars)');

  if (!Array.isArray(input.limitations) || !input.limitations.every((x) => typeof x === 'string')) {
    errors.push('limitations must be an array of strings');
  }

  const obs = input.observations;
  if (!Array.isArray(obs)) {
    errors.push('observations must be an array');
  } else {
    obs.forEach((o, i) => {
      const p = `observations[${i}]`;
      if (!isObj(o)) return errors.push(`${p} must be an object`);
      for (const k of Object.keys(o)) {
        if (!['feature_code', 'severity', 'score', 'confidence', 'note'].includes(k)) errors.push(`${p}: unexpected key ${k}`);
      }
      if (!(FEATURE_CODES as readonly unknown[]).includes(o.feature_code)) errors.push(`${p}.feature_code invalid`);
      if (!(SEVERITIES as readonly unknown[]).includes(o.severity)) errors.push(`${p}.severity invalid`);
      if (typeof o.confidence !== 'number' || o.confidence < 0 || o.confidence > 1) errors.push(`${p}.confidence must be 0..1`);
      if (typeof o.note !== 'string' || o.note.length > 300) errors.push(`${p}.note must be a string (<=300 chars)`);
      if (o.score !== undefined && o.score !== null &&
          (!Number.isInteger(o.score) || (o.score as number) < 0 || (o.score as number) > 100)) {
        errors.push(`${p}.score must be an integer 0..100 or null`);
      }
    });
  }

  if (input.photo_quality !== undefined) {
    const pq = input.photo_quality;
    const okIssues = isObj(pq) && Array.isArray(pq.issues) && pq.issues.every((x) => typeof x === 'string');
    if (!isObj(pq) || typeof pq.usable !== 'boolean' || !okIssues) errors.push('photo_quality must be { usable: boolean, issues: string[] }');
  }

  const d = input.dermatologist_note;
  if (!isObj(d) || typeof d.suggested !== 'boolean' || typeof d.reason !== 'string' || d.reason.length > 300) {
    errors.push('dermatologist_note must be { suggested: boolean, reason: string<=300 }');
  }

  return errors.length ? { ok: false, errors } : { ok: true, value: input as unknown as Assessment };
}
