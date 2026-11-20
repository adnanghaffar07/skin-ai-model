import type { Chunk, KnowledgeDoc } from './types.ts';

export interface ChunkOptions { maxWords?: number; overlapWords?: number }

/** Splits a document into word-window chunks with a small overlap. Pure function. */
export function chunkDoc(doc: KnowledgeDoc, opts: ChunkOptions = {}): Chunk[] {
  const max = opts.maxWords ?? 120;
  const overlap = Math.min(opts.overlapWords ?? 20, max - 1);
  const words = doc.text.split(/\s+/).filter(Boolean);
  const chunks: Chunk[] = [];
  for (let start = 0, n = 0; start < words.length; start += max - overlap, n++) {
    const slice = words.slice(start, start + max);
    chunks.push({
      id: `${doc.id}#${n}`,
      doc_id: doc.id,
      ordinal: n,
      content: slice.join(' '),
      // varchar(160) in the database
      citation_label: `${doc.source}: ${doc.title} (v${doc.version}, part ${n + 1})`.slice(0, 160),
    });
    if (start + max >= words.length) break;
  }
  return chunks;
}

export interface IngestOptions extends ChunkOptions { allowSample?: boolean }

/** Only approved documents are indexed. Sample documents need an explicit opt-in. */
export function ingest(docs: KnowledgeDoc[], opts: IngestOptions = {}): { chunks: Chunk[]; skipped: { id: string; reason: string }[] } {
  const chunks: Chunk[] = [];
  const skipped: { id: string; reason: string }[] = [];
  for (const d of docs) {
    if (d.status !== 'approved') { skipped.push({ id: d.id, reason: `status is ${d.status}` }); continue; }
    if (d.sample && !opts.allowSample) { skipped.push({ id: d.id, reason: 'sample content' }); continue; }
    chunks.push(...chunkDoc(d, opts));
  }
  return { chunks, skipped };
}
