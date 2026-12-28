import type {
  TrackingOrder,
  DailyOutputRecord,
  MaterialStock,
  PicOperator,
  UploadHistoryItem,
} from '../types';
export type Kind = 'tracking' | 'daily' | 'weekly' | 'bundle';
export type Spare = { code: string; name: string; stockQty: number; unit: string };
export type Summary = {
  before: number;
  incoming: number;
  added: number;
  changed: number;
  same: number;
  missing: number;
  duplicates: number;
  drop: boolean;
};
export const wibDate = (d = new Date()) =>
  new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(d);
const norm = (v?: string) =>
  String(v ?? '')
    .trim()
    .toUpperCase();
export const orderKey = (o: TrackingOrder) => [o.poNumber, o.soNumber, o.articleNo].map(norm).join(' / ');
export const matKey = (m: MaterialStock) => norm(m.code) + ' / ' + m.printerGroup;
export const spareKey = (s: Spare) => norm(s.code) + ' / ' + norm(s.unit);
export const dateKey = (d: DailyOutputRecord) => d.isoDate;
function canonical(v: unknown): string {
  return JSON.stringify(v, (_, o) =>
    o && typeof o === 'object' && !Array.isArray(o)
      ? Object.fromEntries(
          Object.keys(o)
            .sort()
            .map((k) => [k, o[k]]),
        )
      : o,
  );
}
export function reconcile(old: TrackingOrder[], incoming: TrackingOrder[]) {
  const index = new Map(old.map((o) => [orderKey(o), o]));
  const ids = new Set(old.map((o) => o.id));
  return incoming.map((row) => {
    const prev = index.get(orderKey(row));
    if (!prev) {
      const id = ids.has(row.id) ? 'order-' + encodeURIComponent(orderKey(row)) : row.id;
      ids.add(id);
      return { ...row, id };
    }
    const labels = row.labelBreakdown.map((item) => {
      const last = prev.labelBreakdown.find(
        (l) =>
          l.category === item.category &&
          norm(l.itemCode) === norm(item.itemCode) &&
          l.printerGroup === item.printerGroup,
      );
      if (!last || item.status === 'NO NEED') return item;
      const keep =
        last.status === 'Printed' &&
        item.status === 'Not ready' &&
        last.qtyPrs === item.qtyPrs &&
        prev.qtyPrs === row.qtyPrs &&
        item.parityCode !== 'A' &&
        item.parityCode !== 'B' &&
        row.csReady === 'Y';
      return {
        ...item,
        assignedPicId: last.assignedPicId ?? item.assignedPicId,
        ...(keep
          ? { status: 'Printed' as const, printDate: last.printDate, parityCode: 'D' as const }
          : {}),
      };
    });
    const compatible =
      prev.qtyPrs === row.qtyPrs &&
      prev.labelBreakdown.length === labels.length &&
      labels.every((l) =>
        prev.labelBreakdown.some(
          (p) =>
            p.category === l.category &&
            norm(p.itemCode) === norm(l.itemCode) &&
            p.printerGroup === l.printerGroup &&
            p.qtyPrs === l.qtyPrs &&
            (p.status === 'NO NEED') === (l.status === 'NO NEED'),
        ),
      );
    const pending = labels.filter((l) => l.status === 'Not ready');
    const preserved = labels.some((l, i) => l.status !== row.labelBreakdown[i].status);
    const blocked = row.csReady === 'N' || labels.some((l) => l.parityCode === 'B' || l.parityCode === 'A');
    const progress = compatible && !blocked ? Math.max(row.printedPrs, prev.printedPrs) : row.printedPrs;
    const done =
      !blocked &&
      ((preserved && !pending.length) || (compatible && prev.status === 'Selesai' && !pending.length));
    const group = pending[0]?.printerGroup ?? row.printerGroup;
    return {
      ...row,
      id: prev.id,
      labelBreakdown: labels,
      printerGroup: group,
      assignedPicId:
        prev.printerGroup === group ? (prev.assignedPicId ?? row.assignedPicId) : row.assignedPicId,
      printedPrs: done ? row.qtyPrs : Math.min(progress, row.qtyPrs),
      status: done
        ? ('Selesai' as const)
        : !blocked && row.status === 'Antre' && (progress > 0 || preserved)
          ? ('Proses Cetak' as const)
          : row.status,
      labelType: !preserved
        ? row.labelType
        : pending.length
          ? 'Belum Print: ' +
            pending
              .slice(0, 3)
              .map((l) => l.category + ' ' + l.itemCode)
              .join(' · ')
          : blocked
            ? row.labelType
            : 'Label Lengkap',
    };
  });
}
export function orderSignature(o: TrackingOrder) {
  const {
    id,
    daysDelta,
    workingDaysDelta,
    referenceDateIso,
    urgency,
    deadlineLabelDate,
    priorityDate,
    poddDate,
    rawPoddDate,
    assignedPicId,
    labelBreakdown,
    ...fields
  } = o;
  return canonical({
    ...fields,
    poddDate: rawPoddDate ?? poddDate,
    labels: labelBreakdown.map(({ assignedPicId, rawStatus, ...l }) => l),
  });
}
export function compareRows<T>(
  before: T[],
  incoming: T[],
  key: (row: T) => string,
  signature: (row: T) => string = canonical,
) {
  const prior = new Map(before.map((r) => [key(r), r]));
  const seen = new Set<string>(),
    duplicates = new Set<string>();
  let added = 0,
    changed = 0,
    same = 0;
  for (const value of incoming) {
    const k = key(value);
    if (seen.has(k)) {
      duplicates.add(k);
      continue;
    }
    seen.add(k);
    const last = prior.get(k);
    if (!last) added++;
    else if (signature(last) === signature(value)) same++;
    else changed++;
  }
  const absent = [...prior.keys()].filter((k) => !seen.has(k));
  const summary: Summary = {
    before: before.length,
    incoming: incoming.length,
    added,
    changed,
    same,
    missing: absent.length,
    duplicates: duplicates.size,
    drop:
      before.length > 0 && (incoming.length < before.length * 0.9 || absent.length > before.length * 0.1),
  };
  return { summary, absent, duplicates: [...duplicates] };
}
export function mergeDays(old: DailyOutputRecord[], incoming: DailyOutputRecord[]) {
  const d = new Map(old.map((day) => [day.isoDate, day]));
  const seen = new Set<string>();
  for (const row of incoming) {
    const k = row.isoDate;
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(k) ||
      !Number.isFinite(Date.parse(k)) ||
      new Date(k).toISOString().slice(0, 10) !== k ||
      seen.has(k) ||
      !Number.isFinite(row.outputPrs) ||
      row.outputPrs < 0
    )
      throw Error('Periksa tanggal dan jumlah output ' + k);
    seen.add(k);
    const last = d.get(k);
    d.set(k, {
      ...row,
      lossReasonsByGroup: { ...last?.lossReasonsByGroup, ...row.lossReasonsByGroup },
      lossReasonsByPic: { ...last?.lossReasonsByPic, ...row.lossReasonsByPic },
    });
  }
  return [...d.values()].sort((a, b) => a.isoDate.localeCompare(b.isoDate));
}
export function reconcilePics(old: PicOperator[], incoming: PicOperator[]) {
  const ids = new Set(old.map((x) => x.id));
  const used = new Set<string>();
  const result = incoming.map((p) => {
    const matches = old.filter(
      (x) => !used.has(x.id) && norm(x.name) === norm(p.name) && x.primaryGroup === p.primaryGroup,
    );
    const match =
      matches.find((x) => x.machineCode === p.machineCode) ??
      (matches.length === 1 ? matches[0] : undefined);
    let id = match?.id ?? p.id;
    if (!match && ids.has(id))
      id = 'machine-' + encodeURIComponent([p.name, p.primaryGroup, p.machineCode].join('|'));
    if (used.has(id) || (!match && ids.has(id))) throw Error('PIC atau mesin duplikat: ' + p.name);
    used.add(id);
    return {
      ...p,
      id,
      todayOutputPrs: match?.todayOutputPrs ?? p.todayOutputPrs,
      efficiencyPct: match?.efficiencyPct ?? p.efficiencyPct,
    };
  });
  return [...result, ...old.filter((p) => !used.has(p.id))];
}
export function uploadKind(u: UploadHistoryItem): Kind {
  return (
    u.kind ??
    (u.id.startsWith('upl-daily-')
      ? 'daily'
      : u.id.startsWith('upl-mat-')
        ? 'weekly'
        : u.id.startsWith('upl-py-')
          ? 'bundle'
          : 'tracking')
  );
}
export function uploadDay(u: UploadHistoryItem) {
  if (u.reportDay) return u.reportDay;
  const m = u.uploadedAt.match(/^(\d+) (\w+) (\d{4})/);
  if (!m) return '';
  const month = 'Jan Feb Mar Apr Mei Jun Jul Agt Sep Okt Nov Des'.split(' ').indexOf(m[2]) + 1;
  return month ? m[3] + '-' + String(month).padStart(2, '0') + '-' + m[1].padStart(2, '0') : '';
}
export const weekStart = (day: string) => {
  const d = new Date(day + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
};
