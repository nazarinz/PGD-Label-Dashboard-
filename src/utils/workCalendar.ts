import { HolidayEntry } from '../types';

export const WORKING_DAYS_PER_WEEK = 5; // Senin - Jumat

const SHORT_DAY_NAMES_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'] as const;
const FULL_DAY_NAMES_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'] as const;
const SHORT_MONTHS_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agt', 'Sep', 'Okt', 'Nov', 'Des'] as const;

export const DEFAULT_INDONESIAN_HOLIDAYS: HolidayEntry[] = [
  // 2025
  { isoDate: '2025-01-01', label: 'Tahun Baru 2025 Masehi' },
  { isoDate: '2025-01-27', label: 'Isra Mikraj Nabi Muhammad SAW' },
  { isoDate: '2025-01-29', label: 'Tahun Baru Imlek 2576 Kongzili' },
  { isoDate: '2025-03-29', label: 'Hari Suci Nyepi 1947' },
  { isoDate: '2025-03-31', label: 'Idul Fitri 1446 H (Hari Pertama)' },
  { isoDate: '2025-04-01', label: 'Idul Fitri 1446 H (Hari Kedua)' },
  { isoDate: '2025-04-18', label: 'Wafat Yesus Kristus' },
  { isoDate: '2025-05-01', label: 'Hari Buruh Internasional' },
  { isoDate: '2025-05-12', label: 'Hari Raya Waisak 2569 BE' },
  { isoDate: '2025-05-29', label: 'Kenaikan Yesus Kristus' },
  { isoDate: '2025-06-01', label: 'Hari Lahir Pancasila' },
  { isoDate: '2025-06-06', label: 'Idul Adha 1446 H' },
  { isoDate: '2025-06-27', label: 'Tahun Baru Islam 1447 H' },
  { isoDate: '2025-08-17', label: 'Hari Kemerdekaan Republik Indonesia' },
  { isoDate: '2025-09-05', label: 'Maulid Nabi Muhammad SAW' },
  { isoDate: '2025-12-25', label: 'Hari Raya Natal' },
  // 2026
  { isoDate: '2026-01-01', label: 'Tahun Baru 2026 Masehi' },
  { isoDate: '2026-01-16', label: 'Isra Mikraj Nabi Muhammad SAW' },
  { isoDate: '2026-02-17', label: 'Tahun Baru Imlek 2577 Kongzili' },
  { isoDate: '2026-03-19', label: 'Hari Suci Nyepi 1948' },
  { isoDate: '2026-03-20', label: 'Idul Fitri 1447 H (Hari Pertama)' },
  { isoDate: '2026-03-21', label: 'Idul Fitri 1447 H (Hari Kedua)' },
  { isoDate: '2026-04-03', label: 'Wafat Yesus Kristus' },
  { isoDate: '2026-05-01', label: 'Hari Buruh Internasional' },
  { isoDate: '2026-05-14', label: 'Kenaikan Yesus Kristus' },
  { isoDate: '2026-05-27', label: 'Idul Adha 1447 H' },
  { isoDate: '2026-05-31', label: 'Hari Raya Waisak 2570 BE' },
  { isoDate: '2026-06-01', label: 'Hari Lahir Pancasila' },
  { isoDate: '2026-06-16', label: 'Tahun Baru Islam 1448 H' },
  { isoDate: '2026-08-17', label: 'Hari Kemerdekaan Republik Indonesia' },
  { isoDate: '2026-08-25', label: 'Maulid Nabi Muhammad SAW' },
  { isoDate: '2026-12-25', label: 'Hari Raya Natal' },
  // 2027
  { isoDate: '2027-01-01', label: 'Tahun Baru 2027 Masehi' },
  { isoDate: '2027-01-05', label: 'Isra Mikraj Nabi Muhammad SAW' },
  { isoDate: '2027-02-06', label: 'Tahun Baru Imlek 2578 Kongzili' },
  { isoDate: '2027-03-09', label: 'Idul Fitri 1448 H (Hari Pertama)' },
  { isoDate: '2027-03-10', label: 'Idul Fitri 1448 H (Hari Kedua)' },
  { isoDate: '2027-03-19', label: 'Hari Suci Nyepi 1949' },
  { isoDate: '2027-03-26', label: 'Wafat Yesus Kristus' },
  { isoDate: '2027-05-01', label: 'Hari Buruh Internasional' },
  { isoDate: '2027-05-06', label: 'Kenaikan Yesus Kristus' },
  { isoDate: '2027-05-16', label: 'Idul Adha 1448 H' },
  { isoDate: '2027-05-20', label: 'Hari Raya Waisak 2571 BE' },
  { isoDate: '2027-06-01', label: 'Hari Lahir Pancasila' },
  { isoDate: '2027-06-06', label: 'Tahun Baru Islam 1449 H' },
  { isoDate: '2027-08-15', label: 'Maulid Nabi Muhammad SAW' },
  { isoDate: '2027-08-17', label: 'Hari Kemerdekaan Republik Indonesia' },
  { isoDate: '2027-12-25', label: 'Hari Raya Natal' },
];

export function isValidIsoDate(isoDate: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(isoDate);
}

export function getLocalTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addCalendarDaysIso(isoDate: string, days: number): string {
  if (!isValidIsoDate(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function getIsoWeekday(isoDate: string): number {
  if (!isValidIsoDate(isoDate)) return 1;
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun .. 6=Sat
}

export function getIndonesianDayShortName(isoDate: string): string {
  if (!isValidIsoDate(isoDate)) return '-';
  return SHORT_DAY_NAMES_ID[getIsoWeekday(isoDate)] ?? '-';
}

export function getIndonesianDayFullName(isoDate: string): string {
  if (!isValidIsoDate(isoDate)) return '-';
  return FULL_DAY_NAMES_ID[getIsoWeekday(isoDate)] ?? '-';
}

export function formatIndonesianDateShort(isoDate: string, includeYear = false): string {
  if (!isValidIsoDate(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dd = String(d).padStart(2, '0');
  const mmm = SHORT_MONTHS_ID[m - 1] ?? 'Des';
  return includeYear ? `${dd} ${mmm} ${y}` : `${dd} ${mmm}`;
}

export function isWeekendIso(isoDate: string): boolean {
  const dow = getIsoWeekday(isoDate);
  return dow === 0 || dow === 6;
}

export function isWorkDay(isoDate: string, holidayIsoSet: Set<string>): boolean {
  if (!isValidIsoDate(isoDate)) return false;
  return !isWeekendIso(isoDate) && !holidayIsoSet.has(isoDate);
}

export function describeCalendarDay(
  isoDate: string,
  holidays: HolidayEntry[]
): {
  isWorkday: boolean;
  kind: 'workday' | 'weekend' | 'holiday';
  reason: string;
} {
  const match = holidays.find((h) => h.isoDate === isoDate);
  if (match) {
    return {
      isWorkday: false,
      kind: 'holiday',
      reason: `Tanggal Merah: ${match.label}`,
    };
  }
  const dow = getIsoWeekday(isoDate);
  if (dow === 0 || dow === 6) {
    return {
      isWorkday: false,
      kind: 'weekend',
      reason: dow === 6 ? 'Libur Akhir Pekan (Sabtu)' : 'Libur Akhir Pekan (Minggu)',
    };
  }
  return {
    isWorkday: true,
    kind: 'workday',
    reason: 'Hari Kerja (Sen–Jum)',
  };
}

export function addWorkDays(
  isoDate: string,
  workingDays: number,
  holidayIsoSet: Set<string>
): string {
  if (!isValidIsoDate(isoDate) || workingDays === 0) return isoDate;
  let curr = isoDate;
  let remaining = workingDays;
  const step = workingDays > 0 ? 1 : -1;
  let guard = 0;
  while (remaining !== 0 && guard < 2000) {
    curr = addCalendarDaysIso(curr, step);
    if (isWorkDay(curr, holidayIsoSet)) {
      remaining -= step;
    }
    guard += 1;
  }
  return curr;
}

/**
 * Counts signed working days from referenceIso -> targetIso (excluding Saturday, Sunday, and holidays).
 * Same day = 0; next working day = +1; previous working day = -1.
 */
export function countWorkingDaysDiff(
  targetIso: string,
  referenceIso: string,
  holidayIsoSet: Set<string>
): number {
  if (!isValidIsoDate(targetIso) || !isValidIsoDate(referenceIso)) return 0;
  if (targetIso === referenceIso) return 0;

  const forward = targetIso > referenceIso;
  const start = forward ? referenceIso : targetIso;
  const end = forward ? targetIso : referenceIso;

  let curr = start;
  let count = 0;
  let guard = 0;
  while (curr < end && guard < 2000) {
    curr = addCalendarDaysIso(curr, 1);
    if (isWorkDay(curr, holidayIsoSet)) {
      count += 1;
    }
    guard += 1;
  }
  return forward ? count : -count;
}

export function estimateClearanceCalendarDate(
  fromIso: string,
  queueWorkingDays: number,
  holidayIsoSet: Set<string>
): {
  finishIso: string;
  finishLabel: string;
  skippedHolidays: number;
  skippedWeekends: number;
} {
  if (!isValidIsoDate(fromIso) || queueWorkingDays <= 0) {
    return {
      finishIso: fromIso,
      finishLabel: formatIndonesianDateShort(fromIso),
      skippedHolidays: 0,
      skippedWeekends: 0,
    };
  }

  let curr = fromIso;
  let rem = queueWorkingDays;
  let skippedHolidays = 0;
  let skippedWeekends = 0;
  let guard = 0;

  while (rem > 0 && guard < 2000) {
    curr = addCalendarDaysIso(curr, 1);
    if (isWeekendIso(curr)) {
      skippedWeekends += 1;
    } else if (holidayIsoSet.has(curr)) {
      skippedHolidays += 1;
    } else {
      rem -= 1;
    }
    guard += 1;
  }

  const dayShort = getIndonesianDayShortName(curr);
  return {
    finishIso: curr,
    finishLabel: `${dayShort}, ${formatIndonesianDateShort(curr)}`,
    skippedHolidays,
    skippedWeekends,
  };
}
