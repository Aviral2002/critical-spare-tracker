-- Critical Spare Tracker — new material requests
-- Run this ONCE in the Supabase SQL Editor (existing projects).
-- Fresh installs: this is also included at the end of schema.sql.

create table if not exists public.requests (
  id bigint generated always as identity primary key,
  description text not null,
  line text not null default '',
  qty_needed integer not null default 1 check (qty_needed > 0),
  monthly_consumption numeric check (monthly_consumption is null or monthly_consumption > 0),
  urgency text not null default 'Normal'
    check (urgency in ('Normal', 'Urgent', 'Line stop risk')),
  reporter text default '',
  remark text default '',
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  admin_note text default '',
  created_item_id text default '',
  created_at timestamptz not null default now()
);

alter table public.requests enable row level security;

-- Same v1 model as items: department/admin PINs gate the UI, anon key does
-- the reads/writes. Light protection, not real auth (see schema.sql notes).
drop policy if exists "anon read requests" on public.requests;
create policy "anon read requests" on public.requests
  for select to anon using (true);

drop policy if exists "anon insert requests" on public.requests;
create policy "anon insert requests" on public.requests
  for insert to anon with check (true);

drop policy if exists "anon update requests" on public.requests;
create policy "anon update requests" on public.requests
  for update to anon using (true) with check (true);

-- Table-level grants (required on newer Supabase projects; RLS above still applies).
grant select, insert, update on public.requests to anon;
grant usage, select on sequence public.requests_id_seq to anon;

-- Update6: monthly consumption on requests (existing installs).
alter table public.requests
  add column if not exists monthly_consumption numeric
  check (monthly_consumption is null or monthly_consumption > 0);
