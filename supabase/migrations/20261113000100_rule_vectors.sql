do $$
begin
  create extension if not exists vector with schema extensions;
exception when others then
  null;
end $$;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'vector') then
    create table if not exists public.triage_rule_vectors (
      model text not null,
      rule_set text not null,
      rule_id text not null,
      kind text not null,
      embedding vector(768) not null,
      created_at timestamptz not null default now(),
      primary key (model, rule_set, rule_id, kind)
    );
    create index if not exists triage_rule_vectors_hnsw on public.triage_rule_vectors using hnsw (embedding vector_cosine_ops);
    alter table public.triage_rule_vectors enable row level security;
    revoke all on public.triage_rule_vectors from public, anon, authenticated;
  end if;
end $$;
