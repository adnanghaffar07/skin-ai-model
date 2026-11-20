export type KnowledgeStatus = 'draft' | 'approved' | 'retired';

/** Mirrors public.knowledge_documents (plus text and a sample flag). */
export interface KnowledgeDoc {
  id: string;
  title: string;
  source: string;
  source_uri: string | null;
  version: string;
  locale: string;
  status: KnowledgeStatus;
  /** Placeholder content for demos/tests. Never indexed unless allowSample is set. */
  sample?: boolean;
  text: string;
}

/** Mirrors public.knowledge_chunks. */
export interface Chunk {
  id: string;
  doc_id: string;
  ordinal: number;
  content: string;
  citation_label: string;
  embedding?: number[];
}

export interface Hit { chunk: Chunk; score: number }
