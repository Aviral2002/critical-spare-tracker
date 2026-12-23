-- Critical Spare Tracker — update6: monthly consumption on new-material requests
-- Run this ONCE in the Supabase SQL Editor. Until then the app still works:
-- the value is carried in the request remark and parsed back by the app.

alter table public.requests
  add column if not exists monthly_consumption numeric
  check (monthly_consumption is null or monthly_consumption > 0);
