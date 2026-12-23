-- Critical Spare Tracker — ME (PED)
-- Run this whole file once in Supabase SQL Editor, then run seed.sql.
-- Reorder logic lives in the app: reorder point = min_qty + monthly_consumption * lead_months.

create table if not exists public.items (
  id text primary key,                       -- CS-001 ...
  sno text default '',
  line text not null default '',
  station text default '',
  description text not null,
  type text not null default 'Standard',
  min_qty integer not null default 0 check (min_qty >= 0),
  avail_qty integer not null default 0 check (avail_qty >= 0),
  monthly_consumption numeric not null default 1 check (monthly_consumption >= 0),
  lead_months numeric not null default 2 check (lead_months >= 0),
  qty_on_order integer not null default 0 check (qty_on_order >= 0),
  pr_number text,
  pr_date date,
  po_number text,
  po_date date,
  expected_date date,
  notes text default '',
  updated_at timestamptz default now(),
  updated_by text default ''
);

create table if not exists public.movements (
  id bigint generated always as identity primary key,
  item_id text not null references public.items(id),
  item_name text default '',
  line text default '',
  old_qty integer not null,
  new_qty integer not null,
  reporter text default '',
  remark text default '',
  kind text not null default 'entry' check (kind in ('entry','receipt','correction')),
  created_at timestamptz not null default now()
);

create table if not exists public.settings (
  id integer primary key check (id = 1),
  last_review date,
  next_review date
);

insert into public.settings (id, last_review, next_review)
values (1, '2026-11-10', '2026-12-10')
on conflict (id) do nothing;

alter table public.items enable row level security;
alter table public.movements enable row level security;
alter table public.settings enable row level security;

-- Anyone with the app link (anon key) can read the tracker.
drop policy if exists "anon read items" on public.items;
create policy "anon read items" on public.items for select to anon using (true);

drop policy if exists "anon read movements" on public.movements;
create policy "anon read movements" on public.movements for select to anon using (true);

drop policy if exists "anon read settings" on public.settings;
create policy "anon read settings" on public.settings for select to anon using (true);

-- v1 admin: the app gates master/PR-PO edits behind an admin PIN in the UI,
-- but that PIN is client-side only, so anon write policies are required for
-- admin saves to work with the anon key. This is LIGHT protection, not real
-- auth: anyone who extracts the anon key could write directly. The shared
-- department PIN + unguessable Vercel URL keep casual access out. For real
-- security later, add Supabase Auth for the admin and restrict these
-- policies to authenticated users.
drop policy if exists "anon write items" on public.items;
create policy "anon write items" on public.items for all to anon using (true) with check (true);

drop policy if exists "anon insert movements" on public.movements;
create policy "anon insert movements" on public.movements for insert to anon with check (true);

drop policy if exists "anon write settings" on public.settings;
create policy "anon write settings" on public.settings for all to anon using (true) with check (true);

-- Atomic team entry: update stock + log movement in one transaction.
create or replace function public.submit_entry(
  p_item_id text,
  p_qty integer,
  p_reporter text,
  p_remark text default ''
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old integer;
  v_name text;
  v_line text;
begin
  if p_qty is null or p_qty < 0 then
    raise exception 'Qty remaining must be 0 or more';
  end if;

  select avail_qty, description, line into v_old, v_name, v_line
  from public.items
  where id = p_item_id
  for update;

  if not found then
    raise exception 'Item % not found', p_item_id;
  end if;

  update public.items
  set avail_qty = p_qty,
      updated_at = now(),
      updated_by = coalesce(p_reporter, '')
  where id = p_item_id;

  insert into public.movements (item_id, item_name, line, old_qty, new_qty, reporter, remark, kind)
  values (p_item_id, v_name, v_line, v_old, p_qty, coalesce(p_reporter, ''), coalesce(p_remark, ''), 'entry');
end;
$$;

grant execute on function public.submit_entry(text, integer, text, text) to anon;

-- Table-level grants (required on newer Supabase projects; RLS policies above still apply).
grant select, insert, update, delete on public.items to anon;
grant select, insert on public.movements to anon;
grant select, insert, update on public.settings to anon;
grant usage, select on all sequences in schema public to anon;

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

-- History fix (existing installs): see supabase/history-fix.sql — re-asserts
-- movements read/insert policies + grants so the History page can load.
