# Critical Spare Tracker — ME (PED)

Independent web app for the department critical-spare list. Team members open
one link (shared in the WhatsApp group), enter a department PIN, and report
qty remaining. Reorder status is planned around the **2-month PR/PO lead
time**: reorder point = min qty + monthly consumption × lead months.
Status: 🟢 OK · 🟡 ORDER NOW · 🔴 CRITICAL · ⚫ STOCKOUT.

Stack: Vite + React + TypeScript + Supabase (Postgres), hosted on Vercel.
No server to maintain. The Google Sheet version remains as fallback.

## Demo mode (no accounts needed)

```bash
npm install
npm run dev
```

Without Supabase env vars the app runs in **DEMO MODE** (badged on screen)
with all 59 items seeded into browser localStorage.
Demo department PIN: **1234** · Demo admin PIN: **9999**.
Demo data lives only in that browser; "Reset demo data" is in Admin.

## Go live — exact steps

### 1. Supabase (database, free tier)

1. Create a free account at https://supabase.com and a new project
   (any name, e.g. `critical-spare-tracker`; save the database password).
2. In the project: **SQL Editor → New query**, paste all of
   `supabase/schema.sql`, Run.
3. New query again, paste all of `supabase/seed.sql` (59 items), Run.
4. **Settings → API**: copy the **Project URL** and the **anon public** key.
   (Never share the `service_role` key; the app doesn't need it.)

### 2. Vercel (hosting, free tier)

1. Create a free account at https://vercel.com.
2. Deploy this folder: either connect a GitHub repo containing it
   (**Add New → Project → Import**), or from this folder run
   `npx vercel --prod` and follow the prompts. Framework preset: **Vite**
   (build `npm run build`, output `dist`).
3. **Project → Settings → Environment Variables**, add:
   - `VITE_SUPABASE_URL` = Project URL from Supabase
   - `VITE_SUPABASE_ANON_KEY` = anon public key
   - `VITE_DEPT_PIN` = PIN you share with the department
   - `VITE_ADMIN_PIN` = different PIN, only for you
4. Redeploy after setting env vars. You get a public
   `https://<project>.vercel.app` link — drop it in the WhatsApp group
   with the department PIN. Team can "Add to Home Screen" (PWA manifest
   included) so it feels like an app.

### 3. Verify

Open the link on a phone, enter the department PIN, submit a dummy entry,
confirm stock updates and the movement appears in History, then correct the
qty back from Admin (admin PIN). Check Alerts digest + "Notify Aviral"
WhatsApp button (opens wa.me/919044782623 with the alert pre-filled).

## How it works

- **Report**: search or Line → Item, qty remaining, name, remark. In live
  mode this calls the `submit_entry` Postgres function (security definer),
  which updates stock and logs the movement atomically. If the item becomes
  ORDER NOW/CRITICAL/STOCKOUT, a one-tap WhatsApp notify button appears.
- **Dashboard**: RAG counts, filter by line/status, search, suggested order
  qty = target − avail − on order.
- **Alerts**: calm grouped-by-line digest, copy or WhatsApp send.
- **Admin** (admin PIN): item master, monthly consumption, lead months,
  PR/PO pipeline with ageing flags (PR pending > 7 days, PO overdue),
  receive stock, monthly review dates with overdue flag.
- **History**: every entry/receipt with who and when.

## Limitations — read this

- **PINs are light protection, not real authentication.** They are checked
  in the browser, and the Supabase anon key ships in the page (that's normal
  for Supabase). Row Level Security allows anon reads and, in v1, anon
  writes so admin saves work without a login system. Someone technical with
  the link could write to the database directly. The department PIN +
  unshared URL keep casual access out, which is proportionate for a spare
  list — but don't put anything sensitive in here.
  Upgrade path when wanted: Supabase Auth for the admin, restrict write
  policies to authenticated users, keep `submit_entry` for the team.
- **Notifications** are one-tap WhatsApp (pre-filled message), not automatic
  push — automatic WhatsApp to a personal number needs Meta's paid Business
  API. Muse's 2-hourly Google Sheet monitoring keeps running in parallel
  until you retire the sheet.
- Monthly consumption values are estimates seeded from the sheet; set real
  ones in Admin per item and reorder points become trustworthy.
- Verify flags carried from the sheet: RG-2 Socket 10mm values, the
  truncated "SBA &" line name, duplicate M22 SEAL rows.

## Local development

```bash
cp .env.example .env   # fill in Supabase + PINs, or leave blank for demo
npm install
npm run dev            # http://localhost:5173
npm run build          # production build into dist/
```
