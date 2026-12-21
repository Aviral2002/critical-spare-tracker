import type { Item, MaterialRequest, Status } from './types';

export const reorderPoint = (i: Item) => i.minQty + i.monthlyConsumption * i.leadMonths;
export const targetQty = (i: Item) => reorderPoint(i) + i.monthlyConsumption;
export const suggestedOrderQty = (i: Item) =>
  Math.max(0, targetQty(i) - i.availQty - i.qtyOnOrder);

export function statusOf(i: Item): Status {
  if (i.availQty <= 0) return 'STOCKOUT';
  if (i.availQty < i.minQty) return 'CRITICAL';
  if (i.availQty <= reorderPoint(i)) return 'ORDER NOW';
  return 'OK';
}

export const STATUS_ORDER: Record<Status, number> = {
  STOCKOUT: 0, CRITICAL: 1, 'ORDER NOW': 2, OK: 3,
};

export function prAgeing(i: Item): string | null {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (i.expectedDate && i.qtyOnOrder > 0) {
    const exp = new Date(i.expectedDate + 'T00:00:00');
    if (exp < today) return `PO overdue by ${Math.round((today.getTime() - exp.getTime()) / 86400000)}d`;
  }
  if (i.prDate && !i.poDate) {
    const pr = new Date(i.prDate + 'T00:00:00');
    const days = Math.round((today.getTime() - pr.getTime()) / 86400000);
    if (days > 7) return `PR pending ${days}d`;
  }
  return null;
}

/** Calm grouped digest Aviral approved — minimal emoji, one line per item. */
export function buildDigest(items: Item[]): string {
  const flagged = items.filter((i) => statusOf(i) !== 'OK');
  const urgent = flagged.filter((i) => statusOf(i) === 'STOCKOUT' || statusOf(i) === 'CRITICAL');
  const orderNow = flagged.filter((i) => statusOf(i) === 'ORDER NOW');
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const lines: string[] = [
    '*Critical Spare Alert — ME (PED)*',
    `${date} · ${urgent.length} urgent · ${orderNow.length} to order · PR/PO lead time 2 months`,
  ];
  const fmt = (i: Item) =>
    `• ${i.description} — avail ${i.availQty} / min ${i.minQty} · order ${suggestedOrderQty(i)}`;
  if (urgent.length) {
    lines.push('', '🔴 *Needs attention first*');
    urgent
      .sort((a, b) => STATUS_ORDER[statusOf(a)] - STATUS_ORDER[statusOf(b)])
      .forEach((i) => lines.push(`• ${i.description} (${i.line}) — avail ${i.availQty} / min ${i.minQty} · order ${suggestedOrderQty(i)}`));
  }
  if (orderNow.length) {
    lines.push('', '🟡 *Order now — please raise PR*');
    const byLine = new Map<string, Item[]>();
    orderNow.forEach((i) => byLine.set(i.line, [...(byLine.get(i.line) ?? []), i]));
    [...byLine.entries()].sort().forEach(([line, list]) => {
      lines.push('', `*${line}*`);
      list.sort((a, b) => a.availQty / Math.max(1, a.minQty) - b.availQty / Math.max(1, b.minQty))
        .forEach((i) => lines.push(fmt(i)));
    });
  }
  if (!flagged.length) lines.push('', 'All spares OK. Nothing to order.');
  lines.push('', 'Full details in the tracker.');
  return lines.join('\n');
}

export function shortageMessage(i: Item, reporter: string): string {
  return [
    '*Critical Spare Alert — ME (PED)*',
    `${i.description} (${i.line}${i.station ? ' · ' + i.station : ''})`,
    `Avail ${i.availQty} / min ${i.minQty} · status ${statusOf(i)} · suggested order ${suggestedOrderQty(i)}`,
    reporter ? `Reported by ${reporter}` : '',
  ].filter(Boolean).join('\n');
}

export const waLink = (text: string) =>
  `https://wa.me/919044782623?text=${encodeURIComponent(text)}`;

export function requestMessage(r: MaterialRequest): string {
  return [
    '*New material request — ME (PED)*',
    `${r.description}${r.line ? ` (${r.line})` : ''}`,
    `Qty needed ${r.qtyNeeded} · urgency ${r.urgency}`,
    r.reporter ? `Requested by ${r.reporter}` : '',
    r.remark ? `Remark: ${r.remark}` : '',
    'Please approve it in the tracker Admin so it joins the spare list.',
  ].filter(Boolean).join('\n');
}
