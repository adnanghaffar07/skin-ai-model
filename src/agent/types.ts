import type { FindingsReport } from '../findings.ts';
import type { AiProvider } from '../providers/ai-provider.ts';
import type { MemoryStore } from '../rag/store.ts';
import type { Market, ProductCard, ProductNeed, ProductSource } from '../products/types.ts';
import type { Questionnaire, RoutineStep, ScanInput } from '../types.ts';
import type { TextGenerator } from './generators.ts';

export interface AgentInput {
  questionnaire: Questionnaire;
  /** Notes from the questionnaire mapper (conservative assumptions). */
  mapper_notes?: string[];
  market: Market;
  scan?: ScanInput;
  /** Informed consent for photo processing. A photo without consent is ignored. */
  scan_consent?: boolean;
}

export interface AgentDeps {
  provider: AiProvider;
  /** Approved-content search. Without it, explanations carry no citations. */
  knowledge?: MemoryStore;
  /** Real products from brand pages / catalog. Without it, no product cards. */
  productSource?: ProductSource;
  /** Optional wording model. Output is verified and falls back to a template. */
  generate?: TextGenerator;
  now?: () => Date;
}

export interface SourceRef { n: number; label: string }
export interface AgentStep extends RoutineStep { sources: SourceRef[] }

export interface AgentOutput {
  schema_version: '0.1';
  mode: 'scan' | 'preview';
  status: 'ok' | 'degraded';
  market: Market;
  generated_at: string;
  rule_version: string;
  scan_provider: string | null;
  findings: FindingsReport;
  routine: { am: AgentStep[]; pm: AgentStep[]; excluded: { item_code: string; reason: string }[] };
  products: { need: ProductNeed; cards: ProductCard[] }[];
  explanation: { text: string; written_by: 'template' | 'model'; sources: SourceRef[] };
  dermatologist_note: { suggested: boolean; reason: string };
  disclaimer: string;
  /** Internal. Strip before sending to the mobile client. */
  diagnostics: { notes: string[]; errors: string[]; rejected: { need_code: string; url: string; reason: string }[] };
}
