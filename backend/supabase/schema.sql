-- Run this in Supabase SQL Editor (Project -> SQL Editor)

-- 1. Allowlisted internal users (3 internal testers)
create table if not exists public.allowed_users (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  max_slots int not null default 3,
  created_at timestamptz not null default now()
);

-- 2. Encrypted YouTube OAuth refresh tokens per user + slot
create table if not exists public.youtube_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  slot_label text not null,
  channel_title text,
  encrypted_refresh_token text not null,
  updated_at timestamptz not null default now(),
  unique (user_id, slot_label)
);

-- 3. Non-secret stream session audit log (never stores stream keys)
create table if not exists public.stream_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  slot_label text not null,
  youtube_broadcast_id text not null,
  stream_status text not null check (stream_status in ('created', 'live', 'complete', 'error')),
  title text not null,
  resolution_cap text not null,
  created_at timestamptz not null default now(),
  ended_at timestamptz
);

alter table public.allowed_users enable row level security;
alter table public.youtube_connections enable row level security;
alter table public.stream_sessions enable row level security;

-- Users can read their own non-secret session rows
drop policy if exists "Users can view own stream sessions" on public.stream_sessions;
create policy "Users can view own stream sessions"
  on public.stream_sessions
  for select
  using (auth.uid() = user_id);

-- Backend service_role bypasses RLS for encrypted token management & audit writes
grant usage on schema public to service_role, authenticated, anon;
grant all on table public.allowed_users, public.youtube_connections, public.stream_sessions to service_role;
grant select on table public.stream_sessions to authenticated;
