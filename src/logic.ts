import type { Item, MaterialRequest, Status } from './types';
import { makeT, statusLabel, urgencyLabel, type Lang } from './i18n';

const nonNeg = (n: number) => (Number.isFinite(n) && n > 0 ? n : 0);
/** Sanitised pieces-per-set: whole number >= 1 (DB/UI should already enforce). */
export const piecesPerSetOf = (i: Item) => Math.max(1, Math.round(nonNeg(i.piecesPerSet)) || 1);
export const estPriceOf = (i: Item) => nonNeg(i.estPrice);

export const reorderPoint = (i: Item) =>
  nonNeg(i.minQty) + nonNeg(i.monthlyConsumption) * nonNeg(i.leadMonths);
const targetQty = (i: Item) => reorderPoint(i) + nonNeg(i.monthlyConsumption);
/** Pieces still to order. Zero once stock is above the reorder point (OK)
 *  or qty already on order covers the gap — so budget, digests and the
 *  dashboard order column always agree. */
export const suggestedOrderQty = (i: Item) =>
  i.availQty > reorderPoint(i)
    ? 0
    : Math.ceil(Math.max(0, targetQty(i) - i.availQty - nonNeg(i.qtyOnOrder)));

/** Whole sets to order (price is per set); = pieces when piecesPerSet=1. */
export const suggestedOrderSets = (i: Item) =>
  piecesPerSetOf(i) > 1
    ? Math.ceil(suggestedOrderQty(i) / piecesPerSetOf(i))
    : suggestedOrderQty(i);

/** Display number trimmed to at most 1 decimal (slow consumption). */
export const fmtQty = (n: number) =>
  Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);

/** Order qty for messages: '2 sets (8 pcs)' for set items, else pieces. */
export function orderQtyLabel(i: Item, lang: Lang = 'en'): string {
  const t = makeT(lang);
  const sets = suggestedOrderSets(i);
  if (sets === 0) return '0';
  return piecesPerSetOf(i) > 1
    ? t(sets === 1 ? 'orderSetOne' : 'orderSets', { sets, pcs: sets * piecesPerSetOf(i) })
    : String(suggestedOrderQty(i));
}

export const coverDays = (i: Item): number | null =>
  i.monthlyConsumption > 0 ? Math.round((Math.max(0, i.availQty) / i.monthlyConsumption) * 30) : null;
export const orderValue = (i: Item) => suggestedOrderSets(i) * estPriceOf(i);
export const pipelineValue = (i: Item) =>
  (piecesPerSetOf(i) > 1 ? Math.ceil(nonNeg(i.qtyOnOrder) / piecesPerSetOf(i)) : nonNeg(i.qtyOnOrder))
  * estPriceOf(i);
export const fmtRupees = (n: number) => '₹' + Math.round(n).toLocaleString('en-IN');

export interface BudgetSummary {
  urgentValue: number; orderNowValue: number; totalOrderValue: number;
  pipelineTotal: number; missingPriceCount: number; byLine: [string, number][];
}
export function budgetSummary(items: Item[]): BudgetSummary {
  let urgentValue = 0, orderNowValue = 0, pipelineTotal = 0, missingPriceCount = 0;
  const lineMap = new Map<string, number>();
  for (const i of items) {
    const st = statusOf(i);
    const v = orderValue(i);
    if (st === 'STOCKOUT' || st === 'CRITICAL') urgentValue += v;
    else if (st === 'ORDER NOW') orderNowValue += v;
    pipelineTotal += pipelineValue(i);
    if (st !== 'OK' && suggestedOrderQty(i) > 0 && !(estPriceOf(i) > 0)) missingPriceCount += 1;
    if (v > 0) lineMap.set(i.line, (lineMap.get(i.line) ?? 0) + v);
  }
  return {
    urgentValue, orderNowValue, totalOrderValue: urgentValue + orderNowValue,
    pipelineTotal, missingPriceCount,
    byLine: [...lineMap.entries()].sort((a, b) => b[1] - a[1]),
  };
}

export function statusOf(i: Item): Status {
  if (i.availQty <= 0) return 'STOCKOUT';
  if (i.availQty < nonNeg(i.minQty)) return 'CRITICAL';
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
  if (i.prDate && !i.poDate && !i.poNumber) {
    const pr = new Date(i.prDate + 'T00:00:00');
    const days = Math.round((today.getTime() - pr.getTime()) / 86400000);
    if (days > 7) return t('prPending', { days });
  }
  return null;
}

/** Calm grouped digest Aviral approved — minimal emoji, one line per item. */
export function buildDigest(items: Item[], lang: Lang = 'en'): string {
  const t = makeT(lang);
  // Fully covered by qty on order = nothing left to order, even though
  // stock status stays ORDER NOW/CRITICAL until the material arrives.
  const flagged = items.filter((i) => statusOf(i) !== 'OK' && suggestedOrderQty(i) > 0);
  const urgent = flagged.filter((i) => statusOf(i) === 'STOCKOUT' || statusOf(i) === 'CRITICAL');
  const orderNow = flagged.filter((i) => statusOf(i) === 'ORDER NOW');
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const lines: string[] = [
    t('digestTitle'),
    t('digestSummary', { date, urgent: urgent.length, order: orderNow.length }),
  ];
  const fmt = (i: Item) =>
    t('digestLine', { description: i.description, avail: i.availQty, min: i.minQty, qty: orderQtyLabel(i, lang) });
  if (urgent.length) {
    lines.push('', t('digestUrgentHead'));
    urgent
      .sort((a, b) => STATUS_ORDER[statusOf(a)] - STATUS_ORDER[statusOf(b)])
      .forEach((i) => lines.push(t('digestUrgentLine', { description: i.description, line: i.line, avail: i.availQty, min: i.minQty, qty: orderQtyLabel(i, lang) })));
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
  const budget = budgetSummary(items);
  if (!flagged.length) lines.push('', t(budget.pipelineTotal > 0 ? 'digestAllOnOrder' : 'digestAllOk'));
  if (budget.totalOrderValue > 0) {
    lines.push('', t('digestBudget', {
      total: fmtRupees(budget.totalOrderValue),
      urgent: fmtRupees(budget.urgentValue),
      order: fmtRupees(budget.orderNowValue),
    }));
  }
  if (budget.pipelineTotal > 0) lines.push(t('digestPipeline', { value: fmtRupees(budget.pipelineTotal) }));
  if (budget.missingPriceCount > 0) lines.push(t('digestMissingPrice', { count: budget.missingPriceCount }));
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
      status: statusLabel(lang, statusOf(i)), qty: orderQtyLabel(i, lang),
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

/** Crisp manager budget digest: total, then per line — subtotal with the
 *  materials to order under their line. Nothing else. */
export function buildManagerBudgetDigest(items: Item[], lang: Lang = 'en'): string {
  const t = makeT(lang);
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const toOrder = items.filter((i) => statusOf(i) !== 'OK' && suggestedOrderQty(i) > 0);
  const total = toOrder.reduce((sum, i) => sum + orderValue(i), 0);
  const missing = toOrder.filter((i) => !(estPriceOf(i) > 0)).length;
  const byLine = new Map<string, Item[]>();
  toOrder.forEach((i) => byLine.set(i.line, [...(byLine.get(i.line) ?? []), i]));
  const groups = [...byLine.entries()]
    .map(([line, list]) => ({
      line,
      subtotal: list.reduce((sum, i) => sum + orderValue(i), 0),
      // Urgent tier (stockout/critical) first, then highest value first.
      list: list.sort((a, b) =>
        (statusOf(a) === 'ORDER NOW' ? 1 : 0) - (statusOf(b) === 'ORDER NOW' ? 1 : 0)
        || orderValue(b) - orderValue(a)),
    }))
    .sort((a, b) => b.subtotal - a.subtotal || a.line.localeCompare(b.line));

  const lines: string[] = [
    t('managerBudgetTitle'),
    t('managerBudgetDate', { date }),
    t('managerBudgetTotal', { total: fmtRupees(total) }),
  ];
  if (!groups.length) {
    const pipeline = items.reduce((sum, i) => sum + pipelineValue(i), 0);
    lines.push('', pipeline > 0
      ? t('managerAllOnOrder', { value: fmtRupees(pipeline) })
      : t('managerNothingToOrder'));
  }
  for (const g of groups) {
    lines.push('', t('managerLineHead', { line: g.line, value: fmtRupees(g.subtotal) }));
    g.list.forEach((i) => lines.push(t('managerCrispItem', {
      description: i.description,
      qty: orderQtyLabel(i, lang),
      value: estPriceOf(i) > 0 ? fmtRupees(orderValue(i)) : t('priceTBC'),
    })));
  }
  if (missing > 0) {
    lines.push('', t(missing === 1 ? 'managerMissingPriceOne' : 'managerMissingPrice', { count: missing }));
  }
  lines.push(t('managerDigestFooter'));
  return lines.join('\n');
}
