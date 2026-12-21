import { useEffect, useMemo, useState } from 'react';
import type { Item, Movement, Settings, Status } from './types';
import { buildDigest, prAgeing, reorderPoint, shortageMessage, statusOf, suggestedOrderQty, waLink, STATUS_ORDER } from './logic';
import { ADMIN_PIN, DEMO_MODE, DEPT_PIN, loadAll, receiveStock, resetDemo, saveItem, saveSettings, submitEntry } from './store';

type Tab = 'report' | 'dashboard' | 'alerts' | 'history' | 'admin';

const statusClass: Record<Status, string> = {
  OK: 'st-ok', 'ORDER NOW': 'st-order', CRITICAL: 'st-critical', STOCKOUT: 'st-stockout',
};

export default function App() {
  const [unlocked, setUnlocked] = useState(() => sessionStorage.getItem('cst-unlocked') === '1');
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [tab, setTab] = useState<Tab>('report');
  const [items, setItems] = useState<Item[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [settings, setSettings] = useState<Settings>({ lastReview: '', nextReview: '' });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!unlocked) return;
    loadAll()
      .then((d) => { setItems(d.items); setMovements(d.movements); setSettings(d.settings); })
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load'))
      .finally(() => setLoading(false));
  }, [unlocked]);

  const counts = useMemo(() => {
    const c: Record<Status, number> = { OK: 0, 'ORDER NOW': 0, CRITICAL: 0, STOCKOUT: 0 };
    items.forEach((i) => { c[statusOf(i)] += 1; });
    return c;
  }, [items]);

  if (!unlocked) {
    return (
      <div className="gate">
        <div className="gate-card">
          <div className="gate-icon">🔧</div>
          <h1>Critical Spare Tracker</h1>
          <p className="muted">ME (PED) · Department access</p>
          {DEMO_MODE && <div className="demo-badge">DEMO MODE — PIN 1234</div>}
          <input
            inputMode="numeric" type="password" placeholder="Department PIN" value={pin}
            onChange={(e) => setPin(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') tryUnlock(); }}
          />
          {pinError && <p className="err">{pinError}</p>}
          <button className="btn primary big" onClick={tryUnlock}>Open tracker</button>
        </div>
      </div>
    );
  }

  function tryUnlock() {
    if (pin === DEPT_PIN) {
      sessionStorage.setItem('cst-unlocked', '1');
      setUnlocked(true);
    } else setPinError('Wrong PIN. Ask Aviral for the department PIN.');
  }

  const reviewOverdue = settings.nextReview && new Date(settings.nextReview) < new Date(new Date().toDateString());

  return (
    <div className="app">
      <header>
        <div>
          <h1>🔧 Critical Spare Tracker</h1>
          <p className="muted small">ME (PED) · PR/PO lead time 2 months</p>
        </div>
        {DEMO_MODE && <span className="demo-badge">DEMO</span>}
      </header>

      <section className="counts">
        <div className="count st-ok"><strong>{counts.OK}</strong><span>OK</span></div>
        <div className="count st-order"><strong>{counts['ORDER NOW']}</strong><span>Order now</span></div>
        <div className="count st-critical"><strong>{counts.CRITICAL}</strong><span>Critical</span></div>
        <div className="count st-stockout"><strong>{counts.STOCKOUT}</strong><span>Stockout</span></div>
      </section>
      {reviewOverdue && (
        <p className="warn">Monthly review overdue — was due {settings.nextReview}. Update in Admin.</p>
      )}
      {error && <p className="err banner">{error}</p>}
      {loading && <p className="muted center">Loading spares…</p>}

      {!loading && tab === 'report' && (
        <ReportTab items={items} onSubmit={async (itemId, qty, reporter, remark) => {
          const r = await submitEntry(items, movements, itemId, qty, reporter, remark);
          setItems(r.items); setMovements(r.movements);
          return r.item;
        }} />
      )}
      {!loading && tab === 'dashboard' && <DashboardTab items={items} />}
      {!loading && tab === 'alerts' && <AlertsTab items={items} />}
      {!loading && tab === 'history' && <HistoryTab movements={movements} />}
      {!loading && tab === 'admin' && (
        <AdminTab
          items={items} settings={settings}
          onSaveItem={async (item) => setItems(await saveItem(items, item))}
          onReceive={async (itemId, qty) => {
            const r = await receiveStock(items, movements, itemId, qty, 'Aviral');
            setItems(r.items); setMovements(r.movements);
          }}
          onSaveSettings={async (s) => { await saveSettings(s); setSettings(s); }}
        />
      )}

      <nav className="tabbar">
        {([
          ['report', '📝 Report'], ['dashboard', '📊 Dashboard'], ['alerts', '🔔 Alerts'],
          ['history', '🕘 History'], ['admin', '⚙️ Admin'],
        ] as [Tab, string][]).map(([t, label]) => (
          <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>{label}</button>
        ))}
      </nav>
    </div>
  );
}

function ReportTab({ items, onSubmit }: {
  items: Item[];
  onSubmit: (itemId: string, qty: number, reporter: string, remark: string) => Promise<Item>;
}) {
  const lines = useMemo(() => [...new Set(items.map((i) => i.line))].sort(), [items]);
  const [search, setSearch] = useState('');
  const [line, setLine] = useState('');
  const [itemId, setItemId] = useState('');
  const [qty, setQty] = useState('');
  const [reporter, setReporter] = useState(() => localStorage.getItem('cst-reporter') ?? '');
  const [remark, setRemark] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Item | null>(null);
  const [err, setErr] = useState('');

  const visible = items.filter((i) =>
    (!line || i.line === line) &&
    (!search || `${i.description} ${i.line} ${i.station} ${i.id}`.toLowerCase().includes(search.toLowerCase())));
  const selected = items.find((i) => i.id === itemId);

  async function submit() {
    setErr('');
    const q = Number(qty);
    if (!itemId) return setErr('Select an item.');
    if (qty === '' || Number.isNaN(q) || q < 0) return setErr('Enter qty remaining (0 or more).');
    if (!reporter.trim()) return setErr('Enter your name.');
    setBusy(true);
    try {
      localStorage.setItem('cst-reporter', reporter.trim());
      const item = await onSubmit(itemId, q, reporter.trim(), remark.trim());
      setDone(item); setQty(''); setRemark('');
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Submit failed');
    } finally { setBusy(false); }
  }

  return (
    <main>
      <h2>Report shortage</h2>
      <p className="muted">Report early — PR/PO takes ~2 months. Don’t wait for zero.</p>
      <label>Search item
        <input placeholder="e.g. NG-12, socket, seal…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </label>
      <label>Line
        <select value={line} onChange={(e) => { setLine(e.target.value); setItemId(''); }}>
          <option value="">All lines</option>
          {lines.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
      </label>
      <label>Item
        <select value={itemId} onChange={(e) => setItemId(e.target.value)} size={Math.min(8, Math.max(3, visible.length))}>
          <option value="">Select item…</option>
          {visible.map((i) => (
            <option key={i.id} value={i.id}>
              {i.id} — {i.line} · {i.description} (avail {i.availQty} / min {i.minQty})
            </option>
          ))}
        </select>
      </label>
      {selected && (
        <p className="muted small">
          {selected.station && `${selected.station} · `}Current avail {selected.availQty} · min {selected.minQty} ·
          reorder at {reorderPoint(selected)} · <span className={`pill ${statusClass[statusOf(selected)]}`}>{statusOf(selected)}</span>
        </p>
      )}
      <div className="row">
        <label className="grow">Qty remaining
          <input inputMode="numeric" type="number" min="0" value={qty} onChange={(e) => setQty(e.target.value)} />
        </label>
        <label className="grow">Your name
          <input value={reporter} onChange={(e) => setReporter(e.target.value)} />
        </label>
      </div>
      <label>Remark (optional)
        <input value={remark} onChange={(e) => setRemark(e.target.value)} placeholder="e.g. last piece fitted on Line 2" />
      </label>
      {err && <p className="err">{err}</p>}
      <button className="btn primary big" disabled={busy} onClick={submit}>
        {busy ? 'Saving…' : 'Submit entry'}
      </button>
      {done && (
        <div className="card success">
          <p>✅ Recorded: <strong>{done.description}</strong> — avail now {done.availQty} / min {done.minQty} ·{' '}
            <span className={`pill ${statusClass[statusOf(done)]}`}>{statusOf(done)}</span></p>
          {statusOf(done) !== 'OK' && (
            <a className="btn whatsapp" href={waLink(shortageMessage(done, reporter))} target="_blank" rel="noreferrer">
              Notify Aviral on WhatsApp
            </a>
          )}
        </div>
      )}
    </main>
  );
}

function DashboardTab({ items }: { items: Item[] }) {
  const lines = useMemo(() => [...new Set(items.map((i) => i.line))].sort(), [items]);
  const [line, setLine] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const visible = items
    .filter((i) => (!line || i.line === line) && (!status || statusOf(i) === status) &&
      (!search || `${i.description} ${i.line} ${i.station} ${i.id}`.toLowerCase().includes(search.toLowerCase())))
    .sort((a, b) => STATUS_ORDER[statusOf(a)] - STATUS_ORDER[statusOf(b)] || a.line.localeCompare(b.line));

  return (
    <main>
      <h2>Dashboard</h2>
      <div className="row wrap">
        <input className="grow" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select value={line} onChange={(e) => setLine(e.target.value)}>
          <option value="">All lines</option>
          {lines.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">All status</option>
          {['OK', 'ORDER NOW', 'CRITICAL', 'STOCKOUT'].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>Item</th><th>Avail / Min</th><th>Reorder</th><th>Status</th><th>Order qty</th><th>Pipeline</th></tr></thead>
          <tbody>
            {visible.map((i) => (
              <tr key={i.id}>
                <td><strong>{i.description}</strong><br /><span className="muted small">{i.id} · {i.line}{i.station ? ` · ${i.station}` : ''}</span></td>
                <td>{i.availQty} / {i.minQty}</td>
                <td>{reorderPoint(i)}</td>
                <td><span className={`pill ${statusClass[statusOf(i)]}`}>{statusOf(i)}</span></td>
                <td>{suggestedOrderQty(i) || '—'}</td>
                <td className="small">
                  {i.qtyOnOrder > 0 ? `${i.qtyOnOrder} on order` : '—'}
                  {prAgeing(i) && <><br /><span className="warn-text">{prAgeing(i)}</span></>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">{visible.length} of {items.length} items</p>
    </main>
  );
}

function AlertsTab({ items }: { items: Item[] }) {
  const digest = useMemo(() => buildDigest(items), [items]);
  const [copied, setCopied] = useState(false);
  return (
    <main>
      <h2>Alerts</h2>
      <p className="muted">Clean digest for Aviral / the group — copy or send on WhatsApp.</p>
      <pre className="digest">{digest}</pre>
      <div className="row">
        <button className="btn grow" onClick={async () => {
          try { await navigator.clipboard.writeText(digest); setCopied(true); } catch { setCopied(false); }
        }}>{copied ? 'Copied ✓' : 'Copy digest'}</button>
        <a className="btn whatsapp grow center" href={waLink(digest)} target="_blank" rel="noreferrer">Send to Aviral</a>
      </div>
    </main>
  );
}

function HistoryTab({ movements }: { movements: Movement[] }) {
  return (
    <main>
      <h2>History</h2>
      {!movements.length && <p className="muted">No entries yet. Team reports will appear here.</p>}
      {movements.map((m) => (
        <div className="card" key={m.id}>
          <strong>{m.itemName}</strong> <span className="muted small">{m.itemId} · {m.line}</span>
          <p className="small">
            {m.oldQty} → {m.newQty} · {m.kind} · by {m.reporter || '—'} ·{' '}
            {new Date(m.createdAt).toLocaleString('en-IN')}
            {m.remark && <><br />{m.remark}</>}
          </p>
        </div>
      ))}
    </main>
  );
}

function AdminTab({ items, settings, onSaveItem, onReceive, onSaveSettings }: {
  items: Item[]; settings: Settings;
  onSaveItem: (item: Item) => Promise<void>;
  onReceive: (itemId: string, qty: number) => Promise<void>;
  onSaveSettings: (s: Settings) => Promise<void>;
}) {
  const [unlocked, setUnlocked] = useState(() => sessionStorage.getItem('cst-admin') === '1');
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [draft, setDraft] = useState<Item | null>(null);
  const [receiveQty, setReceiveQty] = useState('');
  const [msg, setMsg] = useState('');
  const [review, setReview] = useState(settings);

  useEffect(() => setReview(settings), [settings]);

  if (!unlocked) {
    return (
      <main>
        <h2>Admin</h2>
        <p className="muted">Master data, consumption and PR/PO pipeline — Aviral only.</p>
        {DEMO_MODE && <div className="demo-badge">DEMO MODE — admin PIN 9999</div>}
        <label>Admin PIN
          <input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} />
        </label>
        {err && <p className="err">{err}</p>}
        <button className="btn primary" onClick={() => {
          if (pin === ADMIN_PIN) { sessionStorage.setItem('cst-admin', '1'); setUnlocked(true); }
          else setErr('Wrong admin PIN.');
        }}>Unlock admin</button>
      </main>
    );
  }

  const ageing = items.filter((i) => prAgeing(i));

  function pick(id: string) {
    setSelectedId(id);
    setDraft(items.find((i) => i.id === id) ?? null);
    setMsg('');
  }

  return (
    <main>
      <h2>Admin</h2>
      {ageing.length > 0 && (
        <div className="card">
          <strong>Pipeline ageing</strong>
          {ageing.map((i) => <p className="small" key={i.id}>{i.description} ({i.line}) — <span className="warn-text">{prAgeing(i)}</span></p>)}
        </div>
      )}

      <div className="card">
        <strong>Monthly review</strong>
        <div className="row">
          <label className="grow">Last review
            <input type="date" value={review.lastReview} onChange={(e) => setReview({ ...review, lastReview: e.target.value })} />
          </label>
          <label className="grow">Next review
            <input type="date" value={review.nextReview} onChange={(e) => setReview({ ...review, nextReview: e.target.value })} />
          </label>
        </div>
        <button className="btn" onClick={async () => { await onSaveSettings(review); setMsg('Review dates saved.'); }}>Save review dates</button>
      </div>

      <label>Edit item
        <select value={selectedId} onChange={(e) => pick(e.target.value)}>
          <option value="">Select item…</option>
          {items.map((i) => <option key={i.id} value={i.id}>{i.id} — {i.line} · {i.description}</option>)}
        </select>
      </label>
      <button className="btn" onClick={() => {
        const n = items.length + 1;
        const item: Item = {
          id: `CS-${String(n).padStart(3, '0')}`, sno: '', line: '', station: '', description: '',
          type: 'Standard', minQty: 1, availQty: 0, monthlyConsumption: 1, leadMonths: 2,
          qtyOnOrder: 0, prNumber: '', prDate: '', poNumber: '', poDate: '', expectedDate: '', notes: '',
        };
        setSelectedId(''); setDraft(item);
      }}>+ Add new item</button>

      {draft && (
        <div className="card">
          <strong>{draft.id}</strong>
          <div className="grid2">
            <label>Line<input value={draft.line} onChange={(e) => setDraft({ ...draft, line: e.target.value })} /></label>
            <label>Station<input value={draft.station} onChange={(e) => setDraft({ ...draft, station: e.target.value })} /></label>
            <label>Description<input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label>
            <label>Type
              <select value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })}>
                <option>Standard</option><option>Non-Standard</option>
              </select>
            </label>
            <label>Min qty<input type="number" value={draft.minQty} onChange={(e) => setDraft({ ...draft, minQty: Number(e.target.value) })} /></label>
            <label>Avail qty<input type="number" value={draft.availQty} onChange={(e) => setDraft({ ...draft, availQty: Number(e.target.value) })} /></label>
            <label>Monthly consumption<input type="number" value={draft.monthlyConsumption} onChange={(e) => setDraft({ ...draft, monthlyConsumption: Number(e.target.value) })} /></label>
            <label>Lead (months)<input type="number" value={draft.leadMonths} onChange={(e) => setDraft({ ...draft, leadMonths: Number(e.target.value) })} /></label>
            <label>Qty on order<input type="number" value={draft.qtyOnOrder} onChange={(e) => setDraft({ ...draft, qtyOnOrder: Number(e.target.value) })} /></label>
            <label>PR number<input value={draft.prNumber} onChange={(e) => setDraft({ ...draft, prNumber: e.target.value })} /></label>
            <label>PR date<input type="date" value={draft.prDate} onChange={(e) => setDraft({ ...draft, prDate: e.target.value })} /></label>
            <label>PO number<input value={draft.poNumber} onChange={(e) => setDraft({ ...draft, poNumber: e.target.value })} /></label>
            <label>PO date<input type="date" value={draft.poDate} onChange={(e) => setDraft({ ...draft, poDate: e.target.value })} /></label>
            <label>Expected delivery<input type="date" value={draft.expectedDate} onChange={(e) => setDraft({ ...draft, expectedDate: e.target.value })} /></label>
          </div>
          <label>Notes<input value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /></label>
          <p className="muted small">Reorder point {reorderPoint(draft)} · status {statusOf(draft)} · suggested order {suggestedOrderQty(draft)}</p>
          <button className="btn primary" onClick={async () => {
            try { await onSaveItem(draft); setMsg(`${draft.id} saved.`); }
            catch (e) { setMsg(e instanceof Error ? e.message : 'Save failed'); }
          }}>Save item</button>

          <hr />
          <strong>Receive stock</strong>
          <div className="row">
            <input className="grow" type="number" min="1" placeholder="Qty received" value={receiveQty}
              onChange={(e) => setReceiveQty(e.target.value)} />
            <button className="btn" onClick={async () => {
              const q = Number(receiveQty);
              if (!q || q <= 0) return setMsg('Enter received qty.');
              await onReceive(draft.id, q);
              setDraft({ ...draft, availQty: draft.availQty + q, qtyOnOrder: Math.max(0, draft.qtyOnOrder - q) });
              setReceiveQty(''); setMsg(`Received ${q} × ${draft.description}.`);
            }}>Receive</button>
          </div>
        </div>
      )}
      {msg && <p className="muted">{msg}</p>}
      {DEMO_MODE && (
        <button className="btn danger" onClick={() => { resetDemo(); location.reload(); }}>
          Reset demo data
        </button>
      )}
    </main>
  );
}
