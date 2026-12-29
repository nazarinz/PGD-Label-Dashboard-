import type { DailyOutputRecord, PrinterGroupId } from '../types';
import { DAILY_CAPACITY_TARGET_PRS } from '../data/initialData';
import { pendingDashboardPrint } from './importPolicy';

export function recordOutput(days: DailyOutputRecord[], isoDate: string, group: PrinterGroupId,
  qty: number, pic?: string | null, downtime = 0, note = ''): DailyOutputRecord[] {
  if (qty === 0) return days;
  if (!Number.isSafeInteger(qty) || qty < 0 || !Number.isSafeInteger(downtime) || downtime < 0)
    throw Error('Periksa jumlah output dan downtime.');
  const existing = days.find(d => d.isoDate === isoDate);
  const day: DailyOutputRecord = existing ?? {
    isoDate, dateLabel: new Intl.DateTimeFormat('id-ID', {day:'2-digit',month:'short',timeZone:'Asia/Jakarta'}).format(new Date(isoDate)),
    outputPrs:0, targetPrs:DAILY_CAPACITY_TARGET_PRS, isPartial:true, downtimeMinutes:0, note:'',
    byGroup:{ ADTP:0, RFID:0, 'Snap 500':0, 'Snap 700':0 }, byPic:{},
    lossReasonsByGroup:{}, lossReasonsByPic:{},
  };
  const pending = pendingDashboardPrint(day) ?? {outputPrs:0,byPic:{},byGroup:{}};
  const credit = (values: Record<string,number> = {}) => pic
    ? {...values,[pic]:(values[pic] ?? 0)+qty} : values;
  const updated = {...day, outputPrs:day.outputPrs+qty,
    downtimeMinutes:(day.downtimeMinutes ?? 0)+downtime,
    note:[day.note,note.trim()].filter(Boolean).join('; '),
    byGroup:{...day.byGroup,[group]:(day.byGroup[group] ?? 0)+qty}, byPic:credit(day.byPic),
    dashboardPrint:{outputPrs:pending.outputPrs+qty,byPic:credit(pending.byPic),
      byGroup:{...pending.byGroup,[group]:(pending.byGroup[group] ?? 0)+qty}},
  };
  return existing ? days.map(d=>d===existing ? updated : d)
    : [...days,updated].sort((a,b)=>a.isoDate.localeCompare(b.isoDate));
}
