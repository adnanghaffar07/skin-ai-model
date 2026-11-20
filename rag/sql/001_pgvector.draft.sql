-- DRAFT ONLY. NOT APPLIED. NOT in supabase/migrations/. Needs team-lead approval.
-- Verified against supabase/migrations/20261028190000_init_skin_ai.sql:
--   knowledge_documents(id, title, source_uri, version, locale, status, created_at)
--   knowledge_chunks(id, document_id, ordinal, content, citation_label)
-- Dimensions: 384 (bge-small-en-v1.5 and all-MiniLM-L6-v2 both output 384). Re-check if the model changes.
-- Supabase free plan has a 500 MB database limit; 10,000 chunks of 384 float4 is roughly 15 MB of vectors.

create extension if not exists vector;

alter table public.knowledge_chunks
  add column if not exists embedding vector(384),
  add column if not exists embedding_model varchar(80);

create index if not exists knowledge_chunks_embedding_hnsw
  on public.knowledge_chunks using hnsw (embedding vector_cosine_ops);

-- Only approved documents are searchable. Called from the AI worker with the service role.
create or replace function public.match_knowledge_chunks(
  query_embedding vector(384),
  match_count int default 3,
  min_score float default 0.15
)
returns table (chunk_id uuid, document_id uuid, content text, citation_label varchar, score float)
language sql stable
as $$
  select c.id, c.document_id, c.content, c.citation_label,
         1 - (c.embedding <=> query_embedding) as score
  from public.knowledge_chunks c
  join public.knowledge_documents d on d.id = c.document_id
  where d.status = 'approved'
    and c.embedding is not null
    and 1 - (c.embedding <=> query_embedding) >= min_score
  order by c.embedding <=> query_embedding
  limit match_count;
$$;

-- RLS is already enabled on these tables; do not grant this function to anon/authenticated.
revoke all on function public.match_knowledge_chunks(vector, int, float) from public, anon, authenticated;
grant execute on function public.match_knowledge_chunks(vector, int, float) to service_role;
