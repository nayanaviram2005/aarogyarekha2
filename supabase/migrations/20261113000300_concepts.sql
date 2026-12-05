do $$
begin
  if exists (select 1 from pg_extension where extname = 'vector') then
    create table if not exists public.triage_concepts (
      id text primary key,
      system text not null,
      parent text references public.triage_concepts (id) deferrable initially deferred,
      label text not null,
      synonyms text[] not null default '{}',
      text_hash text not null,
      embedding vector(768) not null
    );
    create index if not exists triage_concepts_parent_idx on public.triage_concepts (parent);
    create index if not exists triage_concepts_hnsw on public.triage_concepts using hnsw (embedding vector_cosine_ops);
    alter table public.triage_concepts enable row level security;
    revoke all on public.triage_concepts from public, anon, authenticated;
  end if;
end $$;
