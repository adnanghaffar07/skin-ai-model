import type { AiProvider } from './providers/ai-provider.ts';
import type { Assessment, Questionnaire, ScanInput, ScanResult } from './types.ts';
import { validateAssessment } from './validate.ts';
import { DISCLAIMER, RULE_VERSION, buildRoutine, dermatologistNote } from './rules/rules.ts';
import { buildFindingsReport } from './findings.ts';

const FALLBACK_NOTE = {
  suggested: false,
  reason: 'We could not analyse this photo. Please retake it in even lighting, or see a dermatologist for concerns.',
};

/**
 * photo -> provider -> validate (one retry) -> rules -> routine.
 * On any failure returns a safe fallback with no recommendations.
 */
export async function runScan(provider: AiProvider, input: ScanInput, q: Questionnaire, signal?: AbortSignal): Promise<ScanResult> {
  const errors: string[] = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    if (signal?.aborted) { errors.push('cancelled'); break; } // the request gave up waiting: no second paid call
    try {
      const raw = await provider.analyze(input, signal);
      const v = validateAssessment(raw);
      if (v.ok) {
        return {
          status: 'ok',
          assessment: v.value,
          routine: buildRoutine(v.value, q),
          dermatologist_note: dermatologistNote(v.value, q),
          findings: buildFindingsReport(v.value, q, dermatologistNote(v.value, q)),
          rule_version: RULE_VERSION,
          provider: provider.name,
          disclaimer: DISCLAIMER,
          errors: [],
        };
      }
      errors.push(`attempt ${attempt}: ${v.errors.join('; ')}`);
    } catch (e) {
      errors.push(`attempt ${attempt}: ${(e as Error).message}`);
    }
  }
  return {
    status: 'fallback', assessment: null, routine: null, dermatologist_note: FALLBACK_NOTE,
    rule_version: RULE_VERSION, provider: provider.name, disclaimer: DISCLAIMER, errors,
  };
}

/** Questionnaire-only preview (no photo): routine built from self-reported answers, clearly labelled. */
export function runPreview(q: Questionnaire): ScanResult {
  const assessment: Assessment = {
    schema_version: '0.1',
    observations: [],
    summary: 'Preview based on your questionnaire answers only. No photo was analysed.',
    limitations: ['Based on self-reported answers, not a scan'],
    dermatologist_note: { suggested: false, reason: 'No photo analysed.' },
  };
  return {
    status: 'ok',
    assessment,
    routine: buildRoutine(assessment, q),
    dermatologist_note: dermatologistNote(assessment, q),
    findings: buildFindingsReport(assessment, q, dermatologistNote(assessment, q)),
    rule_version: RULE_VERSION,
    provider: 'questionnaire',
    disclaimer: DISCLAIMER,
    errors: [],
  };
}
