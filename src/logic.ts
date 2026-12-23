import type { Item, MaterialRequest, Status } from './types';
import { makeT, statusLabel, urgencyLabel, type Lang } from './i18n';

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

export function prAgeing(i: Item, lang: Lang = 'en'): string | null {
  const t = makeT(lang);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (i.expectedDate && i.qtyOnOrder > 0) {
    const exp = new Date(i.expectedDate + 'T00:00:00');
    if (exp < today) return t('poOverdue', { days: Math.round((today.getTime() - exp.getTime()) / 86400000) });
  }
  if (i.prDate && !i.poDate) {
    const pr = new Date(i.prDate + 'T00:00:00');
    const days = Math.round((today.getTime() - pr.getTime()) / 86400000);
    if (days > 7) return t('prPending', { days });
  }
  return null;
}

/** Calm grouped digest Aviral approved — minimal emoji, one line per item. */
export function buildDigest(items: Item[], lang: Lang = 'en'): string {
  const t = makeT(lang);
  const flagged = items.filter((i) => statusOf(i) !== 'OK');
  const urgent = flagged.filter((i) => statusOf(i) === 'STOCKOUT' || statusOf(i) === 'CRITICAL');
  const orderNow = flagged.filter((i) => statusOf(i) === 'ORDER NOW');
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const lines: string[] = [
    t('digestTitle'),
    t('digestSummary', { date, urgent: urgent.length, order: orderNow.length }),
  ];
  const fmt = (i: Item) =>
    t('digestLine', { description: i.description, avail: i.availQty, min: i.minQty, qty: suggestedOrderQty(i) });
  if (urgent.length) {
    lines.push('', t('digestUrgentHead'));
    urgent
      .sort((a, b) => STATUS_ORDER[statusOf(a)] - STATUS_ORDER[statusOf(b)])
      .forEach((i) => lines.push(t('digestUrgentLine', { description: i.description, line: i.line, avail: i.availQty, min: i.minQty, qty: suggestedOrderQty(i) })));
  }
  if (orderNow.length) {
    lines.push('', t('digestOrderHead'));
    const byLine = new Map<string, Item[]>();
    orderNow.forEach((i) => byLine.set(i.line, [...(byLine.get(i.line) ?? []), i]));
    [...byLine.entries()].sort().forEach(([line, list]) => {
      lines.push('', `*${line}*`);
      list.sort((a, b) => a.availQty / Math.max(1, a.minQty) - b.availQty / Math.max(1, b.minQty))
        .forEach((i) => lines.push(fmt(i)));
    });
  }
  if (!flagged.length) lines.push('', t('digestAllOk'));
  lines.push('', t('digestFooter'));
  return lines.join('\n');
}

export function shortageMessage(i: Item, reporter: string, lang: Lang = 'en'): string {
  const t = makeT(lang);
  return [
    t('digestTitle'),
    `${i.description} (${i.line}${i.station ? ' · ' + i.station : ''})`,
    t('shortageDetail', {
      avail: i.availQty, min: i.minQty,
      status: statusLabel(lang, statusOf(i)), qty: suggestedOrderQty(i),
    }),
    reporter ? t('reportedBy', { reporter }) : '',
  ].filter(Boolean).join('\n');
}

export const waLink = (text: string) =>
  `https://wa.me/919044782623?text=${encodeURIComponent(text)}`;

/** No recipient: WhatsApp opens its chat picker, so the sender chooses the
 *  department group. This is the free, no-API route — a web page cannot post
 *  into a WhatsApp group automatically. */
export const waShareLink = (text: string) =>
  `https://wa.me/?text=${encodeURIComponent(text)}`;

export function requestMessage(r: MaterialRequest, lang: Lang = 'en'): string {
  const t = makeT(lang);
  return [
    t('requestMsgTitle'),
    `${r.description}${r.line ? ` (${r.line})` : ''}`,
    t('requestMsgDetail', { qty: r.qtyNeeded, urgency: urgencyLabel(lang, r.urgency) }),
    r.monthlyConsumption ? t('requestMsgConsumption', { consumption: r.monthlyConsumption }) : '',
    r.reporter ? t('requestedBy', { reporter: r.reporter }) : '',
    r.remark ? t('remarkLabel', { remark: r.remark }) : '',
    t('requestMsgFooter'),
  ].filter(Boolean).join('\n');
}
