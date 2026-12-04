-- ============================================================================
-- Surgthflur - Music — update 009: private "listen" links with timed comments
-- Run once in Supabase → SQL Editor (safe to run again). Needs update 008.
--
-- From the Music Studio the artist can share a work-in-progress mix with a
-- private link (/listen/<token>). Whoever has the link can listen and leave
-- comments at a moment in the song ("1:23 — the beat is too loud").
-- ============================================================================

create table if not exists public.music_shares (
  token text primary key,
  project_id text references public.music_projects (id) on delete cascade,
  title text not null,
  audio_path text not null,
  comments_open boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists music_shares_project on public.music_shares (project_id, created_at desc);

create table if not exists public.music_comments (
  id bigserial primary key,
  token text not null references public.music_shares (token) on delete cascade,
  name text not null,
  at_seconds real not null default 0,
  body text not null,
  created_at timestamptz not null default now()
);
alter table public.music_comments drop constraint if exists music_comments_sizes;
alter table public.music_comments add constraint music_comments_sizes check (char_length(name) <= 40 and char_length(body) <= 500);
create index if not exists music_comments_token on public.music_comments (token, at_seconds);

-- Only the server (with the secret key) reads or writes these tables.
alter table public.music_shares enable row level security;
alter table public.music_comments enable row level security;
