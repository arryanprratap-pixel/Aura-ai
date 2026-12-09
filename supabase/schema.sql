-- GameForge AI Supabase PostgreSQL Schema
create table if not exists public.projects (
  id text primary key,
  owner_id text not null,
  title text not null,
  dimension text not null check (dimension in ('3d', '2d')),
  payload jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_projects_owner_updated on public.projects (owner_id, updated_at desc);

alter table public.projects enable row level security;

create policy "Owners can manage their own projects"
  on public.projects
  for all
  using (auth.uid()::text = owner_id)
  with check (auth.uid()::text = owner_id);
