import type { PrinterGroupSummary, TrackingOrder } from '../types';
import { addWorkDays, isValidIsoDate } from './workCalendar';

export function isSupplierShoebox(code: string) {
  return /^(?:ABSBOXCP|ABSBOOSL|ABSBOSL|CP$|BOOSL$)/i.test(code.trim());
}

export function excludeKnownSupplierLabels(order: TrackingOrder): TrackingOrder {
  const components = order.labelBreakdown ?? [];
  const labelBreakdown = components.filter((label) =>
    !(label.category === 'Shoebox label' && isSupplierShoebox(label.itemCode))
    && !(order.poNumber === '0903084720' && order.soNumber === '10199626'
      && label.category === 'Special label' && label.itemCode.trim().toUpperCase() === 'MCL'),
  );
  if (labelBreakdown.length === components.length) return order;
  const remaining = labelBreakdown.filter((label) => label.status === 'Not ready');
  const waiting = labelBreakdown.filter((label) => label.parityCode === 'B');
  const pending = remaining.length || waiting.length;
  return {
    ...order, labelBreakdown,
    labelType: remaining.length ? `Belum Print: ${remaining.slice(0, 3).map((label) => `${label.category} ${label.itemCode}`).join(' · ')}`
      : waiting.length ? `Menunggu: ${waiting.slice(0, 2).map((label) => label.itemCode).join(' · ')}` : 'Label Lengkap',
    printerGroup: remaining[0]?.printerGroup ?? waiting[0]?.printerGroup ?? order.printerGroup,
    printedPrs: pending ? Math.min(order.printedPrs, order.qtyPrs) : order.qtyPrs,
    status: pending ? order.status : 'Selesai',
  };
}

export function estimatePoddQueueRisk(
  orders: TrackingOrder[], groups: PrinterGroupSummary[], today: string, holidays: Set<string>,
) {
  const scheduled = orders.flatMap((order) => {
    const podd = order.rawPoddDate ?? order.poddDate;
    if (order.status === 'Selesai' || !isValidIsoDate(podd)) return [];
    const deadline = addWorkDays(podd, -7, holidays);
    return order.labelBreakdown.filter((label) => label.status === 'Not ready' && label.parityCode !== 'A'
      && label.parityCode !== 'B' && label.qtyPrs > 0)
      .map((label) => ({
        group: label.printerGroup, po: order.poNumber, deadline,
        qty: Math.min(label.qtyPrs, Math.max(0, order.qtyPrs - order.printedPrs)),
      }))
      .filter(({ qty }) => qty > 0);
  }).sort((a, b) => a.deadline.localeCompare(b.deadline));
  return new Map(groups.map((group) => {
    let queued = 0;
    const atRisk = new Set<string>();
    const completionDates = new Map<number, string>();
    for (const job of scheduled) {
      if (job.group !== group.id) continue;
      queued += job.qty;
      if (group.dailyCapacityPrs <= 0 || group.machinesActive <= 0) {
        atRisk.add(job.po);
        continue;
      }
      const days = Math.ceil(queued / group.dailyCapacityPrs);
      let finish = completionDates.get(days);
      if (!finish) {
        finish = addWorkDays(today, days, holidays);
        completionDates.set(days, finish);
      }
      if (finish > job.deadline) atRisk.add(job.po);
    }
    return [group.id, atRisk.size] as const;
  }));
}
