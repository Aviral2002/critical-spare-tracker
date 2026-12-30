import type { Item, MaterialRequest, Status } from './types';
import { makeT, statusLabel, urgencyLabel, type Lang } from './i18n';

export const reorderPoint = (i: Item) => i.minQty + i.monthlyConsumption * i.leadMonths;
export const targetQty = (i: Item) => reorderPoint(i) + i.monthlyConsumption;
export const suggestedOrderQty = (i: Item) =>
  Math.ceil(Math.max(0, targetQty(i) - i.availQty - i.qtyOnOrder));

/** Whole sets to order (price is per set); = pieces when piecesPerSet=1. */
export const suggestedOrderSets = (i: Item) =>
  (i.piecesPerSet || 1) > 1
    ? Math.ceil(suggestedOrderQty(i) / i.piecesPerSet)
    : suggestedOrderQty(i);

/** Display number trimmed to at most 1 decimal (slow consumption). */
export const fmtQty = (n: number) =>
  Number.isInteger(n) ? String(n) : String(Math.round(n * 10) / 10);

/** Order qty for messages: '2 sets (8 pcs)' for set items, else pieces. */
export function orderQtyLabel(i: Item, lang: Lang = 'en'): string {
  const t = makeT(lang);
  const sets = suggestedOrderSets(i);
  return (i.piecesPerSet || 1) > 1
    ? t('orderSets', { sets, pcs: sets * i.piecesPerSet })
    : String(suggestedOrderQty(i));
}

export const coverDays = (i: Item): number | null =>
  i.monthlyConsumption > 0 ? Math.round((i.availQty / i.monthlyConsumption) * 30) : null;
export const orderValue = (i: Item) => suggestedOrderSets(i) * (i.estPrice || 0);
export const pipelineValue = (i: Item) =>
  ((i.piecesPerSet || 1) > 1 ? Math.ceil(i.qtyOnOrder / i.piecesPerSet) : i.qtyOnOrder)
  * (i.estPrice || 0);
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
    if (st !== 'OK' && suggestedOrderQty(i) > 0 && !(i.estPrice > 0)) missingPriceCount += 1;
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
  if (!flagged.length) lines.push('', t('digestAllOk'));
  const budget = budgetSummary(items);
  if (budget.totalOrderValue > 0) {
    lines.push('', t('digestBudget', {
      total: fmtRupees(budget.totalOrderValue),
      urgent: fmtRupees(budget.urgentValue),
      order: fmtRupees(budget.orderNowValue),
    }));
    if (budget.pipelineTotal > 0) lines.push(t('digestPipeline', { value: fmtRupees(budget.pipelineTotal) }));
  }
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

/** Short manager-facing summary: counts, budget, top urgent items. */
export function buildManagerSummary(items: Item[], lang: Lang = 'en'): string {
  const t = makeT(lang);
  const counts: Record<Status, number> = { OK: 0, 'ORDER NOW': 0, CRITICAL: 0, STOCKOUT: 0 };
  items.forEach((i) => { counts[statusOf(i)] += 1; });
  const budget = budgetSummary(items);
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const lines: string[] = [
    t('managerTitle'),
    t('managerCounts', { date, stockout: counts.STOCKOUT, critical: counts.CRITICAL, order: counts['ORDER NOW'], ok: counts.OK }),
  ];
  if (budget.totalOrderValue > 0) {
    lines.push(t('digestBudget', {
      total: fmtRupees(budget.totalOrderValue),
      urgent: fmtRupees(budget.urgentValue),
      order: fmtRupees(budget.orderNowValue),
    }));
  }
  if (budget.pipelineTotal > 0) lines.push(t('digestPipeline', { value: fmtRupees(budget.pipelineTotal) }));
  if (budget.missingPriceCount > 0) lines.push(t('digestMissingPrice', { count: budget.missingPriceCount }));
  const ageing = items.filter((i) => prAgeing(i, lang));
  if (ageing.length) lines.push(t('managerAgeing', { count: ageing.length }));
  const urgent = items
    .filter((i) => statusOf(i) === 'STOCKOUT' || statusOf(i) === 'CRITICAL')
    .sort((a, b) => STATUS_ORDER[statusOf(a)] - STATUS_ORDER[statusOf(b)])
    .slice(0, 5);
  if (urgent.length) {
    lines.push('', t('digestUrgentHead'));
    urgent.forEach((i) => lines.push(t('digestUrgentLine', {
      description: i.description, line: i.line, avail: i.availQty, min: i.minQty, qty: orderQtyLabel(i, lang),
    })));
  }
  lines.push('', t('digestFooter'));
  return lines.join('\n');
}

/**
 * Budget-first WhatsApp digest for the manager: total requirement up top,
 * then urgent items (cap 15), order-now grouped by line (cap 20),
 * by-line subtotals, missing-price note and named pipeline ageing.
 */
export function buildManagerBudgetDigest(items: Item[], lang: Lang = 'en'): string {
  const t = makeT(lang);
  const counts: Record<Status, number> = { OK: 0, 'ORDER NOW': 0, CRITICAL: 0, STOCKOUT: 0 };
  items.forEach((i) => { counts[statusOf(i)] += 1; });
  const budget = budgetSummary(items);
  const date = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  const lines: string[] = [
    t('managerBudgetTitle'),
    t('managerBudgetDate', { date }),
    t('managerBudgetStatus', {
      stockout: counts.STOCKOUT, critical: counts.CRITICAL,
      order: counts['ORDER NOW'], ok: counts.OK,
    }),
    '',
    t('managerBudgetTotal', { total: fmtRupees(budget.totalOrderValue) }),
    t('managerBudgetUrgent', { value: fmtRupees(budget.urgentValue) }),
    t('managerBudgetOrder', { value: fmtRupees(budget.orderNowValue) }),
    t('managerBudgetPipeline', { value: fmtRupees(budget.pipelineTotal) }),
  ];
  const valueOf = (i: Item) => (i.estPrice > 0 ? fmtRupees(orderValue(i)) : t('priceTBC'));
  const bySeverity = (a: Item, b: Item) =>
    STATUS_ORDER[statusOf(a)] - STATUS_ORDER[statusOf(b)]
    || a.availQty / Math.max(1, a.minQty) - b.availQty / Math.max(1, b.minQty);

  const urgent = items
    .filter((i) => statusOf(i) === 'STOCKOUT' || statusOf(i) === 'CRITICAL')
    .sort(bySeverity);
  if (urgent.length) {
    lines.push('', t('managerUrgentHead'));
    urgent.slice(0, 15).forEach((i) => lines.push(t('managerItemLine', {
      description: i.description, line: i.line, avail: i.availQty, min: i.minQty,
      qty: orderQtyLabel(i, lang), value: valueOf(i),
    })));
    if (urgent.length > 15) lines.push(t('managerMore', { count: urgent.length - 15 }));
  }

  const orderNow = items.filter((i) => statusOf(i) === 'ORDER NOW').sort(bySeverity);
  if (orderNow.length) {
    lines.push('', t('managerOrderHead'));
    const byLine = new Map<string, Item[]>();
    orderNow.forEach((i) => byLine.set(i.line, [...(byLine.get(i.line) ?? []), i]));
    let shown = 0;
    for (const [line, list] of [...byLine.entries()].sort()) {
      if (shown >= 20) break;
      lines.push(`*${line}*`);
      for (const i of list) {
        if (shown >= 20) break;
        lines.push(t('managerItemLineGrouped', {
          description: i.description, avail: i.availQty, min: i.minQty,
          qty: orderQtyLabel(i, lang), value: valueOf(i),
        }));
        shown += 1;
      }
    }
    if (orderNow.length > shown) lines.push(t('managerMore', { count: orderNow.length - shown }));
  }

  if (!urgent.length && !orderNow.length) lines.push('', t('managerNothingToOrder'));
  if (budget.byLine.length > 1) {
    lines.push('', t('managerByLine', {
      detail: budget.byLine.map(([l, v]) => `${l} ${fmtRupees(v)}`).join(' · '),
    }));
  }
  if (budget.missingPriceCount > 0) {
    lines.push(t('managerMissingPrice', { count: budget.missingPriceCount }));
  }
  const ageing = items.filter((i) => prAgeing(i, lang)).sort(bySeverity);
  if (ageing.length) {
    lines.push('', t('managerAgeingHead'));
    ageing.slice(0, 10).forEach((i) => lines.push(t('managerAgeingLine', {
      description: i.description, line: i.line, ageing: prAgeing(i, lang) ?? '',
    })));
    if (ageing.length > 10) lines.push(t('managerMore', { count: ageing.length - 10 }));
  }
  lines.push('', t('managerDigestFooter'));
  return lines.join('\n');
}
