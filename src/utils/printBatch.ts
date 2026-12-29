import type { TrackingOrder } from '../types';

export interface PrintBatchItem {
  id: string;
  poNumber: string;
  soNumber: string;
  articleNo?: string | null;
  remaining: number;
  additional: boolean;
}
export interface PrintBatchResult {
  revision: number;
  completed: number;
  additional: number;
  outputPrs: number;
}
export const PRINT_BATCH_LIMIT = 50;

// Mirror the server's restrictions for the selection UI. The database remains authoritative.
export function assignedBatchItem(order: TrackingOrder, picId: string, group: string): PrintBatchItem | null {
  if (order.assignedPicId !== picId || order.printerGroup !== group ||
      order.csReady !== 'Y' || !['Antre', 'Proses Cetak'].includes(order.status) ||
      !(order.qtyPrs > order.printedPrs && order.printedPrs >= 0) ||
      (order.labelBreakdown ?? []).some(l => l.status === 'Not ready' &&
        (l.printerGroup !== group || Boolean(l.assignedPicId && l.assignedPicId !== picId)))) return null;
  return { id: order.id, poNumber: order.poNumber, soNumber: order.soNumber,
    articleNo: order.articleNo, remaining: order.qtyPrs - order.printedPrs, additional: false };
}

export function achievementPct(output: number, target: number): number {
  return target > 0 ? Math.round(output / target * 100) : 0;
}
