-- Initial schema (PLAN.md section 10.6).

create table scans (
  id text primary key,                 -- 10 character random base62
  cache_key text not null,
  input_url text not null,
  final_url text,
  status text not null check (status in ('queued', 'running', 'done', 'failed')),
  fail_reason text,
  client_ip_hash text not null,        -- salted daily hash, never the raw address
  lighthouse_runs smallint,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index scans_cache_key_finished_idx on scans (cache_key, finished_at desc);
create index scans_status_created_idx on scans (status, created_at);

create table reports (
  scan_id text primary key references scans (id) on delete cascade,
  schema_version int not null,
  sections jsonb not null,             -- validated by packages/shared before insert
  grades jsonb not null,
  ruleset_version text not null,       -- detection rules version used
  created_at timestamptz not null default now()
);

create table denylist (
  domain text primary key,
  reason text not null,
  added_at timestamptz not null default now()
);

create table optout_requests (
  id bigserial primary key,
  domain text not null,
  email text not null,
  note text,
  created_at timestamptz not null default now()
);
