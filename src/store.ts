import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Item, MaterialRequest, Movement, NewMaterialRequest, Settings } from './types';
import { SEED_ITEMS } from './seed';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const DEMO_MODE = !url || !anon;
export const DEPT_PIN = (import.meta.env.VITE_DEPT_PIN as string) || '1234';
export const ADMIN_PIN = (import.meta.env.VITE_ADMIN_PIN as string) || '9999';

const supabase: SupabaseClient | null = DEMO_MODE ? null : createClient(url!, anon!);

const LS_ITEMS = 'cst-items-v1';
const LS_MOVES = 'cst-movements-v1';
const LS_SETTINGS = 'cst-settings-v1';
const LS_REQUESTS = 'cst-requests-v1';

export const DEFAULT_SETTINGS: Settings = { lastReview: '2026-11-10', nextReview: '2026-12-10' };

function lsGet<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}
function lsSet(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const num = (v: any, fallback = 0) => {
  const n = Number(v ?? fallback);
  return Number.isFinite(n) ? n : fallback;
};
const nonNeg = (v: any, fallback = 0) => Math.max(0, num(v, fallback));
const fromRow = (r: any): Item => ({
  id: r.id, sno: r.sno ?? '', line: r.line ?? '', station: r.station ?? '',
  description: r.description ?? '', type: r.type ?? 'Standard',
  minQty: nonNeg(r.min_qty), availQty: num(r.avail_qty),
  monthlyConsumption: nonNeg(r.monthly_consumption), leadMonths: nonNeg(r.lead_months),
  qtyOnOrder: nonNeg(r.qty_on_order), prNumber: r.pr_number ?? '', prDate: r.pr_date ?? '',
  poNumber: r.po_number ?? '', poDate: r.po_date ?? '', expectedDate: r.expected_date ?? '',
  estPrice: nonNeg(r.est_price),
  piecesPerSet: Math.max(1, Math.round(num(r.pieces_per_set, 1)) || 1),
  notes: r.notes ?? '', updatedAt: r.updated_at ?? '', updatedBy: r.updated_by ?? '',
});
/** Normalise an item before saving so DB/demo never hold negative or
 *  fractional-set values, whichever form produced it. */
const sanitizeItem = (i: Item): Item => ({
  ...i,
  minQty: Math.max(0, num(i.minQty)), availQty: num(i.availQty),
  monthlyConsumption: Math.max(0, num(i.monthlyConsumption)),
  leadMonths: Math.max(0, num(i.leadMonths)), qtyOnOrder: Math.max(0, num(i.qtyOnOrder)),
  estPrice: Math.max(0, num(i.estPrice)),
  piecesPerSet: Math.max(1, Math.round(num(i.piecesPerSet, 1)) || 1),
});
const toRow = (i: Item) => ({
  id: i.id, sno: i.sno, line: i.line, station: i.station, description: i.description,
  type: i.type, min_qty: i.minQty, avail_qty: i.availQty,
  monthly_consumption: i.monthlyConsumption, lead_months: i.leadMonths,
  qty_on_order: i.qtyOnOrder, pr_number: i.prNumber || null, pr_date: i.prDate || null,
  po_number: i.poNumber || null, po_date: i.poDate || null,
  expected_date: i.expectedDate || null, est_price: Math.max(0, num(i.estPrice)),
  pieces_per_set: Math.max(1, Math.round(num(i.piecesPerSet, 1)) || 1), notes: i.notes,
  updated_at: new Date().toISOString(), updated_by: i.updatedBy ?? '',
});
// Update6 fallback: until the monthly_consumption column is added in Supabase
// (supabase/requests-monthly-consumption.sql), the value rides in the remark
// as a trailing tag and is parsed back out here, so nothing is lost.
const CONSUMPTION_TAG = /\s*\[Monthly consumption: ([0-9]*\.?[0-9]+)\/month\]\s*$/;
const requestFromRow = (r: any): MaterialRequest => {
  const rawRemark: string = r.remark ?? '';
  const tag = rawRemark.match(CONSUMPTION_TAG);
  const column = r.monthly_consumption == null ? null : Number(r.monthly_consumption);
  return {
    id: String(r.id), description: r.description ?? '', line: r.line ?? '',
    qtyNeeded: r.qty_needed ?? 1,
    monthlyConsumption: column ?? (tag ? Number(tag[1]) : null),
    urgency: r.urgency ?? 'Normal',
    reporter: r.reporter ?? '', remark: rawRemark.replace(CONSUMPTION_TAG, ''),
    status: r.status ?? 'pending',
    adminNote: r.admin_note ?? '', createdItemId: r.created_item_id ?? '',
    createdAt: r.created_at,
  };
};
const moveFromRow = (r: any): Movement => ({
  id: String(r.id), itemId: r.item_id, itemName: r.item_name ?? '', line: r.line ?? '',
  oldQty: r.old_qty, newQty: r.new_qty, reporter: r.reporter ?? '',
  remark: r.remark ?? '', kind: r.kind ?? 'entry', createdAt: r.created_at,
});

export async function loadMovements(): Promise<{ movements: Movement[]; movementsError: string }> {
  if (DEMO_MODE) return { movements: lsGet<Movement[]>(LS_MOVES, []), movementsError: '' };
  const { data, error } = await supabase!.from('movements')
    .select('*').order('created_at', { ascending: false }).limit(200);
  if (error) {
    // Do NOT swallow this: a missing grant/policy on movements used to show
    // as a silently empty History page.
    return {
      movements: [],
      movementsError: `History could not load (${error.message}). Run supabase/history-fix.sql once in the Supabase SQL Editor, then tap Refresh.`,
    };
  }
  return { movements: (data ?? []).map(moveFromRow), movementsError: '' };
}

async function insertMovement(m: Omit<Movement, 'id' | 'createdAt'>): Promise<Movement> {
  const { data, error } = await supabase!.from('movements').insert({
    item_id: m.itemId, item_name: m.itemName, line: m.line,
    old_qty: m.oldQty, new_qty: m.newQty, reporter: m.reporter,
    remark: m.remark, kind: m.kind,
  }).select('*').single();
  if (error || !data) {
    throw new Error(
      `Saved, but history entry failed (${error?.message ?? 'no row returned'}). ` +
      'Run supabase/history-fix.sql once in the Supabase SQL Editor.');
  }
  return moveFromRow(data);
}

export async function loadAll(): Promise<{
  items: Item[]; movements: Movement[]; movementsError: string; settings: Settings;
  requests: MaterialRequest[]; requestsError: string;
}> {
  if (DEMO_MODE) {
    return {
      items: lsGet<Item[]>(LS_ITEMS, SEED_ITEMS).map(sanitizeItem),
      movements: lsGet<Movement[]>(LS_MOVES, []),
      movementsError: '',
      settings: lsGet<Settings>(LS_SETTINGS, DEFAULT_SETTINGS),
      requests: lsGet<MaterialRequest[]>(LS_REQUESTS, []),
      requestsError: '',
    };
  }
  const [itemsRes, moves, settingsRes, requestsRes] = await Promise.all([
    supabase!.from('items').select('*').order('id'),
    loadMovements(),
    supabase!.from('settings').select('*').eq('id', 1).maybeSingle(),
    supabase!.from('requests').select('*').order('created_at', { ascending: false }).limit(200),
  ]);
  if (itemsRes.error) throw new Error(itemsRes.error.message);
  return {
    items: (itemsRes.data ?? []).map(fromRow),
    movements: moves.movements,
    movementsError: moves.movementsError,
    settings: settingsRes.data
      ? { lastReview: settingsRes.data.last_review ?? '', nextReview: settingsRes.data.next_review ?? '' }
      : DEFAULT_SETTINGS,
    // If the requests migration has not been run yet, keep the tracker usable
    // and surface a clear setup message instead of failing the whole load.
    requests: requestsRes.error ? [] : (requestsRes.data ?? []).map(requestFromRow),
    requestsError: requestsRes.error
      ? 'New-material requests are not set up in Supabase yet — run supabase/requests.sql once in the SQL Editor.'
      : '',
  };
}

export async function createRequest(
  requests: MaterialRequest[], input: NewMaterialRequest,
): Promise<{ requests: MaterialRequest[]; request: MaterialRequest }> {
  if (DEMO_MODE) {
    const request: MaterialRequest = {
      ...input, id: crypto.randomUUID(), status: 'pending',
      adminNote: '', createdItemId: '', createdAt: new Date().toISOString(),
    };
    const next = [request, ...requests];
    lsSet(LS_REQUESTS, next);
    return { requests: next, request };
  }
  const base = {
    description: input.description, line: input.line, qty_needed: input.qtyNeeded,
    urgency: input.urgency, reporter: input.reporter, remark: input.remark,
  };
  let { data, error } = await supabase!.from('requests')
    .insert({ ...base, monthly_consumption: input.monthlyConsumption })
    .select('*').single();
  if (error && /monthly_consumption|schema cache|column/i.test(error.message)) {
    // Column not added yet: keep the request working by tagging the remark;
    // requestFromRow parses it back. Run supabase/requests-monthly-consumption.sql
    // once to store it properly.
    const tagged = `${input.remark ? input.remark + ' ' : ''}[Monthly consumption: ${input.monthlyConsumption}/month]`;
    ({ data, error } = await supabase!.from('requests')
      .insert({ ...base, remark: tagged }).select('*').single());
  }
  if (error || !data) {
    throw new Error(error && /requests|schema cache|does not exist/i.test(error.message)
      ? 'Requests table not found: run supabase/requests.sql once in the SQL Editor, then try again.'
      : error?.message ?? 'Request failed');
  }
  const request = { ...requestFromRow(data), monthlyConsumption: input.monthlyConsumption };
  return { requests: [request, ...requests], request };
}

async function updateRequestRow(request: MaterialRequest): Promise<void> {
  if (DEMO_MODE) return;
  const { error } = await supabase!.from('requests').update({
    status: request.status, admin_note: request.adminNote || null,
    created_item_id: request.createdItemId || null,
  }).eq('id', Number(request.id));
  if (error) throw new Error(error.message);
}

export function nextItemId(items: Item[]): string {
  const max = items.reduce((m, i) => {
    const n = Number(i.id.replace(/^CS-/, ''));
    return Number.isFinite(n) ? Math.max(m, n) : m;
  }, 0);
  return `CS-${String(max + 1).padStart(3, '0')}`;
}

export async function approveRequest(
  items: Item[], requests: MaterialRequest[], request: MaterialRequest,
  defaults: { minQty: number; availQty: number; monthlyConsumption: number },
  movements: Movement[] = [],
): Promise<{ items: Item[]; requests: MaterialRequest[]; item: Item; movements: Movement[] }> {
  const item: Item = {
    id: nextItemId(items), sno: '', line: request.line, station: '',
    description: request.description, type: 'Standard',
    minQty: defaults.minQty, availQty: defaults.availQty,
    monthlyConsumption: defaults.monthlyConsumption, leadMonths: 2,
    qtyOnOrder: 0, prNumber: '', prDate: '', poNumber: '', poDate: '',
    expectedDate: '', estPrice: 0, piecesPerSet: 1,
    notes: `Added from new-material request by ${request.reporter || 'team'}${request.remark ? ` — ${request.remark}` : ''}`,
    updatedAt: new Date().toISOString(), updatedBy: 'Aviral',
  };
  const saved = await saveItem(items, item, movements, {
    reporter: 'Aviral',
    remark: `Approved new-material request by ${request.reporter || 'team'} (needed ${request.qtyNeeded}, consumption ${defaults.monthlyConsumption}/month)`,
  });
  const nextItems = saved.items;
  const approved: MaterialRequest = { ...request, status: 'approved', createdItemId: item.id };
  await updateRequestRow(approved);
  const nextRequests = requests.map((r) => (r.id === request.id ? approved : r));
  if (DEMO_MODE) lsSet(LS_REQUESTS, nextRequests);
  return { items: nextItems, requests: nextRequests, item, movements: saved.movements };
}

export async function rejectRequest(
  requests: MaterialRequest[], request: MaterialRequest, note: string,
): Promise<MaterialRequest[]> {
  const rejected: MaterialRequest = { ...request, status: 'rejected', adminNote: note.trim() };
  await updateRequestRow(rejected);
  const next = requests.map((r) => (r.id === request.id ? rejected : r));
  if (DEMO_MODE) lsSet(LS_REQUESTS, next);
  return next;
}

export async function submitEntry(
  items: Item[], movements: Movement[], itemId: string, qty: number, reporter: string, remark: string,
): Promise<{ items: Item[]; movements: Movement[]; item: Item }> {
  const item = items.find((i) => i.id === itemId);
  if (!item) throw new Error('Item not found');
  if (DEMO_MODE) {
    const move: Movement = {
      id: crypto.randomUUID(), itemId, itemName: item.description, line: item.line,
      oldQty: item.availQty, newQty: qty, reporter, remark, kind: 'entry',
      createdAt: new Date().toISOString(),
    };
    const nextItems = items.map((i) =>
      i.id === itemId ? { ...i, availQty: qty, updatedAt: move.createdAt, updatedBy: reporter } : i);
    const nextMoves = [move, ...movements];
    lsSet(LS_ITEMS, nextItems); lsSet(LS_MOVES, nextMoves);
    return { items: nextItems, movements: nextMoves, item: nextItems.find((i) => i.id === itemId)! };
  }
  const { error } = await supabase!.rpc('submit_entry', {
    p_item_id: itemId, p_qty: qty, p_reporter: reporter, p_remark: remark,
  });
  if (error) throw new Error(error.message);
  const fresh = await loadAll();
  return { items: fresh.items, movements: fresh.movements, item: fresh.items.find((i) => i.id === itemId)! };
}

const DIFF_FIELDS: [keyof Item, string][] = [
  ['description', 'name'], ['line', 'line'], ['station', 'station'], ['type', 'type'],
  ['availQty', 'avail'], ['minQty', 'min'], ['monthlyConsumption', 'consumption/month'],
  ['leadMonths', 'lead months'], ['qtyOnOrder', 'qty on order'],
  ['prNumber', 'PR'], ['prDate', 'PR date'], ['poNumber', 'PO'], ['poDate', 'PO date'],
  ['expectedDate', 'expected delivery'], ['estPrice', 'est. price/set ₹'],
  ['piecesPerSet', 'pieces/set'], ['notes', 'notes'],
];

export async function saveItem(
  items: Item[], item: Item, movements: Movement[] = [],
  opts: { reporter?: string; remark?: string } = {},
): Promise<{ items: Item[]; movements: Movement[] }> {
  const reporter = opts.reporter ?? 'Aviral';
  item = { ...sanitizeItem(item), updatedAt: new Date().toISOString(), updatedBy: reporter };
  const prev = items.find((i) => i.id === item.id);
  const next = prev ? items.map((i) => (i.id === item.id ? item : i)) : [...items, item];
  // Build a human-readable change summary so admin edits, PR/PO updates and
  // approvals all show up in History (previously saveItem logged nothing).
  let remark = opts.remark ?? '';
  if (!remark) {
    if (!prev) remark = `Item added (avail ${item.availQty}, min ${item.minQty}, consumption ${item.monthlyConsumption}/month)`;
    else {
      const changes = DIFF_FIELDS
        .filter(([k]) => String(prev[k] ?? '') !== String(item[k] ?? ''))
        .map(([k, label]) => `${label}: ${prev[k] || '—'} → ${item[k] || '—'}`);
      remark = changes.length ? `Admin edit — ${changes.join('; ')}` : '';
    }
  }
  if (!remark) { // nothing actually changed: save silently, no history noise
    if (DEMO_MODE) { lsSet(LS_ITEMS, next); return { items: next, movements }; }
    const { error } = await supabase!.from('items').upsert(toRow(item));
    if (error) throw new Error(error.message);
    return { items: next, movements };
  }
  const moveDraft: Omit<Movement, 'id' | 'createdAt'> = {
    itemId: item.id, itemName: item.description, line: item.line,
    oldQty: prev?.availQty ?? 0, newQty: item.availQty,
    reporter, remark, kind: 'correction',
  };
  if (DEMO_MODE) {
    const move: Movement = { ...moveDraft, id: crypto.randomUUID(), createdAt: new Date().toISOString() };
    const nextMoves = [move, ...movements];
    lsSet(LS_ITEMS, next); lsSet(LS_MOVES, nextMoves);
    return { items: next, movements: nextMoves };
  }
  const { error } = await supabase!.from('items').upsert(toRow(item));
  if (error) throw new Error(error.message);
  const move = await insertMovement(moveDraft); // throws with SQL hint if history insert fails
  return { items: next, movements: [move, ...movements] };
}

/** Save several items in one go (bulk price entry), threading state so
 *  local items/movements stay consistent; each item still logs to History. */
export async function saveItemsBulk(
  items: Item[], updated: Item[], movements: Movement[] = [],
): Promise<{ items: Item[]; movements: Movement[] }> {
  let curItems = items;
  let curMoves = movements;
  try {
    for (const item of updated) {
      const r = await saveItem(curItems, item, curMoves);
      curItems = r.items;
      curMoves = r.movements;
    }
  } catch (e) {
    // Earlier rows already saved: hand partial state back so the caller can
    // sync local state instead of re-saving (and re-logging) them on retry.
    if (e instanceof Error) {
      (e as Error & { partial?: { items: Item[]; movements: Movement[] } }).partial =
        { items: curItems, movements: curMoves };
    }
    throw e;
  }
  return { items: curItems, movements: curMoves };
}

export async function receiveStock(
  items: Item[], movements: Movement[], itemId: string, qty: number, reporter: string,
): Promise<{ items: Item[]; movements: Movement[] }> {
  const item = items.find((i) => i.id === itemId);
  if (!item) throw new Error('Item not found');
  const updated: Item = {
    ...item,
    availQty: item.availQty + qty,
    qtyOnOrder: Math.max(0, item.qtyOnOrder - qty),
    updatedAt: new Date().toISOString(), updatedBy: reporter,
  };
  const move: Movement = {
    id: crypto.randomUUID(), itemId, itemName: item.description, line: item.line,
    oldQty: item.availQty, newQty: updated.availQty, reporter,
    remark: `Received ${qty}`, kind: 'receipt', createdAt: updated.updatedAt!,
  };
  const nextItems = items.map((i) => (i.id === itemId ? updated : i));
  const nextMoves = [move, ...movements];
  if (DEMO_MODE) { lsSet(LS_ITEMS, nextItems); lsSet(LS_MOVES, nextMoves); }
  else {
    const { error } = await supabase!.from('items').upsert(toRow(updated));
    if (error) throw new Error(error.message);
    const saved = await insertMovement({
      itemId, itemName: item.description, line: item.line,
      oldQty: item.availQty, newQty: updated.availQty, reporter,
      remark: move.remark, kind: 'receipt',
    });
    return { items: nextItems, movements: [saved, ...movements] };
  }
  return { items: nextItems, movements: nextMoves };
}

export async function saveSettings(settings: Settings): Promise<void> {
  if (DEMO_MODE) { lsSet(LS_SETTINGS, settings); return; }
  const { error } = await supabase!.from('settings').upsert({
    id: 1, last_review: settings.lastReview || null, next_review: settings.nextReview || null,
  });
  if (error) throw new Error(error.message);
}

export function resetDemo() {
  try {
    localStorage.removeItem(LS_ITEMS);
    localStorage.removeItem(LS_MOVES);
    localStorage.removeItem(LS_SETTINGS);
    localStorage.removeItem(LS_REQUESTS);
  } catch { /* ignore */ }
}
