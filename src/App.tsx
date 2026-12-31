import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Item, MaterialRequest, Movement, NewMaterialRequest, RequestUrgency, Settings, Status } from './types';
import { buildDigest, buildManagerBudgetDigest, budgetSummary, coverDays, fmtQty, fmtRupees, orderQtyLabel, orderValue, piecesPerSetOf, prAgeing, reorderPoint, requestMessage, shortageMessage, statusOf, suggestedOrderQty, suggestedOrderSets, waLink, waShareLink, STATUS_ORDER } from './logic';
import {
  initialLang, LANG_STORAGE_KEY, localizeError, makeT, movementKindLabel,
  requestStatusLabel, statusLabel, urgencyLabel, type Lang, type TFunction,
} from './i18n';
import { ADMIN_PIN, DEMO_MODE, DEPT_PIN, approveRequest, createRequest, loadAll, loadMovements, nextItemId, receiveStock, rejectRequest, resetDemo, saveItem, saveItemsBulk, saveSettings, submitEntry } from './store';

type Tab = 'report' | 'dashboard' | 'alerts' | 'history' | 'admin';

const statusClass: Record<Status, string> = {
  OK: 'st-ok', 'ORDER NOW': 'st-order', CRITICAL: 'st-critical', STOCKOUT: 'st-stockout',
};

interface LangCtxValue { lang: Lang; setLang: (l: Lang) => void; t: TFunction }
const LangContext = createContext<LangCtxValue>({
  lang: 'en', setLang: () => undefined, t: makeT('en'),
});
const useLang = () => useContext(LangContext);

function LanguageToggle() {
  const { lang, setLang } = useLang();
  return (
    <div className="lang-toggle" role="group" aria-label="Language / भाषा">
      <button type="button" className={lang === 'en' ? 'active' : ''}
        aria-pressed={lang === 'en'} onClick={() => setLang('en')}>EN</button>
      <button type="button" className={lang === 'hi' ? 'active' : ''}
        aria-pressed={lang === 'hi'} onClick={() => setLang('hi')}>हिं</button>
    </div>
  );
}

function StatusPill({ status }: { status: Status }) {
  const { lang } = useLang();
  return <span className={`pill ${statusClass[status]}`}>{statusLabel(lang, status)}</span>;
}

type Unit = 'pieces' | 'sets';

/** Segmented Pieces/Sets toggle for set-ordered items. */
function UnitToggle({ unit, onChange }: { unit: Unit; onChange: (u: Unit) => void }) {
  const { t } = useLang();
  return (
    <div className="unit-toggle" role="group" aria-label={`${t('pieces')} / ${t('sets')}`}>
      {(['pieces', 'sets'] as Unit[]).map((u) => (
        <button key={u} type="button" className={unit === u ? 'active' : ''}
          aria-pressed={unit === u} onClick={() => onChange(u)}>
          {t(u)}
        </button>
      ))}
    </div>
  );
}

/** Monthly consumption (decimal ok) + 'once every N months' helper. */
function ConsumptionFields({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  const { t } = useLang();
  const [months, setMonths] = useState('');
  return (
    <>
      <label>{t('monthlyConsumption')}<NumInput value={value} onChange={onChange} /></label>
      <label>{t('onceEveryMonths')}
        <NumTextInput value={months} placeholder="3" onChange={(v) => {
          setMonths(v);
          const m = Number(v);
          if (m > 0) onChange(Math.round((1 / m) * 100) / 100);
        }} />
      </label>
    </>
  );
}


/** Strip leading zeros ("010" -> "10") while allowing an empty field. */
function normalizeNumeric(raw: string): string | null {
  if (!/^-?\d*\.?\d*$/.test(raw)) return null;
  return raw.replace(/^(-?)0+(?=\d)/, '$1');
}

/**
 * Numeric input that can actually be cleared: empty-string state while
 * editing, select-all on focus, leading zeros stripped, numeric keyboard.
 * (Plain <input type="number" value={0}> traps users into typing "010".)
 */
function NumInput({ value, onChange, className, placeholder }: {
  value: number;
  onChange: (n: number) => void;
  className?: string;
  placeholder?: string;
}) {
  const [text, setText] = useState(String(value));
  const lastEmitted = useRef(value);
  useEffect(() => {
    if (value !== lastEmitted.current) {
      lastEmitted.current = value;
      setText(String(value));
    }
  }, [value]);
  return (
    <input
      className={className} placeholder={placeholder}
      type="text" inputMode="decimal" pattern="[0-9]*" autoComplete="off"
      value={text}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const next = normalizeNumeric(e.target.value);
        if (next === null) return;
        setText(next);
        const n = next === '' || next === '-' || next === '.' ? 0 : Number(next);
        if (Number.isFinite(n)) { lastEmitted.current = n; onChange(n); }
      }}
      onBlur={() => setText(String(value))}
    />
  );
}

/** Same treatment for fields whose state is already a string (qty entry). */
function NumTextInput({ value, onChange, className, placeholder }: {
  value: string;
  onChange: (v: string) => void;
  className?: string;
  placeholder?: string;
}) {
  return (
    <input
      className={className} placeholder={placeholder}
      type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off"
      value={value}
      onFocus={(e) => e.target.select()}
      onChange={(e) => {
        const next = normalizeNumeric(e.target.value);
        if (next !== null) onChange(next);
      }}
    />
  );
}

function fmtDate(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso + 'T00:00:00');
  return Number.isNaN(d.getTime()) ? iso
    : d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** PR / PO / qty on order / expected delivery — visible to everyone. */
function PipelineLine({ item, showEmpty = false }: { item: Item; showEmpty?: boolean }) {
  const { lang, t } = useLang();
  const parts: string[] = [];
  if (item.prNumber) parts.push(t('pipelinePr', { value: item.prNumber }));
  if (item.poNumber) parts.push(t('pipelinePo', { value: item.poNumber }));
  if (item.qtyOnOrder > 0) parts.push(t('onOrder', { qty: piecesPerSetOf(item) > 1 ? `${item.qtyOnOrder} ${t('pieces')}` : item.qtyOnOrder }));
  if (item.expectedDate) parts.push(t('expectedOn', { date: fmtDate(item.expectedDate) }));
  const ageing = prAgeing(item, lang);
  if (!parts.length && !ageing) return showEmpty ? <span className="muted">{t('noPipeline')}</span> : <>—</>;
  return (
    <>
      {parts.join(' · ')}
      {ageing && <><br /><span className="warn-text">{ageing}</span></>}
    </>
  );
}

/**
 * Primary: share to the department WhatsApp group (chat picker, no API).
 * Secondary: DM Aviral directly.
 */
function NotifyButtons({ text }: { text: string }) {
  const { t } = useLang();
  async function shareToGroup() {
    // Native share sheet where available (lets them pick WhatsApp + group);
    // otherwise wa.me with no recipient opens WhatsApp's own chat picker.
    if (navigator.share) {
      try { await navigator.share({ text }); return; }
      catch { /* user cancelled or share failed — fall through to wa.me */ }
    }
    window.open(waShareLink(text), '_blank', 'noreferrer');
  }
  return (
    <div className="notify-actions">
      <button type="button" className="btn whatsapp" onClick={shareToGroup}>
        {t('shareToGroup')}
      </button>
      <a className="btn" href={waLink(text)} target="_blank" rel="noreferrer">
        {t('notifyWhatsApp')}
      </a>
    </div>
  );
}

function matchesSearch(i: Item, search: string): boolean {
  return !search
    || `${i.description} ${i.line} ${i.station} ${i.id}`.toLowerCase().includes(search.toLowerCase());
}

// Shared tappable suggestion list (Report search, duplicate guard, Admin picker).
function ItemSuggestionList({ items, onPick, emptyText }: {
  items: Item[];
  onPick: (item: Item) => void;
  emptyText?: string;
}) {
  const { t } = useLang();
  return (
    <div className="suggestions">
      {items.length === 0 && emptyText && <p className="suggestions-empty">{emptyText}</p>}
      {items.map((i) => (
        <button key={i.id} type="button" className="suggestion" onClick={() => onPick(i)}>
          <span className="suggestion-main">
            <strong>{i.description}</strong>
            <span className="muted small">
              {i.id} · {i.line}{i.station ? ` · ${i.station}` : ''} · {t('availMin', { avail: i.availQty, min: i.minQty })}
            </span>
          </span>
          <StatusPill status={statusOf(i)} />
        </button>
      ))}
    </div>
  );
}

export default function App() {
  const [lang, setLangState] = useState<Lang>(initialLang);
  const setLang = (l: Lang) => {
    setLangState(l);
    try { localStorage.setItem(LANG_STORAGE_KEY, l); } catch { /* ignore */ }
    document.documentElement.lang = l === 'hi' ? 'hi' : 'en';
  };
  const t = useMemo(() => makeT(lang), [lang]);
  return (
    <LangContext.Provider value={{ lang, setLang, t }}>
      <AppInner />
    </LangContext.Provider>
  );
}

function AppInner() {
  const { lang, t } = useLang();
  const [unlocked, setUnlocked] = useState(() => sessionStorage.getItem('cst-unlocked') === '1');
  const [pin, setPin] = useState('');
  const [pinError, setPinError] = useState('');
  const [tab, setTab] = useState<Tab>('report');
  const [items, setItems] = useState<Item[]>([]);
  const [movements, setMovements] = useState<Movement[]>([]);
  const [movementsError, setMovementsError] = useState('');
  const [settings, setSettings] = useState<Settings>({ lastReview: '', nextReview: '' });
  const [requests, setRequests] = useState<MaterialRequest[]>([]);
  const [requestsError, setRequestsError] = useState('');
  const [adminUnlocked, setAdminUnlocked] = useState(() => sessionStorage.getItem('cst-admin') === '1');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!unlocked) return;
    loadAll()
      .then((d) => { setItems(d.items); setMovements(d.movements); setMovementsError(d.movementsError); setSettings(d.settings); setRequests(d.requests); setRequestsError(d.requestsError); })
      .catch((e) => setError(e instanceof Error ? localizeError(lang, e.message) : t('failedToLoad')))
      .finally(() => setLoading(false));
  }, [unlocked]);

  const refreshHistory = async () => {
    const r = await loadMovements();
    setMovements(r.movements); setMovementsError(r.movementsError);
  };
  useEffect(() => {
    if (unlocked && tab === 'history') { void refreshHistory(); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [unlocked, tab]);

  if (!unlocked) {
    return (
      <div className="gate">
        <div className="gate-card">
          <div className="gate-toggle"><LanguageToggle /></div>
          <div className="gate-icon">🔧</div>
          <h1>{t('appTitle')}</h1>
          <p className="muted">{t('deptAccess')}</p>
          {DEMO_MODE && <div className="demo-badge">{t('demoPin')}</div>}
          <input
            inputMode="numeric" type="password" placeholder={t('deptPinPlaceholder')} value={pin}
            onChange={(e) => setPin(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') tryUnlock(); }}
          />
          {pinError && <p className="err">{pinError}</p>}
          <button className="btn primary big" onClick={tryUnlock}>{t('openTracker')}</button>
        </div>
      </div>
    );
  }

  function tryUnlock() {
    if (pin === DEPT_PIN) {
      sessionStorage.setItem('cst-unlocked', '1');
      setUnlocked(true);
    } else setPinError(t('wrongPin'));
  }

  const pendingRequests = requests.filter((r) => r.status === 'pending').length;
  const reviewOverdue = settings.nextReview && new Date(settings.nextReview) < new Date(new Date().toDateString());

  return (
    <div className="app">
      <header>
        <div>
          <h1>🔧 {t('appTitle')}</h1>
          <p className="muted small">{t('leadTime')}</p>
        </div>
        <span className="row">
          {adminUnlocked && pendingRequests > 0 && (
            <button type="button" className="request-badge" onClick={() => setTab('admin')}>
              {t('newRequestsBadge', { count: pendingRequests, s: pendingRequests === 1 ? '' : 's' })}
            </button>
          )}
          {DEMO_MODE && <span className="demo-badge">{t('demo')}</span>}
          <LanguageToggle />
        </span>
      </header>

      {reviewOverdue && (
        <p className="warn">{t('reviewOverdue', { date: settings.nextReview })}</p>
      )}
      {error && <p className="err banner">{error}</p>}
      {loading && <p className="muted center">{t('loading')}</p>}

      {!loading && tab === 'report' && (
        <ReportTab
          items={items}
          onSubmit={async (itemId, qty, reporter, remark) => {
            const r = await submitEntry(items, movements, itemId, qty, reporter, remark);
            setItems(r.items); setMovements(r.movements);
            return r.item;
          }}
          onRequest={async (input) => {
            const r = await createRequest(requests, input);
            setRequests(r.requests); setRequestsError('');
            return r.request;
          }}
        />
      )}
      {!loading && tab === 'dashboard' && (
        <DashboardTab
          items={items} adminUnlocked={adminUnlocked}
          onSaveItem={async (item) => { const r = await saveItem(items, item, movements); setItems(r.items); setMovements(r.movements); setMovementsError(''); }}
          onReceive={async (itemId, qty) => {
            const r = await receiveStock(items, movements, itemId, qty, 'Aviral');
            setItems(r.items); setMovements(r.movements);
          }}
        />
      )}
      {!loading && tab === 'alerts' && <AlertsTab items={items} />}
      {!loading && tab === 'history' && <HistoryTab movements={movements} error={movementsError} onRefresh={refreshHistory} />}
      {!loading && tab === 'admin' && (
        <AdminTab
          items={items} settings={settings} requests={requests} requestsError={requestsError}
          adminUnlocked={adminUnlocked} onAdminUnlock={() => setAdminUnlocked(true)}
          onApproveRequest={async (request, defaults) => {
            const r = await approveRequest(items, requests, request, defaults, movements);
            setItems(r.items); setRequests(r.requests); setMovements(r.movements); setMovementsError('');
            return r.item;
          }}
          onRejectRequest={async (request, note) => setRequests(await rejectRequest(requests, request, note))}
          onSaveItem={async (item) => { const r = await saveItem(items, item, movements); setItems(r.items); setMovements(r.movements); setMovementsError(''); }}
          onSaveItems={async (updated) => {
            try {
              const r = await saveItemsBulk(items, updated, movements);
              setItems(r.items); setMovements(r.movements); setMovementsError('');
            } catch (e) {
              const partial = (e as { partial?: { items: Item[]; movements: Movement[] } }).partial;
              if (partial) { setItems(partial.items); setMovements(partial.movements); }
              throw e;
            }
          }}
          onReceive={async (itemId, qty) => {
            const r = await receiveStock(items, movements, itemId, qty, 'Aviral');
            setItems(r.items); setMovements(r.movements);
          }}
          onSaveSettings={async (s) => { await saveSettings(s); setSettings(s); }}
        />
      )}

      <nav className="tabbar">
        {([
          ['report', t('tabReport')], ['dashboard', t('tabDashboard')], ['alerts', t('tabAlerts')],
          ['history', t('tabHistory')], ['admin', t('tabAdmin')],
        ] as [Tab, string][]).map(([t, label]) => (
          <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
            {label}{t === 'admin' && adminUnlocked && pendingRequests > 0 ? ` (${pendingRequests})` : ''}
          </button>
        ))}
      </nav>
    </div>
  );
}

function ReportTab({ items, onSubmit, onRequest }: {
  items: Item[];
  onSubmit: (itemId: string, qty: number, reporter: string, remark: string) => Promise<Item>;
  onRequest: (input: NewMaterialRequest) => Promise<MaterialRequest>;
}) {
  const { lang, t } = useLang();
  const lines = useMemo(() => [...new Set(items.map((i) => i.line).filter(Boolean))].sort(), [items]);
  const [search, setSearch] = useState('');
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [line, setLine] = useState('');
  const [itemId, setItemId] = useState('');
  const [qty, setQty] = useState('');
  const [unit, setUnit] = useState<Unit>('pieces');
  const [reporter, setReporter] = useState(() => localStorage.getItem('cst-reporter') ?? '');
  const [remark, setRemark] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<Item | null>(null);
  const [err, setErr] = useState('');

  const [requestOpen, setRequestOpen] = useState(false);
  const [reqDescription, setReqDescription] = useState('');
  const [reqLine, setReqLine] = useState('');
  const [reqLineOther, setReqLineOther] = useState('');
  const [reqQty, setReqQty] = useState('');
  const [reqConsumption, setReqConsumption] = useState('');
  const [reqUrgency, setReqUrgency] = useState<RequestUrgency>('Normal');
  const [reqRemark, setReqRemark] = useState('');
  const [reqBusy, setReqBusy] = useState(false);
  const [reqDone, setReqDone] = useState<MaterialRequest | null>(null);
  const [reqErr, setReqErr] = useState('');

  const visible = items.filter((i) => (!line || i.line === line) && matchesSearch(i, search));
  const selected = items.find((i) => i.id === itemId);
  const showSuggestions = suggestionsOpen && search.trim().length > 0 && !requestOpen;
  const suggestions = visible.slice(0, 8);

  // Duplicate guard: while describing a "new" material, surface close matches
  // from the existing list so a variant that already exists is not re-added.
  const similar = useMemo(() => {
    const tokens = reqDescription.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3);
    if (!tokens.length) return [];
    return items
      .map((i) => {
        const hay = `${i.description} ${i.line} ${i.station}`.toLowerCase();
        return { item: i, score: tokens.filter((t) => hay.includes(t)).length };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.item.description.localeCompare(b.item.description))
      .slice(0, 5)
      .map((x) => x.item);
  }, [items, reqDescription]);

  async function submit() {
    setErr('');
    const rawQ = Number(qty);
    const q = selected && unit === 'sets' && (selected.piecesPerSet || 1) > 1
      ? rawQ * selected.piecesPerSet : rawQ;
    if (!itemId) return setErr(t('errSelectItem'));
    if (qty === '' || Number.isNaN(rawQ) || rawQ < 0 || !Number.isInteger(rawQ)) return setErr(t('errQtyRemaining'));
    if (!reporter.trim()) return setErr(t('errName'));
    setBusy(true);
    try {
      localStorage.setItem('cst-reporter', reporter.trim());
      const item = await onSubmit(itemId, q, reporter.trim(), remark.trim());
      setDone(item); setQty(''); setRemark('');
    } catch (e) {
      setErr(e instanceof Error ? localizeError(lang, e.message) : t('submitFailed'));
    } finally { setBusy(false); }
  }

  function openRequest() {
    setReqErr(''); setReqDone(null);
    if (search.trim()) setReqDescription(search.trim());
    if (line) setReqLine(line);
    setSuggestionsOpen(false);
    setRequestOpen(true);
  }

  function pickExisting(i: Item) {
    setItemId(i.id); setLine(i.line); setSearch(i.description); setUnit('pieces'); setQty('');
    setSuggestionsOpen(false); setRequestOpen(false); setReqDone(null);
  }

  async function submitRequest() {
    setReqErr('');
    const q = Number(reqQty);
    const finalLine = reqLine === '__other' ? reqLineOther.trim() : reqLine;
    if (!reqDescription.trim()) return setReqErr(t('errMaterialDesc'));
    if (!finalLine) return setReqErr(t('errLine'));
    if (reqQty === '' || Number.isNaN(q) || q <= 0 || !Number.isInteger(q)) {
      return setReqErr(t('errQtyNeeded'));
    }
    const consumption = Number(reqConsumption);
    if (reqConsumption === '' || Number.isNaN(consumption) || consumption <= 0) {
      return setReqErr(t('errMonthlyConsumption'));
    }
    if (!reporter.trim()) return setReqErr(t('errName'));
    setReqBusy(true);
    try {
      localStorage.setItem('cst-reporter', reporter.trim());
      const request = await onRequest({
        description: reqDescription.trim(), line: finalLine, qtyNeeded: q,
        monthlyConsumption: consumption,
        urgency: reqUrgency, reporter: reporter.trim(), remark: reqRemark.trim(),
      });
      setReqDone(request);
    } catch (e) {
      setReqErr(e instanceof Error ? localizeError(lang, e.message) : t('requestFailed'));
    } finally { setReqBusy(false); }
  }

  return (
    <main>
      <h2>{t('reportTitle')}</h2>
      <p className="muted">{t('reportEarly')}</p>
      <label>{t('searchItem')}
        <input
          placeholder={t('searchPlaceholder')} value={search}
          autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
          onChange={(e) => { setSearch(e.target.value); setSuggestionsOpen(true); setItemId(''); }}
        />
      </label>
      {showSuggestions && (
        <ItemSuggestionList
          items={suggestions} onPick={pickExisting}
          emptyText={t('noMatch', { search: search.trim() })}
        />
      )}
      <label>{t('line')}
        <select value={line} onChange={(e) => { setLine(e.target.value); setItemId(''); setUnit('pieces'); setQty(''); setDone(null); }}>
          <option value="">{t('allLines')}</option>
          {lines.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
      </label>
      {!showSuggestions && !requestOpen && (
        <label>{t('item')}
          <select value={itemId} onChange={(e) => { setItemId(e.target.value); setUnit('pieces'); setQty(''); setDone(null); }} size={Math.min(8, Math.max(3, visible.length))}>
            <option value="">{t('selectItem')}</option>
            {visible.map((i) => (
              <option key={i.id} value={i.id}>
                {i.id} — {i.line} · {i.description} {t('availMinParen', { avail: i.availQty, min: i.minQty })}
              </option>
            ))}
          </select>
        </label>
      )}
      {selected && !requestOpen && (
        <p className="muted small">
          {selected.station && `${selected.station} · `}{t('currentAvail', { avail: selected.availQty, min: selected.minQty, reorder: fmtQty(reorderPoint(selected)) })}{' '}
          <StatusPill status={statusOf(selected)} />
        </p>
      )}

      {!requestOpen && (
        <button type="button" className="btn request-open" onClick={openRequest}>
          {t('requestOpenBtn')}
        </button>
      )}

      {requestOpen && (
        <section className="card request-card">
          <h3>{t('requestTitle')}</h3>
          <p className="muted small">{t('requestIntro')}</p>
          <label>{t('materialDesc')}
            <input
              placeholder={t('materialPlaceholder')} value={reqDescription}
              autoComplete="off" autoCorrect="off" spellCheck={false}
              onChange={(e) => setReqDescription(e.target.value)}
            />
          </label>
          {similar.length > 0 && !reqDone && (
            <div className="similar">
              <p className="small"><strong>{t('didYouMean')}</strong>{' '}
                <span className="muted">{t('didYouMeanHint')}</span></p>
              <ItemSuggestionList items={similar} onPick={pickExisting} />
            </div>
          )}
          <label>{t('lineReq')}
            <select value={reqLine} onChange={(e) => setReqLine(e.target.value)}>
              <option value="">{t('selectLine')}</option>
              {lines.map((l) => <option key={l} value={l}>{l}</option>)}
              <option value="__other">{t('otherLine')}</option>
            </select>
          </label>
          {reqLine === '__other' && (
            <label>{t('lineName')}
              <input value={reqLineOther} onChange={(e) => setReqLineOther(e.target.value)}
                placeholder={t('lineNamePlaceholder')} />
            </label>
          )}
          <div className="row">
            <label className="grow">{t('qtyNeeded')}
              <NumTextInput value={reqQty} onChange={setReqQty} />
            </label>
            <label className="grow">{t('urgency')}
              <select value={reqUrgency} onChange={(e) => setReqUrgency(e.target.value as RequestUrgency)}>
                {(['Normal', 'Urgent', 'Line stop risk'] as RequestUrgency[]).map((u) => (
                  <option key={u} value={u}>{urgencyLabel(lang, u)}</option>
                ))}
              </select>
            </label>
          </div>
          <label>{t('reqMonthlyConsumption')}
            <NumTextInput value={reqConsumption} onChange={setReqConsumption} />
            <span className="muted small">{t('reqMonthlyConsumptionHint')}</span>
          </label>
          <label>{t('yourNameReq')}
            <input value={reporter} onChange={(e) => setReporter(e.target.value)} />
          </label>
          <label>{t('remarkOptional')}
            <input value={reqRemark} onChange={(e) => setReqRemark(e.target.value)}
              placeholder={t('reqRemarkPlaceholder')} />
          </label>
          {reqErr && <p className="err">{reqErr}</p>}
          {!reqDone && (
            <div className="row">
              <button type="button" className="btn" onClick={() => setRequestOpen(false)}>{t('back')}</button>
              <button type="button" className="btn primary grow" disabled={reqBusy} onClick={submitRequest}>
                {reqBusy ? t('sending') : t('sendRequest')}
              </button>
            </div>
          )}
          {reqDone && (
            <div className="card success">
              <p>{t('requestSent')} <strong>{reqDone.description}</strong> ({reqDone.line}) —{' '}
                {t('requestSentDetail', { qty: reqDone.qtyNeeded, consumption: reqDone.monthlyConsumption ?? '—', urgency: urgencyLabel(lang, reqDone.urgency) })}</p>
              <NotifyButtons text={requestMessage(reqDone, lang)} />
              <div>
                <button type="button" className="btn" onClick={() => {
                  setRequestOpen(false); setReqDone(null);
                  setReqDescription(''); setReqQty(''); setReqConsumption(''); setReqRemark(''); setReqUrgency('Normal');
                }}>{t('done')}</button>
              </div>
            </div>
          )}
        </section>
      )}

      {!requestOpen && (
        <>
          {selected && (selected.piecesPerSet || 1) > 1 && (
            <div className="row unit-row">
              <UnitToggle unit={unit} onChange={setUnit} />
              <span className="muted small">{selected.estPrice > 0 ? t('setInfo', { pcs: selected.piecesPerSet, price: fmtRupees(selected.estPrice) }) : t('setInfoNoPrice', { pcs: selected.piecesPerSet })}</span>
            </div>
          )}
          <div className="row">
            <label className="grow">{unit === 'sets' && selected && (selected.piecesPerSet || 1) > 1 ? t('qtyInSets') : t('qtyRemaining')}
              <NumTextInput value={qty} onChange={setQty} />
              {unit === 'sets' && selected && qty !== '' && !Number.isNaN(Number(qty)) && (
                <span className="muted small">{t('setsHint', { pcs: Number(qty) * selected.piecesPerSet })}</span>
              )}
            </label>
            <label className="grow">{t('yourName')}
              <input value={reporter} onChange={(e) => setReporter(e.target.value)} />
            </label>
          </div>
          <label>{t('remarkOptional')}
            <input value={remark} onChange={(e) => setRemark(e.target.value)} placeholder={t('remarkPlaceholder')} />
          </label>
          {err && <p className="err">{err}</p>}
          <button className="btn primary big" disabled={busy} onClick={submit}>
            {busy ? t('saving') : t('submitEntry')}
          </button>
          {done && (
            <div className="card success">
              <p>{t('recorded')} <strong>{done.description}</strong> — {t('availNow', { avail: done.availQty, min: done.minQty })}{' '}
                <StatusPill status={statusOf(done)} /></p>
              {statusOf(done) !== 'OK' && (
                <NotifyButtons text={shortageMessage(done, reporter, lang)} />
              )}
            </div>
          )}
        </>
      )}
    </main>
  );
}

function DashboardTab({ items, adminUnlocked, onSaveItem, onReceive }: {
  items: Item[];
  adminUnlocked: boolean;
  onSaveItem: (item: Item) => Promise<void>;
  onReceive: (itemId: string, qty: number) => Promise<void>;
}) {
  const { lang, t } = useLang();
  const lines = useMemo(() => [...new Set(items.map((i) => i.line).filter(Boolean))].sort(), [items]);
  const [line, setLine] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const visible = items
    .filter((i) => (!line || i.line === line) && (!status || statusOf(i) === status) &&
      (!search || `${i.description} ${i.line} ${i.station} ${i.id}`.toLowerCase().includes(search.toLowerCase())))
    .sort((a, b) => STATUS_ORDER[statusOf(a)] - STATUS_ORDER[statusOf(b)] || a.line.localeCompare(b.line));
  const selected = items.find((i) => i.id === selectedId) ?? null;
  const listRef = useRef<HTMLDivElement>(null);
  const [showBudget, setShowBudget] = useState(false);
  const [showLines, setShowLines] = useState(false);
  const [unit, setUnit] = useState<Unit>('pieces');
  const counts = useMemo(() => {
    const c: Record<Status, number> = { OK: 0, 'ORDER NOW': 0, CRITICAL: 0, STOCKOUT: 0 };
    items.forEach((i) => { c[statusOf(i)] += 1; });
    return c;
  }, [items]);
  const budget = useMemo(() => budgetSummary(items), [items]);
  const needsDecision = useMemo(
    () => items.filter((i) => prAgeing(i, lang))
      .sort((a, b) => STATUS_ORDER[statusOf(a)] - STATUS_ORDER[statusOf(b)]),
    [items, lang],
  );
  const lineHealth = useMemo(() => lines.map((l) => {
    const list = items.filter((i) => i.line === l);
    const c: Record<Status, number> = { OK: 0, 'ORDER NOW': 0, CRITICAL: 0, STOCKOUT: 0 };
    list.forEach((i) => { c[statusOf(i)] += 1; });
    return { line: l, total: list.length, counts: c };
  }), [items, lines]);

  return (
    <main>
      <h2>{t('dashboardTitle')}</h2>
      <p className="muted small">{adminUnlocked ? t('tapItemAdmin') : t('tapItemDetails')}</p>
      <section className="counts health-strip">
        {(['STOCKOUT', 'CRITICAL', 'ORDER NOW', 'OK'] as Status[]).map((st) => (
          <button key={st} type="button"
            className={`count ${statusClass[st]}${status === st ? ' selected' : ''}`}
            aria-pressed={status === st}
            onClick={() => { setStatus(status === st ? '' : st); requestAnimationFrame(() => listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })); }}>
            <strong>{counts[st]}</strong><span>{statusLabel(lang, st)}</span>
          </button>
        ))}
      </section>
      <section className="card budget-card">
        <button type="button" className="budget-head section-toggle" aria-expanded={showBudget}
          onClick={() => setShowBudget(!showBudget)}>
          <span>{t('budgetTitle')} {showBudget ? '▾' : '▸'}</span>
          <strong>{fmtRupees(budget.totalOrderValue)}</strong>
        </button>
        {showBudget && (<>
        <div className="budget-rows">
          <div><span>{t('budgetUrgent')}</span><strong>{fmtRupees(budget.urgentValue)}</strong></div>
          <div><span>{t('budgetOrderNow')}</span><strong>{fmtRupees(budget.orderNowValue)}</strong></div>
          <div><span>{t('budgetPipeline')}</span><strong>{fmtRupees(budget.pipelineTotal)}</strong></div>
        </div>
        {budget.byLine.length > 0 && (
          <p className="muted small budget-byline">
            {t('budgetByLine')}: {budget.byLine.map(([l, v]) => `${l} ${fmtRupees(v)}`).join(' · ')}
          </p>
        )}
        {budget.missingPriceCount > 0 && (
          <p className="warn-text small">{t('priceNotSet', { count: budget.missingPriceCount })}</p>
        )}
        </>)}
      </section>
      {needsDecision.length > 0 && (
        <section className="card decision-card">
          <h3>{t('needsDecision')} ({needsDecision.length})</h3>
          {needsDecision.map((i) => (
            <button key={i.id} type="button" className="decision-row" onClick={() => setSelectedId(i.id)}>
              <span className="grow"><strong>{i.description}</strong>
                <span className="muted small"> · {i.line}</span></span>
              <span className="warn-text small">{prAgeing(i, lang)}</span>
            </button>
          ))}
        </section>
      )}
      <section className="card line-health">
        <button type="button" className="section-toggle" aria-expanded={showLines}
          onClick={() => setShowLines(!showLines)}>
          <h3>{t('lineHealth')} {showLines ? '▾' : '▸'}</h3>
        </button>
        {showLines && (<>
        {lineHealth.map(({ line: l, total, counts: c }) => (
          <div key={l} className="line-health-row">
            <span className="line-health-name">{l}</span>
            <div className="line-bar" role="img"
              aria-label={`${l}: ${c.STOCKOUT} stockout, ${c.CRITICAL} critical, ${c['ORDER NOW']} order now, ${c.OK} OK`}>
              {(['STOCKOUT', 'CRITICAL', 'ORDER NOW', 'OK'] as Status[]).map((st) => c[st] > 0 && (
                <span key={st} className={`line-seg ${statusClass[st]}`}
                  style={{ width: `${(c[st] / Math.max(1, total)) * 100}%` }} />
              ))}
            </div>
            <span className="muted small line-health-counts">
              {c.STOCKOUT + c.CRITICAL > 0 && `${c.STOCKOUT + c.CRITICAL} 🔴 `}
              {c['ORDER NOW'] > 0 && `${c['ORDER NOW']} 🟡 `}
              {c.OK} 🟢
            </span>
          </div>
        ))}
        </>)}
      </section>
      <div className="row wrap" ref={listRef}>
        <UnitToggle unit={unit} onChange={setUnit} />
        <input
          className="grow" placeholder={t('searchPlaceholderShort')} value={search}
          autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select value={line} onChange={(e) => setLine(e.target.value)}>
          <option value="">{t('allLines')}</option>
          {lines.map((l) => <option key={l} value={l}>{l}</option>)}
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('allStatus')}</option>
          {(['OK', 'ORDER NOW', 'CRITICAL', 'STOCKOUT'] as Status[]).map((s) => (
            <option key={s} value={s}>{statusLabel(lang, s)}</option>
          ))}
        </select>
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th>{t('colItem')}</th><th>{t('colAvailMin')}</th><th>{t('colReorder')}</th><th>{t('colStatus')}</th><th>{t('colOrderQty')}</th><th>{t('colPipeline')}</th></tr></thead>
          <tbody>
            {visible.map((i) => (
              <tr key={i.id} className="clickable-row" onClick={() => setSelectedId(i.id)}>
                <td className="cell-item"><strong>{i.description}</strong><br /><span className="muted small">{i.id} · {i.line}{i.station ? ` · ${i.station}` : ''}{i.estPrice > 0 ? ` · ${(i.piecesPerSet || 1) > 1 ? t('perSetShort', { price: fmtRupees(i.estPrice), pcs: i.piecesPerSet }) : t('estPriceShort', { price: fmtRupees(i.estPrice) })}` : ''}</span></td>
                <td data-label={t('colAvailMin')}>
                  {unit === 'sets' && (i.piecesPerSet || 1) > 1
                    ? <>{fmtQty(i.availQty / i.piecesPerSet)} / {fmtQty(i.minQty / i.piecesPerSet)} {t('sets')}<br /><span className="muted small">{i.availQty} / {i.minQty} {t('pieces')}</span></>
                    : <>{i.availQty} / {i.minQty}</>}
                  {coverDays(i) !== null && <><br /><span className="muted small">{t('coverDays', { days: coverDays(i)! })}</span></>}
                </td>
                <td data-label={t('colReorder')}>
                  {unit === 'sets' && (i.piecesPerSet || 1) > 1
                    ? <>{fmtQty(reorderPoint(i) / i.piecesPerSet)} {t('sets')}<br /><span className="muted small">{fmtQty(reorderPoint(i))} {t('pieces')}</span></>
                    : fmtQty(reorderPoint(i))}
                </td>
                <td data-label={t('colStatus')}><StatusPill status={statusOf(i)} /></td>
                <td data-label={t('colOrderQty')}>
                  {suggestedOrderQty(i)
                    ? (unit === 'sets' && (i.piecesPerSet || 1) > 1
                      ? <>{suggestedOrderSets(i)} {t('sets')}<br /><span className="muted small">{suggestedOrderSets(i) * i.piecesPerSet} {t('pieces')}</span></>
                      : suggestedOrderQty(i))
                    : '—'}
                  {orderValue(i) > 0 && <><br /><span className="muted small">{fmtRupees(orderValue(i))}</span></>}
                </td>
                <td className="small pipeline-cell" data-label={t('colPipeline')}>
                  <PipelineLine item={i} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">{t('itemsOf', { visible: visible.length, total: items.length })}</p>
      {selected && (
        <ItemDetailModal
          key={selected.id}
          item={selected} lines={lines} adminUnlocked={adminUnlocked}
          onClose={() => setSelectedId('')}
          onSaveItem={onSaveItem} onReceive={onReceive}
        />
      )}
    </main>
  );
}

/**
 * Tap an item on the dashboard: everyone sees details + PR/PO pipeline;
 * admin (already unlocked) edits stock/pipeline and receives stock inline.
 */
function ItemDetailModal({ item, lines, adminUnlocked, onClose, onSaveItem, onReceive }: {
  item: Item;
  lines: string[];
  adminUnlocked: boolean;
  onClose: () => void;
  onSaveItem: (item: Item) => Promise<void>;
  onReceive: (itemId: string, qty: number) => Promise<void>;
}) {
  const { lang, t } = useLang();
  const [draft, setDraft] = useState<Item>(item);
  const [receiveQty, setReceiveQty] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [unit, setUnit] = useState<Unit>('pieces');
  const shown = adminUnlocked ? draft : item;
  const pps = draft.piecesPerSet || 1;
  const inUnit = (pcs: number) => (unit === 'sets' && pps > 1 ? pcs / pps : pcs);
  const fromUnit = (n: number) => (unit === 'sets' && pps > 1 ? Math.round(n * pps) : n);

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-sheet" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <div className="row modal-head">
          <div className="grow">
            <strong>{shown.description || item.description}</strong>
            <p className="muted small">
              {item.id} · {shown.line}{shown.station ? ` · ${shown.station}` : ''}{' '}
              <StatusPill status={statusOf(shown)} />
            </p>
          </div>
          <button type="button" className="btn modal-close" onClick={onClose} aria-label={t('close')}>✕</button>
        </div>

        {!adminUnlocked && (
          <>
            <p className="small">
              {t('colAvailMin')}: <strong>{item.availQty} / {item.minQty}</strong> ·{' '}
              {t('colReorder')}: {fmtQty(reorderPoint(item))} ·{' '}
              {t('colOrderQty')}: {suggestedOrderQty(item) ? orderQtyLabel(item, lang) : '—'}
            </p>
            {(item.piecesPerSet || 1) > 1 && (
              <p className="small muted">{item.estPrice > 0 ? t('setInfo', { pcs: item.piecesPerSet, price: fmtRupees(item.estPrice) }) : t('setInfoNoPrice', { pcs: item.piecesPerSet })}</p>
            )}
            <p className="small"><strong>{t('colPipeline')}:</strong> <PipelineLine item={item} showEmpty /></p>
            {item.estPrice > 0 && (
              <p className="small">{(item.piecesPerSet || 1) > 1 ? t('estPricePerSet') : t('estPrice')}: <strong>{fmtRupees(item.estPrice)}</strong>
                {orderValue(item) > 0 && <> · {t('orderValueLabel', { value: fmtRupees(orderValue(item)) })}</>}
              </p>
            )}
            {item.notes && <p className="small muted">{item.notes}</p>}
          </>
        )}

        {adminUnlocked && (
          <>
            <label>{t('materialName')}<input value={draft.description} autoComplete="off" onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label>
            <div className="grid2">
              <label>{t('line')}
                <input value={draft.line} list="cst-lines" autoComplete="off" onChange={(e) => setDraft({ ...draft, line: e.target.value })} />
                <datalist id="cst-lines">{lines.filter(Boolean).map((l) => <option key={l} value={l} />)}</datalist>
              </label>
              <label>{t('station')}<input value={draft.station} autoComplete="off" onChange={(e) => setDraft({ ...draft, station: e.target.value })} /></label>
            </div>
            {pps > 1 && (
              <div className="row unit-row"><UnitToggle unit={unit} onChange={setUnit} />
                <span className="muted small">{draft.estPrice > 0 ? t('setInfo', { pcs: pps, price: fmtRupees(draft.estPrice) }) : t('setInfoNoPrice', { pcs: pps })}</span></div>
            )}
            <div className="grid2">
              <label>{t('availQty')}<NumInput value={inUnit(draft.availQty)} onChange={(n) => setDraft({ ...draft, availQty: fromUnit(n) })} /></label>
              <label>{t('minQty')}<NumInput value={inUnit(draft.minQty)} onChange={(n) => setDraft({ ...draft, minQty: fromUnit(n) })} /></label>
              <ConsumptionFields value={draft.monthlyConsumption} onChange={(n) => setDraft({ ...draft, monthlyConsumption: n })} />
              <label>{t('leadMonths')}<NumInput value={draft.leadMonths} onChange={(n) => setDraft({ ...draft, leadMonths: n })} /></label>
              <label>{t('qtyOnOrder')}<NumInput value={inUnit(draft.qtyOnOrder)} onChange={(n) => setDraft({ ...draft, qtyOnOrder: fromUnit(n) })} /></label>
              <label>{t('piecesPerSet')}<NumInput value={draft.piecesPerSet ?? 1} onChange={(n) => setDraft({ ...draft, piecesPerSet: Math.max(1, Math.round(n) || 1) })} /></label>
              <label>{pps > 1 ? t('estPricePerSet') : t('estPrice')}<NumInput value={draft.estPrice ?? 0} onChange={(n) => setDraft({ ...draft, estPrice: Math.max(0, n) })} /></label>
              <label>{t('expectedDelivery')}<input type="date" value={draft.expectedDate} onChange={(e) => setDraft({ ...draft, expectedDate: e.target.value })} /></label>
              <label>{t('prNumber')}<input value={draft.prNumber} onChange={(e) => setDraft({ ...draft, prNumber: e.target.value })} /></label>
              <label>{t('prDate')}<input type="date" value={draft.prDate} onChange={(e) => setDraft({ ...draft, prDate: e.target.value })} /></label>
              <label>{t('poNumber')}<input value={draft.poNumber} onChange={(e) => setDraft({ ...draft, poNumber: e.target.value })} /></label>
              <label>{t('poDate')}<input type="date" value={draft.poDate} onChange={(e) => setDraft({ ...draft, poDate: e.target.value })} /></label>
            </div>
            <label>{t('notes')}<input value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /></label>
            <p className="muted small">{t('draftSummary', { reorder: fmtQty(reorderPoint(draft)), status: statusLabel(lang, statusOf(draft)), qty: orderQtyLabel(draft, lang) })}</p>
            <p className="small"><strong>{t('colPipeline')}:</strong> <PipelineLine item={draft} showEmpty /></p>
            <button type="button" className="btn primary big" disabled={busy} onClick={async () => {
              if (!draft.description.trim()) return setMsg(t('errNameRequired'));
              if (!draft.line.trim()) return setMsg(t('errLine'));
              const clean = { ...draft, description: draft.description.trim(), line: draft.line.trim(), station: draft.station.trim() };
              setDraft(clean);
              setBusy(true);
              try { await onSaveItem(clean); setMsg(t('itemSaved', { id: clean.id })); }
              catch (e) { setMsg(e instanceof Error ? localizeError(lang, e.message) : t('saveFailed')); }
              finally { setBusy(false); }
            }}>{t('saveItem')}</button>

            <hr />
            <strong>{t('receiveStock')}</strong>
            <div className="row">
              <NumTextInput className="grow" placeholder={t('qtyReceived')} value={receiveQty} onChange={setReceiveQty} />
              <button type="button" className="btn" disabled={busy} onClick={async () => {
                const entered = Number(receiveQty);
                if (!entered || entered <= 0) return setMsg(t('errReceivedQty'));
                const q = fromUnit(entered); // sets -> pieces when toggle is on Sets
                setBusy(true);
                try {
                  await onReceive(draft.id, q);
                  setDraft({ ...draft, availQty: draft.availQty + q, qtyOnOrder: Math.max(0, draft.qtyOnOrder - q) });
                  setReceiveQty(''); setMsg(t('receivedMsg', { qty: q, description: draft.description }));
                } catch (e) {
                  setMsg(e instanceof Error ? localizeError(lang, e.message) : t('saveFailed'));
                } finally { setBusy(false); }
              }}>{t('receive')}</button>
            </div>
          </>
        )}
        {msg && <p className="muted">{msg}</p>}
      </div>
    </div>
  );
}

/** Manager budget digest: preview + WhatsApp share + copy. Used in Alerts and Admin. */
function ManagerDigestBlock({ items }: { items: Item[] }) {
  const { lang, t } = useLang();
  const digest = useMemo(() => buildManagerBudgetDigest(items, lang), [items, lang]);
  const [copied, setCopied] = useState(false);
  return (
    <section>
      <h3>{t('managerBudgetDigest')}</h3>
      <p className="muted small">{t('managerBudgetIntro')}</p>
      <pre className="digest">{digest}</pre>
      <NotifyButtons text={digest} />
      <div className="row">
        <button className="btn grow" onClick={async () => {
          try { await navigator.clipboard.writeText(digest); setCopied(true); } catch { setCopied(false); }
        }}>{copied ? t('copied') : t('copyManagerBudgetDigest')}</button>
      </div>
    </section>
  );
}

function AlertsTab({ items }: { items: Item[] }) {
  const { lang, t } = useLang();
  const digest = useMemo(() => buildDigest(items, lang), [items, lang]);
  const [copied, setCopied] = useState(false);
  return (
    <main>
      <h2>{t('alertsTitle')}</h2>
      <p className="muted">{t('alertsIntro')}</p>
      <pre className="digest">{digest}</pre>
      <NotifyButtons text={digest} />
      <div className="row">
        <button className="btn grow" onClick={async () => {
          try { await navigator.clipboard.writeText(digest); setCopied(true); } catch { setCopied(false); }
        }}>{copied ? t('copied') : t('copyDigest')}</button>
      </div>
      <p className="muted small">{t('shareNote')}</p>
      <ManagerDigestBlock items={items} />
    </main>
  );
}

function HistoryTab({ movements, error, onRefresh }: {
  movements: Movement[]; error: string; onRefresh: () => Promise<void>;
}) {
  const { lang, t } = useLang();
  const [refreshing, setRefreshing] = useState(false);
  return (
    <main>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <h2>{t('historyTitle')}</h2>
        <button type="button" className="btn" disabled={refreshing} onClick={async () => {
          setRefreshing(true);
          try { await onRefresh(); } finally { setRefreshing(false); }
        }}>{refreshing ? t('loading') : t('historyRefresh')}</button>
      </div>
      {error && <p className="err banner">{error}</p>}
      {!error && !movements.length && <p className="muted">{t('historyEmpty')}</p>}
      {movements.map((m) => (
        <div className="card" key={m.id}>
          <strong>{m.itemName}</strong> <span className="muted small">{m.itemId} · {m.line}</span>
          <p className="small">
            {m.oldQty} → {m.newQty} · {movementKindLabel(lang, m.kind)} · {t('historyBy', { reporter: m.reporter || '—' })} ·{' '}
            {new Date(m.createdAt).toLocaleString('en-IN')}
            {m.remark && <><br />{m.remark}</>}
          </p>
        </div>
      ))}
    </main>
  );
}

/** Bulk est.-price entry: items needing order first, one Save-all.
 *  Local drafts only; nothing writes until Save, and only changed rows save. */
function BulkPriceEntry({ items, onSaveItems }: {
  items: Item[];
  onSaveItems: (items: Item[]) => Promise<void>;
}) {
  const { lang, t } = useLang();
  const [drafts, setDrafts] = useState<Record<string, { estPrice: number; piecesPerSet: number }>>({});
  const [showAll, setShowAll] = useState(false);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  const sorted = [...items].sort((a, b) =>
    STATUS_ORDER[statusOf(a)] - STATUS_ORDER[statusOf(b)] || a.line.localeCompare(b.line));
  const visible = showAll ? sorted : sorted.filter((i) => statusOf(i) !== 'OK');
  const changed = items.filter((i) => {
    const d = drafts[i.id];
    return d && (d.estPrice !== (i.estPrice || 0) || d.piecesPerSet !== (i.piecesPerSet || 1));
  });

  return (
    <div className="card">
      <strong>{t('bulkPriceTitle')}</strong>
      <p className="muted small">{t('bulkPriceIntro')}</p>
      {visible.map((i) => {
        const d = drafts[i.id] ?? { estPrice: i.estPrice || 0, piecesPerSet: i.piecesPerSet || 1 };
        const set = (patch: Partial<typeof d>) =>
          setDrafts((prev) => ({ ...prev, [i.id]: { ...d, ...patch } }));
        return (
          <div className="bulk-price-row" key={i.id}>
            <div className="bulk-price-name">
              <span>{i.description}</span>
              <span className="muted small"> {i.line} · {statusLabel(lang, statusOf(i))} · {t('bulkPriceOrderQty', { qty: orderQtyLabel({ ...i, ...d }, lang) })}</span>
            </div>
            <label className="bulk-price-field">{t('piecesPerSet')}
              <NumInput value={d.piecesPerSet} onChange={(n) => set({ piecesPerSet: Math.max(1, Math.round(n) || 1) })} />
            </label>
            <label className="bulk-price-field">{d.piecesPerSet > 1 ? t('estPricePerSet') : t('estPrice')}
              <NumInput value={d.estPrice} onChange={(n) => set({ estPrice: Math.max(0, n) })} />
            </label>
          </div>
        );
      })}
      <label className="small">
        <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} /> {t('bulkPriceShowAll')}
      </label>
      <button className="btn primary" disabled={saving} onClick={async () => {
        if (!changed.length) { setMsg(t('bulkPriceNone')); return; }
        setSaving(true);
        try {
          await onSaveItems(changed.map((i) => ({ ...i, ...drafts[i.id] })));
          setDrafts({});
          setMsg(t('bulkPriceSaved', { count: changed.length }));
        } catch (e) {
          setMsg(e instanceof Error ? localizeError(lang, e.message) : t('saveFailed'));
        } finally { setSaving(false); }
      }}>{t('bulkPriceSave', { count: changed.length })}</button>
      {msg && <p className="muted small">{msg}</p>}
    </div>
  );
}

function AdminTab({ items, settings, requests, requestsError, adminUnlocked, onAdminUnlock,
  onSaveItem, onSaveItems, onReceive, onSaveSettings, onApproveRequest, onRejectRequest }: {
  items: Item[]; settings: Settings;
  requests: MaterialRequest[]; requestsError: string;
  adminUnlocked: boolean; onAdminUnlock: () => void;
  onSaveItem: (item: Item) => Promise<void>;
  onSaveItems: (items: Item[]) => Promise<void>;
  onReceive: (itemId: string, qty: number) => Promise<void>;
  onSaveSettings: (s: Settings) => Promise<void>;
  onApproveRequest: (request: MaterialRequest,
    defaults: { minQty: number; availQty: number; monthlyConsumption: number }) => Promise<Item>;
  onRejectRequest: (request: MaterialRequest, note: string) => Promise<void>;
}) {
  const { lang, t } = useLang();
  const unlocked = adminUnlocked;
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [itemSearch, setItemSearch] = useState('');
  const [itemSuggestionsOpen, setItemSuggestionsOpen] = useState(false);
  const [draft, setDraft] = useState<Item | null>(null);
  const [receiveQty, setReceiveQty] = useState('');
  const [msg, setMsg] = useState('');
  const [unit, setUnit] = useState<Unit>('pieces');
  const [review, setReview] = useState(settings);

  useEffect(() => setReview(settings), [settings]);

  if (!unlocked) {
    return (
      <main>
        <h2>{t('adminTitle')}</h2>
        <p className="muted">{t('adminIntro')}</p>
        {DEMO_MODE && <div className="demo-badge">{t('demoAdminPin')}</div>}
        <label>{t('adminPin')}
          <input type="password" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} />
        </label>
        {err && <p className="err">{err}</p>}
        <button className="btn primary" onClick={() => {
          if (pin === ADMIN_PIN) { sessionStorage.setItem('cst-admin', '1'); onAdminUnlock(); }
          else setErr(t('wrongAdminPin'));
        }}>{t('unlockAdmin')}</button>
      </main>
    );
  }

  const ageing = items.filter((i) => prAgeing(i, lang));
  const pps = draft?.piecesPerSet || 1;
  const inUnit = (pcs: number) => (unit === 'sets' && pps > 1 ? pcs / pps : pcs);
  const fromUnit = (n: number) => (unit === 'sets' && pps > 1 ? Math.round(n * pps) : n);

  function pick(id: string) {
    setUnit('pieces');
    setSelectedId(id);
    setDraft(items.find((i) => i.id === id) ?? null);
    setReceiveQty('');
    setMsg('');
  }

  const showItemSuggestions = itemSuggestionsOpen && itemSearch.trim().length > 0;
  const itemSuggestions = items.filter((i) => matchesSearch(i, itemSearch)).slice(0, 8);

  function pickFromSearch(i: Item) {
    pick(i.id);
    setItemSearch(i.description);
    setItemSuggestionsOpen(false);
  }

  return (
    <main>
      <h2>{t('adminTitle')}</h2>
      {ageing.length > 0 && (
        <div className="card">
          <strong>{t('pipelineAgeing')}</strong>
          {ageing.map((i) => <p className="small" key={i.id}>{i.description} ({i.line}) — <span className="warn-text">{prAgeing(i, lang)}</span></p>)}
        </div>
      )}

      <div className="card">
        <ManagerDigestBlock items={items} />
      </div>

      <BulkPriceEntry items={items} onSaveItems={onSaveItems} />

      <RequestsAdmin
        requests={requests} requestsError={requestsError}
        onApprove={onApproveRequest} onReject={onRejectRequest}
        onMessage={setMsg}
      />

      <div className="card">
        <strong>{t('monthlyReview')}</strong>
        <div className="row">
          <label className="grow">{t('lastReview')}
            <input type="date" value={review.lastReview} onChange={(e) => setReview({ ...review, lastReview: e.target.value })} />
          </label>
          <label className="grow">{t('nextReview')}
            <input type="date" value={review.nextReview} onChange={(e) => setReview({ ...review, nextReview: e.target.value })} />
          </label>
        </div>
        <button className="btn" onClick={async () => {
          try { await onSaveSettings(review); setMsg(t('reviewSaved')); }
          catch (e) { setMsg(e instanceof Error ? localizeError(lang, e.message) : t('saveFailed')); }
        }}>{t('saveReviewDates')}</button>
      </div>

      <label>{t('searchItemToEdit')}
        <input
          placeholder={t('searchPlaceholder')} value={itemSearch}
          autoComplete="off" autoCorrect="off" autoCapitalize="none" spellCheck={false}
          onChange={(e) => { setItemSearch(e.target.value); setItemSuggestionsOpen(true); }}
        />
      </label>
      {showItemSuggestions && (
        <ItemSuggestionList
          items={itemSuggestions} onPick={pickFromSearch}
          emptyText={t('noMatch', { search: itemSearch.trim() })}
        />
      )}
      {!showItemSuggestions && (
        <label>{t('editItem')}
          <select value={selectedId} onChange={(e) => pick(e.target.value)}>
            <option value="">{t('selectItem')}</option>
            {items.map((i) => <option key={i.id} value={i.id}>{i.id} — {i.line} · {i.description}</option>)}
          </select>
        </label>
      )}
      <button className="btn" onClick={() => {
        const item: Item = {
          id: nextItemId(items), sno: '', line: '', station: '', description: '',
          type: 'Standard', minQty: 1, availQty: 0, monthlyConsumption: 1, leadMonths: 2,
          qtyOnOrder: 0, prNumber: '', prDate: '', poNumber: '', poDate: '', expectedDate: '', estPrice: 0, piecesPerSet: 1, notes: '',
        };
        setSelectedId(''); setItemSearch(''); setItemSuggestionsOpen(false); setDraft(item);
      }}>{t('addNewItem')}</button>

      {draft && (
        <div className="card" key={draft.id}>
          <strong>{draft.id}</strong>
          {pps > 1 && (
            <div className="row unit-row"><UnitToggle unit={unit} onChange={setUnit} />
              <span className="muted small">{draft.estPrice > 0 ? t('setInfo', { pcs: pps, price: fmtRupees(draft.estPrice) }) : t('setInfoNoPrice', { pcs: pps })}</span></div>
          )}
          <div className="grid2">
            <label>{t('line')}<input value={draft.line} onChange={(e) => setDraft({ ...draft, line: e.target.value })} /></label>
            <label>{t('station')}<input value={draft.station} onChange={(e) => setDraft({ ...draft, station: e.target.value })} /></label>
            <label>{t('materialName')}<input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></label>
            <label>{t('type')}
              <select value={draft.type} onChange={(e) => setDraft({ ...draft, type: e.target.value })}>
                <option value="Standard">{lang === 'hi' ? 'मानक (Standard)' : 'Standard'}</option>
                <option value="Non-Standard">{lang === 'hi' ? 'गैर-मानक (Non-Standard)' : 'Non-Standard'}</option>
              </select>
            </label>
            <label>{t('minQty')}<NumInput value={inUnit(draft.minQty)} onChange={(n) => setDraft({ ...draft, minQty: fromUnit(n) })} /></label>
            <label>{t('availQty')}<NumInput value={inUnit(draft.availQty)} onChange={(n) => setDraft({ ...draft, availQty: fromUnit(n) })} /></label>
            <ConsumptionFields value={draft.monthlyConsumption} onChange={(n) => setDraft({ ...draft, monthlyConsumption: n })} />
            <label>{t('leadMonths')}<NumInput value={draft.leadMonths} onChange={(n) => setDraft({ ...draft, leadMonths: n })} /></label>
            <label>{t('qtyOnOrder')}<NumInput value={inUnit(draft.qtyOnOrder)} onChange={(n) => setDraft({ ...draft, qtyOnOrder: fromUnit(n) })} /></label>
            <label>{t('piecesPerSet')}<NumInput value={draft.piecesPerSet ?? 1} onChange={(n) => setDraft({ ...draft, piecesPerSet: Math.max(1, Math.round(n) || 1) })} /></label>
            <label>{(draft.piecesPerSet || 1) > 1 ? t('estPricePerSet') : t('estPrice')}<NumInput value={draft.estPrice ?? 0} onChange={(n) => setDraft({ ...draft, estPrice: Math.max(0, n) })} /></label>
            <label>{t('prNumber')}<input value={draft.prNumber} onChange={(e) => setDraft({ ...draft, prNumber: e.target.value })} /></label>
            <label>{t('prDate')}<input type="date" value={draft.prDate} onChange={(e) => setDraft({ ...draft, prDate: e.target.value })} /></label>
            <label>{t('poNumber')}<input value={draft.poNumber} onChange={(e) => setDraft({ ...draft, poNumber: e.target.value })} /></label>
            <label>{t('poDate')}<input type="date" value={draft.poDate} onChange={(e) => setDraft({ ...draft, poDate: e.target.value })} /></label>
            <label>{t('expectedDelivery')}<input type="date" value={draft.expectedDate} onChange={(e) => setDraft({ ...draft, expectedDate: e.target.value })} /></label>
          </div>
          <label>{t('notes')}<input value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /></label>
          <p className="muted small">{t('draftSummary', { reorder: fmtQty(reorderPoint(draft)), status: statusLabel(lang, statusOf(draft)), qty: orderQtyLabel(draft, lang) })}</p>
          <button className="btn primary" onClick={async () => {
            if (!draft.description.trim()) { setMsg(t('errNameRequired')); return; }
            if (!draft.line.trim()) { setMsg(t('errLine')); return; }
            const clean = { ...draft, description: draft.description.trim(), line: draft.line.trim(), station: draft.station.trim() };
            setDraft(clean);
            try { await onSaveItem(clean); setMsg(t('itemSaved', { id: clean.id })); }
            catch (e) { setMsg(e instanceof Error ? localizeError(lang, e.message) : t('saveFailed')); }
          }}>{t('saveItem')}</button>

          <hr />
          <strong>{t('receiveStock')}</strong>
          <div className="row">
            <NumTextInput className="grow" placeholder={t('qtyReceived')} value={receiveQty} onChange={setReceiveQty} />
            <button className="btn" onClick={async () => {
              const entered = Number(receiveQty);
              if (!entered || entered <= 0) return setMsg(t('errReceivedQty'));
              const q = fromUnit(entered); // sets -> pieces when toggle is on Sets
              try {
                await onReceive(draft.id, q);
                setDraft({ ...draft, availQty: draft.availQty + q, qtyOnOrder: Math.max(0, draft.qtyOnOrder - q) });
                setReceiveQty(''); setMsg(t('receivedMsg', { qty: q, description: draft.description }));
              } catch (e) {
                setMsg(e instanceof Error ? localizeError(lang, e.message) : t('saveFailed'));
              }
            }}>{t('receive')}</button>
          </div>
        </div>
      )}
      {msg && <p className="muted">{msg}</p>}
      {DEMO_MODE && (
        <button className="btn danger" onClick={() => { resetDemo(); location.reload(); }}>
          {t('resetDemo')}
        </button>
      )}
    </main>
  );
}

function RequestsAdmin({ requests, requestsError, onApprove, onReject, onMessage }: {
  requests: MaterialRequest[]; requestsError: string;
  onApprove: (request: MaterialRequest,
    defaults: { minQty: number; availQty: number; monthlyConsumption: number }) => Promise<Item>;
  onReject: (request: MaterialRequest, note: string) => Promise<void>;
  onMessage: (msg: string) => void;
}) {
  const { lang, t } = useLang();
  const pending = requests.filter((r) => r.status === 'pending');
  const decided = requests.filter((r) => r.status !== 'pending');
  return (
    <section className="card">
      <strong>{t('requestsTitle')}{pending.length ? ` ${t('pendingSuffix', { count: pending.length })}` : ''}</strong>
      {requestsError && <p className="warn small">{localizeError(lang, requestsError)}</p>}
      {!pending.length && !requestsError && (
        <p className="muted small">{t('noPending')}</p>
      )}
      {pending.map((r) => (
        <PendingRequestCard key={r.id} request={r} onApprove={onApprove} onReject={onReject} onMessage={onMessage} />
      ))}
      {decided.length > 0 && (
        <details className="request-history">
          <summary>{t('decidedSummary', { count: decided.length })}</summary>
          {decided.map((r) => (
            <p className="small" key={r.id}>
              <span className={`pill ${r.status === 'approved' ? 'st-ok' : 'st-critical'}`}>{requestStatusLabel(lang, r.status)}</span>{' '}
              <strong>{r.description}</strong> ({r.line}) · {t('qtyBy', { qty: r.qtyNeeded, reporter: r.reporter || '—' })}
              {r.monthlyConsumption ? <> · {t('consumptionBy', { consumption: r.monthlyConsumption })}</> : null} ·{' '}
              {new Date(r.createdAt).toLocaleDateString('en-IN')}
              {r.createdItemId && <> · {t('addedAs', { id: r.createdItemId })}</>}
              {r.adminNote && <><br /><span className="muted">{t('noteLabel', { note: r.adminNote })}</span></>}
            </p>
          ))}
        </details>
      )}
    </section>
  );
}

function PendingRequestCard({ request, onApprove, onReject, onMessage }: {
  request: MaterialRequest;
  onApprove: (request: MaterialRequest,
    defaults: { minQty: number; availQty: number; monthlyConsumption: number }) => Promise<Item>;
  onReject: (request: MaterialRequest, note: string) => Promise<void>;
  onMessage: (msg: string) => void;
}) {
  const { lang, t } = useLang();
  const [minQty, setMinQty] = useState(1);
  const [availQty, setAvailQty] = useState(0);
  const [monthlyConsumption, setMonthlyConsumption] = useState(request.monthlyConsumption ?? 1);
  const [rejectNote, setRejectNote] = useState('');
  const [busy, setBusy] = useState(false);
  const urgencyClass = request.urgency === 'Line stop risk' ? 'st-critical'
    : request.urgency === 'Urgent' ? 'st-order' : 'st-ok';
  return (
    <div className="card request-pending">
      <p>
        <strong>{request.description}</strong>{' '}
        <span className={`pill ${urgencyClass}`}>{urgencyLabel(lang, request.urgency)}</span>
        <br />
        <span className="muted small">
          {request.line} · {t('qtyNeededBy', { qty: request.qtyNeeded, reporter: request.reporter || '—' })}
          {request.monthlyConsumption ? <> · {t('consumptionBy', { consumption: request.monthlyConsumption })}</> : null} ·{' '}
          {new Date(request.createdAt).toLocaleString('en-IN')}
          {request.remark && <><br />{request.remark}</>}
        </span>
      </p>
      <div className="grid2">
        <label>{t('minQty')}<NumInput value={minQty} onChange={setMinQty} /></label>
        <label>{t('availQty')}<NumInput value={availQty} onChange={setAvailQty} /></label>
        <label>{t('monthlyConsumption')}<NumInput value={monthlyConsumption} onChange={setMonthlyConsumption} /></label>
      </div>
      <p className="muted small">{t('approveHint')}</p>
      <div className="row wrap">
        <button type="button" className="btn primary" disabled={busy} onClick={async () => {
          setBusy(true);
          try {
            const item = await onApprove(request, { minQty, availQty, monthlyConsumption });
            onMessage(t('approvedMsg', { description: item.description, id: item.id }));
          } catch (e) {
            onMessage(e instanceof Error ? localizeError(lang, e.message) : t('approveFailed'));
          } finally { setBusy(false); }
        }}>{busy ? t('working') : t('approveBtn')}</button>
      </div>
      <div className="row">
        <input className="grow" placeholder={t('rejectNotePlaceholder')} value={rejectNote}
          onChange={(e) => setRejectNote(e.target.value)} />
        <button type="button" className="btn danger-inline" disabled={busy} onClick={async () => {
          setBusy(true);
          try {
            await onReject(request, rejectNote);
            onMessage(t('rejectedMsg', { description: request.description }));
          } catch (e) {
            onMessage(e instanceof Error ? localizeError(lang, e.message) : t('rejectFailed'));
          } finally { setBusy(false); }
        }}>{t('reject')}</button>
      </div>
    </div>
  );
}
