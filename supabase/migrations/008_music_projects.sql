-- ============================================================================
-- Surgthflur - Music — update 008: Music Studio projects saved online
-- Run once in Supabase → SQL Editor (safe to run again).
--
-- Songs made in the Studio's Music Studio are saved here, so they open on any
-- device. The audio itself (recordings, imported beats) lives in the "media"
-- storage bucket under music/; this table keeps the project (tracks, clips,
-- effects, beat pattern, settings) plus a short history of earlier versions.
-- ============================================================================

create table if not exists public.music_projects (
  id text primary key,
  title text not null default 'Untitled song',
  data jsonb not null default '{}'::jsonb,
  audio_paths text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.music_projects drop constraint if exists music_projects_title_len;
alter table public.music_projects add constraint music_projects_title_len check (char_length(title) <= 120);
create index if not exists music_projects_updated on public.music_projects (updated_at desc);

create table if not exists public.music_project_versions (
  id bigserial primary key,
  project_id text not null references public.music_projects (id) on delete cascade,
  title text not null,
  data jsonb not null,
  saved_at timestamptz not null default now()
);
create index if not exists music_project_versions_project on public.music_project_versions (project_id, saved_at desc);

-- Only the server (with the secret key) reads or writes these tables.
alter table public.music_projects enable row level security;
alter table public.music_project_versions enable row level security;
