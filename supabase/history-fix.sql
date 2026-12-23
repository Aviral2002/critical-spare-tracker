-- Critical Spare Tracker — History fix (run once in Supabase SQL Editor)
-- Ensures the anon key can read + insert history rows. Safe to re-run.
-- (If History was blank, a missing grant/policy here is the likely cause:
--  the app previously swallowed that error and showed an empty page.)

alter table public.movements enable row level security;

drop policy if exists "anon read movements" on public.movements;
create policy "anon read movements" on public.movements
  for select to anon using (true);

drop policy if exists "anon insert movements" on public.movements;
create policy "anon insert movements" on public.movements
  for insert to anon with check (true);

grant select, insert on public.movements to anon;
grant usage, select on sequence public.movements_id_seq to anon;

-- Sanity check: should return your history rows, newest first.
-- select created_at, item_id, item_name, old_qty, new_qty, kind, reporter, remark
-- from public.movements order by created_at desc limit 20;
