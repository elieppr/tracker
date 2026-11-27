-- Tracker database. Paste all of this into Supabase → SQL Editor → New query, and click Run.
-- Safe to run again: it only creates what's missing.
--
-- Every table has a user_id that defaults to whoever is signed in, and Row Level Security
-- lets each account see and change only its own rows. The anon key in js/config.js is meant
-- to be public; these rules are what keep the data private.

-- Groups of trackers, each with a color.
create table if not exists categories (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null check (length(trim(name)) > 0),
  color text not null default '#9ca3af' check (color ~ '^#[0-9a-fA-F]{6}$'),
  sample boolean not null default false,       -- added by "Add sample data"
  created_at timestamptz not null default now()
);
create unique index if not exists categories_name on categories (user_id, lower(name));

-- What you track. timing: moment (a coffee), span (sleep, with a start and end) or days
-- (a period or a cold). fields: the values it records, e.g. [{"name":"Distance","unit":"km"}];
-- for feelings check-ins each field is a feeling with "valence": "positive" or "negative".
create table if not exists trackers (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  name text not null check (length(trim(name)) > 0),
  category text not null default '',
  timing text not null default 'moment' check (timing in ('moment', 'span', 'days')),
  tally boolean not null default false,        -- adds up into a daily total (water)
  cycle boolean not null default false,        -- day tracker that repeats (a period)
  feelings boolean not null default false,     -- feelings check-in
  missing text not null default 'auto' check (missing in ('auto', 'zero', 'unknown')),
  colors text not null default 'amount' check (colors in ('amount', 'higher-better', 'lower-better')),
  fields jsonb not null default '[]',
  sample boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists trackers_name on trackers (user_id, lower(name));

-- One row per thing you logged. date is the day it counts toward (a night's sleep counts
-- toward the morning it ends). start_time and end_time are local times like 2026-11-10T07:30.
-- values: [{"field":"Distance","unit":"km","value":5}].
create table if not exists entries (
  id text primary key default gen_random_uuid()::text,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  date date not null,
  tracker text not null,
  category text not null default '',
  "values" jsonb not null default '[]',
  notes text not null default '',
  start_time text not null default '' check (start_time = '' or start_time ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$'),
  end_time text not null default '' check (end_time = '' or end_time ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$'),
  created_at timestamptz not null default now()
);
create index if not exists entries_user_date on entries (user_id, date);
create index if not exists entries_user_tracker on entries (user_id, tracker);

-- Stretches of time you mark on the timeline yourself ("Exam week"). lanes: the categories
-- it covers; empty means all of them.
create table if not exists marks (
  id text primary key default gen_random_uuid()::text,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  label text not null check (length(trim(label)) > 0),
  start_time text not null check (start_time ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$'),
  end_time text not null check (end_time ~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$'),
  color text not null default '#64748b',
  lanes jsonb not null default '[]',
  notes text not null default '',
  created_at timestamptz not null default now()
);

-- Keys for the iPhone shortcuts and widget, made in the app under Manage → Shortcuts.
-- Only a hash of each key is stored. The "quick" edge function looks keys up here.
create table if not exists quick_keys (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  key_hash text not null unique,
  label text not null default '',
  time_zone text not null default 'UTC',
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

-- Newer Supabase projects don't open new tables to signed-in users automatically. Signed-in
-- users get access here, limited to their own rows by the rules below; the edge function uses
-- the server role. Visitors who aren't signed in get nothing.
grant select, insert, update, delete on categories, trackers, entries, marks, quick_keys to authenticated, service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;

-- Only your own rows, for every table.
do $$
declare t text;
begin
  foreach t in array array['categories', 'trackers', 'entries', 'marks', 'quick_keys'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists "own rows" on %I', t);
    execute format('create policy "own rows" on %I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;

-- Live updates: log something on your phone and an open app on your Mac updates by itself.
do $$
declare t text;
begin
  foreach t in array array['categories', 'trackers', 'entries', 'marks'] loop
    begin
      execute format('alter publication supabase_realtime add table %I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;
