do $$
begin
  if exists (select 1 from pg_extension where extname = 'vector') then
    create table if not exists public.triage_ai_rules (
      id uuid primary key default gen_random_uuid(),
      sign text not null unique,
      tier smallint not null check (tier between 1 and 3),
      label text not null,
      question text not null,
      status text not null default 'unreviewed' check (status in ('unreviewed', 'approved', 'rejected')),
      uses integer not null default 0,
      embedding vector(768) not null,
      created_at timestamptz not null default now(),
      last_used_at timestamptz
    );
    create index if not exists triage_ai_rules_hnsw on public.triage_ai_rules using hnsw (embedding vector_cosine_ops);
    alter table public.triage_ai_rules enable row level security;
    revoke all on public.triage_ai_rules from public, anon, authenticated;
  end if;
end $$;
