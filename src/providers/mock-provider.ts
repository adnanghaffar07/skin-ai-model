import type { AiProvider } from './ai-provider.ts';
import type { Assessment } from '../types.ts';

export const SAMPLE_ASSESSMENT: Assessment = {
  schema_version: '0.1',
  observations: [
    { feature_code: 'blemishes', severity: 'moderate', score: 55, confidence: 0.8, note: 'Several small blemishes on cheeks and chin.' },
    { feature_code: 'redness', severity: 'mild', score: 30, confidence: 0.7, note: 'Light redness around the nose.' },
    { feature_code: 'oiliness', severity: 'moderate', score: 50, confidence: 0.75, note: 'Shine across forehead and nose.' },
    { feature_code: 'pigmentation', severity: 'mild', score: 25, confidence: 0.55, note: 'A few faint marks.' },
    { feature_code: 'dark_circles', severity: 'unknown', score: null, confidence: 0.2, note: 'Lighting too uneven to judge.' },
  ],
  summary: 'Visible blemishes and some oiliness, with mild redness. These are cosmetic observations from one photo.',
  limitations: ['Single photo', 'Lighting affects colour-based signals'],
  dermatologist_note: { suggested: false, reason: 'No concerning features seen.' },
};

/** Fixed-output provider for demos and tests. Needs no network. */
export class MockProvider implements AiProvider {
  readonly name = 'mock';
  private readonly output: unknown;
  constructor(output: unknown = SAMPLE_ASSESSMENT) {
    this.output = output;
  }
  async analyze(): Promise<unknown> {
    return structuredClone(this.output);
  }
}
