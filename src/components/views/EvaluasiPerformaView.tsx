import React, { useMemo, useState } from 'react';
import { DAILY_CAPACITY_TARGET_PRS, useControlSystem } from '../../context/ControlSystemContext';
import { formatIndonesianNumber } from '../../data/initialData';
import { DailyOutputRecord, PrinterGroupId } from '../../types';
import {
  formatIndonesianDateShort,
  getIndonesianDayShortName,
  isWorkDay,
} from '../../utils/workCalendar';

const COMMON_LOSS_PRESETS = [
  'Internet Issue / PCMate Issue',
  'Loading Material',
  'Audit by CO',
  'Ganti Roll Ribbon Resin',
  'Maintenance Head Cetak',
  'Kalibrasi Sensor RFID',
  'Menunggu Approval CS = Y',
];

const GROUP_TEXT_COLOR: Record<PrinterGroupId, string> = {
  ADTP: 'text-group-adtp',
  'Snap 700': 'text-group-snap700',
  'Snap 500': 'text-group-snap500',
  RFID: 'text-group-rfid',
};

interface PairedDayPoint {
  dayIndex: number;
  dayName: string;
  currentDate: string;
  prevDate: string;
  isoDate: string;
  currentVal: number;
  prevVal: number;
  targetVal: number;
  isPartial?: boolean;
  lossReason?: string;
  currentNote: string;
  prevNote: string;
  currentDowntime: number;
  prevDowntime: number;
  currentRecord: DailyOutputRecord;
  prevRecord: DailyOutputRecord;
}

function formatCompactPrs(val: number): string {
  if (val === 0) return '0';
  if (val >= 1000) {
    const rb = val / 1000;
    return `${rb % 1 === 0 ? rb.toFixed(0) : rb.toFixed(1).replace('.', ',')} rb`;
  }
  return formatIndonesianNumber(val);
}

function calcDeltaPct(current: number, prev: number): number {
  if (prev <= 0) return 0;
  return Number((((current - prev) / prev) * 100).toFixed(1));
}

function computeNiceScale(rawMax: number): { max: number; ticks: number[] } {
  const candidates = [5000, 10000, 15000, 20000, 25000, 30000, 40000, 50000, 75000, 80000, 100000, 125000];
  const target = Math.max(10000, rawMax);
  const step = candidates.find((s) => s * 4 >= target) ?? Math.ceil(target / 4 / 10000) * 10000;
  return {
    max: step * 4,
    ticks: [step * 4, step * 3, step * 2, step, 0],
  };
}

interface VerticalComparisonChartProps {
  points: PairedDayPoint[];
  targetVal: number;
  barColorClass: string;
  heightClass?: string;
  selectedDayIdx?: number | null;
  onSelectDay?: (dayIdx: number) => void;
  compact?: boolean;
}

function VerticalComparisonChart({
  points,
  targetVal,
  barColorClass,
  heightClass = 'h-48',
  selectedDayIdx = null,
  onSelectDay,
  compact = false,
}: VerticalComparisonChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  const { max: yMax, ticks } = useMemo(() => {
    const rawMax = Math.max(
      targetVal * 1.08,
      ...points.flatMap((p) => [p.currentVal, p.prevVal])
    );
    return computeNiceScale(rawMax);
  }, [points, targetVal]);

  const targetBottomPct = Math.min(98, Math.max(0, (targetVal / yMax) * 100));
  const activeIdx = hoveredIdx ?? selectedDayIdx;
  const activePoint = activeIdx !== null ? points[activeIdx] : null;

  return (
    <div className="flex flex-col gap-2">
      {/* Hover/Active readout strip */}
      {!compact && (
        <div className="min-h-[20px] flex flex-wrap items-center justify-between gap-2 text-[11.5px] font-mono-num">
          {activePoint ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 tabular-nums">
              <span className="font-semibold text-light-on-surface">
                {activePoint.dayName} ({activePoint.currentDate} vs {activePoint.prevDate}):
              </span>
              <span className="text-light-on-surface">
                Minggu Ini <strong className="text-brand-teal">{formatIndonesianNumber(activePoint.currentVal)} prs</strong>
                {activePoint.isPartial ? ' (berjalan)' : ''}
              </span>
              <span className="text-light-on-surface-variant">
                Minggu Lalu {formatIndonesianNumber(activePoint.prevVal)} prs
              </span>
              {(() => {
                const d = calcDeltaPct(activePoint.currentVal, activePoint.prevVal);
                return (
                  <span className={`font-semibold ${d >= 0 ? 'text-status-safe' : 'text-status-warning'}`}>
                    {d >= 0 ? `+${d}%` : `${d}%`}
                  </span>
                );
              })()}
              {activePoint.lossReason && (
                <span className="text-status-warning font-medium">
                  · Loss: {activePoint.lossReason}
                </span>
              )}
            </div>
          ) : (
            <span className="text-light-on-surface-variant">
              Klik atau arahkan kursor ke batang grafik untuk melihat detail harian &amp; catatan loss
            </span>
          )}
        </div>
      )}

      {/* Chart Area */}
      <div className="flex gap-1.5">
        {!compact && (
          <div
            className={`${heightClass} flex flex-col justify-between items-end pr-1.5 text-[10px] font-mono-num text-light-on-surface-variant/75 tabular-nums select-none shrink-0 w-11`}
          >
            {ticks.map((tick) => (
              <span key={tick} className="leading-none -translate-y-1/2 first:translate-y-0 last:translate-y-0">
                {formatCompactPrs(tick)}
              </span>
            ))}
          </div>
        )}

        <div className="flex-1 flex flex-col">
          <div
            className={`relative ${heightClass} border-l border-b border-light-outline-variant flex items-end justify-between gap-1 sm:gap-1.5 px-1 sm:px-1.5`}
          >
            {ticks.slice(0, -1).map((tick) => {
              const bottomPct = (tick / yMax) * 100;
              return (
                <div
                  key={tick}
                  aria-hidden="true"
                  className="absolute left-0 right-0 border-t border-light-on-surface/5 pointer-events-none"
                  style={{ bottom: `${bottomPct}%` }}
                />
              );
            })}

            <div
              aria-hidden="true"
              className="absolute left-0 right-0 border-t border-dashed border-light-on-surface-variant/70 pointer-events-none z-10"
              style={{ bottom: `${targetBottomPct}%` }}
            >
              {!compact && (
                <span className="absolute right-1 -top-4 bg-light-surface-container-lowest px-1 font-mono-num text-[9.5px] text-light-on-surface-variant tabular-nums">
                  Target {formatCompactPrs(targetVal)}
                </span>
              )}
            </div>

            {points.map((pt) => {
              const currHeightPct = Math.max(3, Math.min(100, (pt.currentVal / yMax) * 100));
              const prevHeightPct = Math.max(3, Math.min(100, (pt.prevVal / yMax) * 100));
              const isSelected = selectedDayIdx === pt.dayIndex;
              const isHovered = hoveredIdx === pt.dayIndex;

              return (
                <button
                  key={pt.currentDate}
                  type="button"
                  onMouseEnter={() => setHoveredIdx(pt.dayIndex)}
                  onMouseLeave={() => setHoveredIdx(null)}
                  onFocus={() => setHoveredIdx(pt.dayIndex)}
                  onBlur={() => setHoveredIdx(null)}
                  onClick={() => onSelectDay?.(pt.dayIndex)}
                  aria-label={`${pt.dayName} ${pt.currentDate}: ${formatIndonesianNumber(pt.currentVal)} prs vs ${pt.prevDate}: ${formatIndonesianNumber(pt.prevVal)} prs${pt.lossReason ? `. Loss: ${pt.lossReason}` : ''}`}
                  className={`relative z-20 flex-1 h-full flex items-end justify-center gap-0.5 sm:gap-1 rounded-t px-0.5 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal ${
                    isSelected
                      ? 'bg-brand-teal/12'
                      : isHovered
                      ? 'bg-light-surface-container-low'
                      : ''
                  }`}
                >
                  {pt.lossReason && (
                    <span
                      title={`Loss: ${pt.lossReason}`}
                      className="absolute top-1 left-1/2 -translate-x-1/2 font-mono-num text-[10px] font-bold leading-none text-status-warning"
                    >
                      !
                    </span>
                  )}
                  <div
                    className={`w-full ${compact ? 'max-w-[10px]' : 'max-w-[16px]'} rounded-t-xs transition-opacity ${barColorClass} ${
                      pt.isPartial ? 'opacity-65' : ''
                    }`}
                    style={{ height: `${currHeightPct}%` }}
                  />
                  <div
                    className="w-full max-w-[16px] rounded-t-xs bg-light-outline/60"
                    style={{ height: `${prevHeightPct}%` }}
                  />
                </button>
              );
            })}
          </div>

          {/* X-Axis Day Labels */}
          <div className="flex items-start justify-between gap-1 sm:gap-1.5 px-1 sm:px-1.5 pt-1.5">
            {points.map((pt) => {
              const isSelected = selectedDayIdx === pt.dayIndex;
              return (
                <div
                  key={pt.currentDate}
                  className={`flex-1 text-center leading-tight font-mono-num ${
                    isSelected ? 'text-brand-teal font-bold' : 'text-light-on-surface-variant'
                  }`}
                >
                  <div className="text-[10px]">{pt.dayName}</div>
                  {!compact && (
                    <div className="text-[9.5px] tabular-nums opacity-85">
                      {`${pt.currentDate.slice(0, 2)}/${pt.prevDate.slice(0, 2)}`}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

export function EvaluasiPerformaView() {
  const {
    dailyOutputs,
    pics,
    printerGroups,
    holidayIsoSet,
    workingDaysPerWeek,
    updateDailyLossReason,
    setActiveSection,
  } = useControlSystem();

  const [displayMode, setDisplayMode] = useState<'both' | 'chart' | 'table'>('both');
  const [sectionTab, setSectionTab] = useState<'semua' | 'printer' | 'pic'>('semua');
  const [heroDimension, setHeroDimension] = useState<'total' | 'printer' | 'pic'>('total');
  const [selectedPrinter, setSelectedPrinter] = useState<PrinterGroupId>('ADTP');
  const [selectedPicId, setSelectedPicId] = useState<string>(pics[0]?.id ?? '');
  const [picGroupFilter, setPicGroupFilter] = useState<'Semua' | PrinterGroupId>('Semua');
  const [selectedDayIdx, setSelectedDayIdx] = useState<number>(0);

  const [editingPicId, setEditingPicId] = useState<string | null>(null);
  const [reasonDraft, setReasonDraft] = useState<string>('');

  const { standardWorkdays, nonWorkdays } = useMemo(() => {
    const workdays: DailyOutputRecord[] = [];
    const nonWork: DailyOutputRecord[] = [];
    for (const rec of dailyOutputs) {
      if (isWorkDay(rec.isoDate, holidayIsoSet)) {
        workdays.push(rec);
      } else {
        nonWork.push(rec);
      }
    }
    return {
      standardWorkdays: workdays.length > 0 ? workdays : dailyOutputs,
      nonWorkdays: workdays.length > 0 ? nonWork : [],
    };
  }, [dailyOutputs, holidayIsoSet]);

  const currWeek = useMemo(
    () => standardWorkdays.slice(-workingDaysPerWeek),
    [standardWorkdays, workingDaysPerWeek]
  );
  const prevWeek = useMemo(
    () =>
      standardWorkdays.length > workingDaysPerWeek
        ? standardWorkdays.slice(
            Math.max(0, standardWorkdays.length - workingDaysPerWeek * 2),
            standardWorkdays.length - workingDaysPerWeek
          )
        : [],
    [standardWorkdays, workingDaysPerWeek]
  );

  const currRangeLabel =
    currWeek.length > 0 ? `${currWeek[0].dateLabel}–${currWeek[currWeek.length - 1].dateLabel}` : '-';
  const prevRangeLabel =
    prevWeek.length > 0 ? `${prevWeek[0].dateLabel}–${prevWeek[prevWeek.length - 1].dateLabel}` : '-';

  const getPicValue = (rec: DailyOutputRecord, picId: string): number => {
    const map = rec.byPic ?? {};
    return map[picId] ?? 0;
  };

  const getGroupLossReason = (rec: DailyOutputRecord, grpId: PrinterGroupId): string => {
    const map = rec.lossReasonsByGroup ?? {};
    return map[grpId] ?? '';
  };

  const getPicLossReason = (rec: DailyOutputRecord, picId: string): string => {
    const map = rec.lossReasonsByPic ?? {};
    return map[picId] ?? '';
  };

  const summarizeDayReasons = (rec: DailyOutputRecord): string => {
    const map = rec.lossReasonsByGroup ?? {};
    const entries = Object.entries(map).filter(([, val]) => Boolean(val));
    if (entries.length === 0) return '';
    return entries.map(([grp, val]) => `${grp}: ${val}`).join(' · ');
  };

  const currTotalWeek = currWeek.reduce((acc, d) => acc + d.outputPrs, 0);
  const prevTotalWeek = prevWeek.reduce((acc, d) => acc + d.outputPrs, 0);
  const weekDeltaPct = calcDeltaPct(currTotalWeek, prevTotalWeek);

  const currFullDays = currWeek.filter((d) => !d.isPartial);
  const prevFullDays = prevWeek.filter((d) => !d.isPartial);
  const currFullAvg = Math.round(
    currFullDays.reduce((acc, d) => acc + d.outputPrs, 0) / Math.max(1, currFullDays.length)
  );
  const prevFullAvg = Math.round(
    prevFullDays.reduce((acc, d) => acc + d.outputPrs, 0) / Math.max(1, prevFullDays.length)
  );
  const avgDeltaPct = calcDeltaPct(currFullAvg, prevFullAvg);

  const currDowntime = currWeek.reduce((acc, d) => acc + d.downtimeMinutes, 0);
  const prevDowntime = prevWeek.reduce((acc, d) => acc + d.downtimeMinutes, 0);

  const avgPicEfficiency = Math.round(
    pics.reduce((acc, p) => acc + p.efficiencyPct, 0) / Math.max(1, pics.length)
  );

  const heroTarget = useMemo(() => {
    if (heroDimension === 'printer') {
      return printerGroups.find((g) => g.id === selectedPrinter)?.dailyCapacityPrs ?? DAILY_CAPACITY_TARGET_PRS;
    }
    if (heroDimension === 'pic') {
      return pics.find((p) => p.id === selectedPicId)?.dailyTargetPrs ?? 40000;
    }
    return DAILY_CAPACITY_TARGET_PRS;
  }, [heroDimension, selectedPrinter, selectedPicId, printerGroups, pics]);

  const heroPoints: PairedDayPoint[] = useMemo(() => {
    return currWeek.map((curr, i) => {
      const prev = prevWeek[i];
      let currentVal = curr.outputPrs;
      let prevVal = prev?.outputPrs ?? 0;
      let lossReason = summarizeDayReasons(curr);

      if (heroDimension === 'printer') {
        currentVal = curr.byGroup[selectedPrinter] ?? 0;
        prevVal = prev?.byGroup[selectedPrinter] ?? 0;
        lossReason = getGroupLossReason(curr, selectedPrinter);
      } else if (heroDimension === 'pic') {
        currentVal = getPicValue(curr, selectedPicId);
        prevVal = prev ? getPicValue(prev, selectedPicId) : 0;
        lossReason = getPicLossReason(curr, selectedPicId);
      }

      return {
        dayIndex: i,
        dayName: getIndonesianDayShortName(curr.isoDate),
        currentDate: curr.dateLabel,
        prevDate: prev?.dateLabel ?? '-',
        isoDate: curr.isoDate,
        currentVal,
        prevVal,
        targetVal: heroTarget,
        isPartial: curr.isPartial,
        lossReason: lossReason || undefined,
        currentNote: curr.note,
        prevNote: prev?.note ?? '',
        currentDowntime: curr.downtimeMinutes,
        prevDowntime: prev?.downtimeMinutes ?? 0,
        currentRecord: curr,
        prevRecord: prev,
      };
    });
  }, [currWeek, prevWeek, heroDimension, selectedPrinter, selectedPicId, heroTarget]);

  const activeDayDetail = heroPoints[selectedDayIdx] ?? heroPoints[heroPoints.length - 1];

  const heroBarColorClass = useMemo(() => {
    if (heroDimension === 'printer') {
      return printerGroups.find((g) => g.id === selectedPrinter)?.colorClass ?? 'bg-brand-teal';
    }
    if (heroDimension === 'pic') {
      const picGroup = pics.find((p) => p.id === selectedPicId)?.primaryGroup;
      return printerGroups.find((g) => g.id === picGroup)?.colorClass ?? 'bg-brand-teal';
    }
    return 'bg-brand-teal';
  }, [heroDimension, selectedPrinter, selectedPicId, printerGroups, pics]);

  const filteredPics = pics.filter(
    (p) => picGroupFilter === 'Semua' || p.primaryGroup === picGroupFilter
  );

  const showCharts = displayMode === 'both' || displayMode === 'chart';
  const showTables = displayMode === 'both' || displayMode === 'table';

  const openPicReasonEditor = (picId: string, existingReason: string) => {
    setEditingPicId(picId);
    setReasonDraft(existingReason);
  };

  const handleSavePicReason = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPicId || !activeDayDetail) return;
    updateDailyLossReason(activeDayDetail.isoDate, 'pic', editingPicId, reasonDraft);
    setEditingPicId(null);
    setReasonDraft('');
  };

  if (dailyOutputs.length === 0 || !activeDayDetail) {
    return (
      <div className="flex flex-col gap-5">
        <header className="border-b border-light-outline-variant pb-3.5">
          <h1 className="font-headline text-headline-lg text-light-on-surface">Evaluasi Performa</h1>
          <p className="font-body text-body-sm text-light-on-surface-variant mt-0.5">
            Perbandingan output harian serta catatan loss per grup printer dan PIC
          </p>
        </header>
        <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-8 text-center flex flex-col items-center gap-3">
          <h2 className="font-headline text-headline-md text-light-on-surface">Belum ada data output harian</h2>
          <p className="font-body text-body-sm text-light-on-surface-variant max-w-md">
            Silakan unggah laporan Daily Output atau file JSON hasil Python ETL pada menu Update Data untuk melihat evaluasi performa per grup printer dan PIC.
          </p>
          <button
            type="button"
            onClick={() => setActiveSection('data-update')}
            className="mt-1 px-4 py-2 rounded bg-brand-teal text-on-brand-teal font-label text-label-lg hover:opacity-90"
          >
            Buka Menu Update Data
          </button>
        </section>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Header & Controls */}
      <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-gutter-md border-b border-light-outline-variant pb-3.5">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">Evaluasi Performa</h1>
          <p className="font-body text-body-sm text-light-on-surface-variant mt-0.5">
            Perbandingan output harian ({currRangeLabel}{prevWeek.length > 0 ? ` vs ${prevRangeLabel}` : ''}) serta catatan loss per grup printer dan PIC
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            role="group"
            aria-label="Mode tampilan chart atau tabel"
            className="inline-flex rounded-md border border-light-outline-variant p-0.5 bg-light-surface-container-lowest shrink-0"
          >
            {(
              [
                { id: 'both', label: 'Chart & Tabel' },
                { id: 'chart', label: 'Bar Chart' },
                { id: 'table', label: 'Tabel' },
              ] as const
            ).map((mode) => (
              <button
                key={mode.id}
                type="button"
                onClick={() => setDisplayMode(mode.id)}
                className={`px-3 py-1.5 rounded-sm font-label text-[11.5px] whitespace-nowrap transition-colors ${
                  displayMode === mode.id
                    ? 'bg-light-surface-container-low text-light-on-surface font-semibold'
                    : 'text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                {mode.label}
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="Filter kategori evaluasi"
            className="inline-flex rounded-md border border-light-outline-variant p-0.5 bg-light-surface-container-lowest shrink-0"
          >
            {(
              [
                { id: 'semua', label: 'Semua' },
                { id: 'printer', label: 'Per Printer' },
                { id: 'pic', label: 'Per PIC' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSectionTab(tab.id)}
                className={`px-3 py-1.5 rounded-sm font-label text-[11.5px] whitespace-nowrap transition-colors ${
                  sectionTab === tab.id
                    ? 'bg-light-surface-container-low text-light-on-surface font-semibold'
                    : 'text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Weekly Comparison KPI Cards (Uniform Hairline Border, Zero Accent Stripes) */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md px-4 py-3.5 flex flex-col justify-between gap-1">
          <p className="font-label text-label-sm text-light-on-surface-variant">
            Output Minggu Ini
          </p>
          <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums">
            {formatIndonesianNumber(currTotalWeek)}{' '}
            <span className="text-[13px] font-normal text-light-on-surface-variant">prs</span>
          </p>
          <p className="font-mono-num text-[11px] text-light-on-surface-variant tabular-nums">
            vs {formatIndonesianNumber(prevTotalWeek)} prs (
            <span className={weekDeltaPct >= 0 ? 'text-status-safe font-semibold' : 'text-status-warning font-semibold'}>
              {weekDeltaPct >= 0 ? `+${weekDeltaPct}%` : `${weekDeltaPct}%`}
            </span>
            )
          </p>
        </article>

        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md px-4 py-3.5 flex flex-col justify-between gap-1">
          <p className="font-label text-label-sm text-light-on-surface-variant">
            Rata-rata Harian
          </p>
          <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums">
            {formatIndonesianNumber(currFullAvg)}{' '}
            <span className="text-[13px] font-normal text-light-on-surface-variant">prs</span>
          </p>
          <p className="font-mono-num text-[11px] text-light-on-surface-variant tabular-nums">
            Minggu lalu {formatIndonesianNumber(prevFullAvg)} (
            <span className={avgDeltaPct >= 0 ? 'text-status-safe font-semibold' : 'text-status-warning font-semibold'}>
              {avgDeltaPct >= 0 ? `+${avgDeltaPct}%` : `${avgDeltaPct}%`}
            </span>
            )
          </p>
        </article>

        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md px-4 py-3.5 flex flex-col justify-between gap-1">
          <p className="font-label text-label-sm text-light-on-surface-variant">
            Downtime Mingguan
          </p>
          <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums">
            {currDowntime}{' '}
            <span className="text-[13px] font-normal text-light-on-surface-variant">menit</span>
          </p>
          <p className="font-mono-num text-[11px] text-light-on-surface-variant tabular-nums">
            Minggu lalu {prevDowntime} menit ·{' '}
            <span className={currDowntime <= prevDowntime ? 'text-status-safe font-semibold' : 'text-status-warning font-semibold'}>
              {currDowntime <= prevDowntime ? `turun ${prevDowntime - currDowntime} mnt` : `+${currDowntime - prevDowntime} mnt`}
            </span>
          </p>
        </article>

        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md px-4 py-3.5 flex flex-col justify-between gap-1">
          <p className="font-label text-label-sm text-light-on-surface-variant">
            Efisiensi PIC
          </p>
          <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums">{avgPicEfficiency}%</p>
          <p className="font-mono-num text-[11px] text-light-on-surface-variant">
            {pics.length} PIC aktif · 4 grup printer
          </p>
        </article>
      </section>

      {/* Main Hybrid Time-Series + Detail Inspector */}
      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-5 flex flex-col gap-4">
        <header className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h2 className="font-headline text-headline-md text-light-on-surface">
              Tren Output Harian: Minggu Ini vs Minggu Lalu
            </h2>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Output harian dalam prs (basis {workingDaysPerWeek} hari kerja/minggu · Sen–Jum, dikecualikan akhir pekan &amp; tanggal merah). Klik batang grafik untuk detail dan catatan loss.
            </p>
            {nonWorkdays.length > 0 && (
              <p className="font-mono-num text-[11px] text-light-on-surface-variant mt-1">
                Output lembur akhir pekan / tanggal merah (dikecualikan dari rata-rata hari kerja):{' '}
                {nonWorkdays
                  .map(
                    (nw) =>
                      `${formatIndonesianDateShort(nw.isoDate)} (${getIndonesianDayShortName(nw.isoDate)}: ${formatIndonesianNumber(nw.outputPrs)} prs)`
                  )
                  .join(' · ')}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-md border border-light-outline-variant p-0.5 bg-light-surface">
              {(
                [
                  { id: 'total', label: 'Semua Grup' },
                  { id: 'printer', label: 'Grup Printer' },
                  { id: 'pic', label: 'Per PIC' },
                ] as const
              ).map((dim) => (
                <button
                  key={dim.id}
                  type="button"
                  onClick={() => setHeroDimension(dim.id)}
                  className={`px-2.5 py-1 rounded-sm font-label text-[11.5px] whitespace-nowrap transition-colors ${
                    heroDimension === dim.id
                      ? 'bg-light-surface-container-low text-light-on-surface font-semibold'
                      : 'text-light-on-surface-variant hover:text-light-on-surface'
                  }`}
                >
                  {dim.label}
                </button>
              ))}
            </div>

            {heroDimension === 'printer' && (
              <select
                aria-label="Pilih grup printer"
                value={selectedPrinter}
                onChange={(e) => setSelectedPrinter(e.target.value as PrinterGroupId)}
                className="rounded-md border border-light-outline-variant bg-light-surface-container-low px-3 py-1.5 font-label text-[12px] text-light-on-surface"
              >
                {printerGroups.map((g) => (
                  <option key={g.id} value={g.id}>
                    Grup {g.name}
                  </option>
                ))}
              </select>
            )}

            {heroDimension === 'pic' && (
              <select
                aria-label="Pilih PIC operator"
                value={selectedPicId}
                onChange={(e) => setSelectedPicId(e.target.value)}
                className="rounded-md border border-light-outline-variant bg-light-surface-container-low px-3 py-1.5 font-label text-[12px] text-light-on-surface"
              >
                {pics.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.primaryGroup})
                  </option>
                ))}
              </select>
            )}
          </div>
        </header>

        {/* Main Content Grid: Chart + Integrated Matrix on Left, Day Inspector separated by hairline border on Right */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-8 flex flex-col gap-3">
            {/* Legend Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-light-outline-variant font-mono-num text-[11px]">
              <div className="flex flex-wrap items-center gap-3.5">
                <span className="inline-flex items-center gap-1.5 text-light-on-surface-variant">
                  <span className={`w-2.5 h-2.5 rounded-xs ${heroBarColorClass}`} aria-hidden="true" />
                  Periode Terbaru ({currRangeLabel})
                </span>
                <span className="inline-flex items-center gap-1.5 text-light-on-surface-variant">
                  <span className="w-2.5 h-2.5 rounded-xs bg-light-outline/60" aria-hidden="true" />
                  Periode Sebelumnya ({prevRangeLabel})
                </span>
                <span className="inline-flex items-center gap-1.5 text-light-on-surface-variant">
                  <span className="w-3 border-t border-dashed border-light-on-surface-variant" aria-hidden="true" />
                  Target ({formatIndonesianNumber(heroTarget)} prs)
                </span>
                <span className="text-status-warning font-medium">Tanda ! = ada catatan loss</span>
              </div>
              <span className="text-light-on-surface tabular-nums">
                Total {currWeek.length} hari kerja:{' '}
                <strong className="text-brand-teal">
                  {formatIndonesianNumber(heroPoints.reduce((a, p) => a + p.currentVal, 0))}
                </strong>{' '}
                vs {formatIndonesianNumber(heroPoints.reduce((a, p) => a + p.prevVal, 0))} prs
              </span>
            </div>

            {showCharts && (
              <VerticalComparisonChart
                points={heroPoints}
                targetVal={heroTarget}
                barColorClass={heroBarColorClass}
                heightClass="h-48"
                selectedDayIdx={selectedDayIdx}
                onSelectDay={setSelectedDayIdx}
              />
            )}

            {showTables && (
              <div className="overflow-x-auto border-t border-light-outline-variant pt-1">
                <table className="w-full text-left border-collapse font-mono-num text-[11px]">
                  <thead>
                    <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-[11px]">
                      <th className="py-2 px-2">Hari</th>
                      <th className="py-2 px-2 text-right">Minggu Ini</th>
                      <th className="py-2 px-2 text-right">Minggu Lalu</th>
                      <th className="py-2 px-2 text-right">Selisih</th>
                      <th className="py-2 px-2">Penyebab Loss</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant/40 tabular-nums">
                    {heroPoints.map((pt) => {
                      const diff = pt.currentVal - pt.prevVal;
                      const delta = calcDeltaPct(pt.currentVal, pt.prevVal);
                      const isSelected = selectedDayIdx === pt.dayIndex;
                      return (
                        <tr
                          key={pt.currentDate}
                          onClick={() => setSelectedDayIdx(pt.dayIndex)}
                          className={`cursor-pointer transition-colors ${
                            isSelected ? 'bg-brand-teal/10' : 'hover:bg-light-surface-container-low/50'
                          }`}
                        >
                          <td className="py-1.5 px-2 whitespace-nowrap">
                            <span className={isSelected ? 'text-brand-teal font-bold' : 'text-light-on-surface font-medium'}>
                              {pt.dayName} · {pt.currentDate}
                            </span>
                            <span className="ml-1.5 text-[10px] text-light-on-surface-variant/75">
                              vs {pt.prevDate}
                            </span>
                          </td>
                          <td className="py-1.5 px-2 text-right font-semibold text-light-on-surface">
                            {formatIndonesianNumber(pt.currentVal)}
                            {pt.isPartial ? '*' : ''}
                          </td>
                          <td className="py-1.5 px-2 text-right text-light-on-surface-variant">
                            {formatIndonesianNumber(pt.prevVal)}
                          </td>
                          <td className="py-1.5 px-2 text-right whitespace-nowrap">
                            <span
                              className={`font-semibold ${
                                diff >= 0
                                  ? 'text-status-safe'
                                  : pt.isPartial
                                  ? 'text-status-normal'
                                  : 'text-status-warning'
                              }`}
                            >
                              {diff >= 0 ? `+${formatIndonesianNumber(diff)}` : formatIndonesianNumber(diff)} (
                              {delta >= 0 ? `+${delta}%` : `${delta}%`})
                            </span>
                          </td>
                          <td className="py-1.5 px-2 max-w-[300px]">
                            {pt.lossReason ? (
                              <span className="text-status-warning font-body text-[11px] truncate block">
                                {pt.lossReason}
                              </span>
                            ) : (
                              <span className="text-light-outline">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Right Inspector: Separated cleanly by hairline border, zero nested bordered cards */}
          <aside className="xl:col-span-4 xl:border-l xl:border-light-outline-variant xl:pl-5 flex flex-col gap-3">
            <div className="flex items-baseline justify-between border-b border-light-outline-variant pb-2">
              <div>
                <p className="font-label text-[11px] text-brand-teal font-medium">
                  Detail harian
                </p>
                <h3 className="font-headline text-[15px] font-bold text-light-on-surface mt-0.5">
                  {activeDayDetail.dayName}, {activeDayDetail.currentDate} vs {activeDayDetail.prevDate}
                </h3>
              </div>
              <span className="font-mono-num text-[11px] text-light-on-surface-variant tabular-nums">
                Downtime {activeDayDetail.currentDowntime} mnt
              </span>
            </div>

            <p className="font-body text-[12px] text-light-on-surface-variant">
              <strong className="text-light-on-surface">Catatan:</strong> {activeDayDetail.currentNote}
            </p>

            {/* Per Printer on Selected Day */}
            <div>
              <p className="font-label text-[11.5px] font-semibold text-light-on-surface mb-1.5">
                Output per Grup Printer
              </p>
              <div className="flex flex-col gap-1.5 font-mono-num text-[11px] tabular-nums">
                {printerGroups.map((g) => {
                  const currG = activeDayDetail.currentRecord.byGroup[g.id] ?? 0;
                  const prevG = activeDayDetail.prevRecord?.byGroup[g.id] ?? 0;
                  const dPct = calcDeltaPct(currG, prevG);
                  const grpReason = getGroupLossReason(activeDayDetail.currentRecord, g.id);
                  return (
                    <div key={g.id} className="border-b border-light-outline-variant/50 pb-1 last:border-b-0">
                      <div className="flex items-center justify-between">
                        <span className={`font-label font-semibold ${GROUP_TEXT_COLOR[g.id]}`}>
                          {g.name}
                        </span>
                        <span>
                          <strong>{formatIndonesianNumber(currG)}</strong> vs {formatIndonesianNumber(prevG)}{' '}
                          <span className={dPct >= 0 ? 'text-status-safe' : 'text-status-warning'}>
                            ({dPct >= 0 ? `+${dPct}%` : `${dPct}%`})
                          </span>
                        </span>
                      </div>
                      {grpReason && (
                        <div className="text-[10.5px] font-body text-status-warning mt-0.5">
                          Loss: {grpReason}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Per PIC Operator on Selected Day + Inline Edit */}
            <div className="pt-2 border-t border-light-outline-variant">
              <p className="font-label text-[11.5px] font-semibold text-light-on-surface mb-1.5">
                Output per PIC
              </p>
              <div className="flex flex-col gap-1.5 font-mono-num text-[10.5px] tabular-nums">
                {pics.map((pic) => {
                  const currP = getPicValue(activeDayDetail.currentRecord, pic.id);
                  const prevP = activeDayDetail.prevRecord
                    ? getPicValue(activeDayDetail.prevRecord, pic.id)
                    : 0;
                  const dPct = calcDeltaPct(currP, prevP);
                  const picReason = getPicLossReason(activeDayDetail.currentRecord, pic.id);
                  const isEditing = editingPicId === pic.id;

                  return (
                    <div key={pic.id} className="border-b border-light-outline-variant/50 pb-1.5 last:border-b-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-body text-[11.5px] text-light-on-surface truncate">
                          {pic.name} <span className="text-light-on-surface-variant">({pic.primaryGroup})</span>
                        </span>
                        <span className="whitespace-nowrap">
                          <strong>{formatIndonesianNumber(currP)}</strong>{' '}
                          <span className={dPct >= 0 ? 'text-status-safe' : 'text-status-warning'}>
                            ({dPct >= 0 ? `+${dPct}%` : `${dPct}%`})
                          </span>
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        {picReason ? (
                          <span className="font-body text-[10.5px] text-status-warning truncate">
                            {picReason}
                          </span>
                        ) : (
                          <span className="text-[10px] text-light-outline">—</span>
                        )}
                        <button
                          type="button"
                          onClick={() => openPicReasonEditor(pic.id, picReason)}
                          className="font-label text-[10.5px] text-brand-teal hover:underline shrink-0"
                        >
                          {picReason ? 'Edit' : '+ Tambah Loss'}
                        </button>
                      </div>

                      {isEditing && (
                        <form onSubmit={handleSavePicReason} className="mt-1.5 flex flex-col gap-1.5 pt-1.5 border-t border-light-outline-variant/60">
                          <input
                            type="text"
                            value={reasonDraft}
                            onChange={(e) => setReasonDraft(e.target.value)}
                            placeholder="Tulis penyebab loss..."
                            className="w-full rounded border border-light-outline-variant bg-light-surface px-2 py-1 text-[11px] font-body text-light-on-surface"
                          />
                          <div className="flex flex-wrap gap-1.5">
                            {COMMON_LOSS_PRESETS.slice(0, 4).map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                onClick={() => setReasonDraft(preset)}
                                className="text-[10px] font-body text-light-on-surface-variant hover:text-brand-teal underline underline-offset-2"
                              >
                                {preset}
                              </button>
                            ))}
                          </div>
                          <div className="flex justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingPicId(null)}
                              className="px-2 py-0.5 rounded border border-light-outline-variant text-[10.5px] font-label text-light-on-surface-variant"
                            >
                              Batal
                            </button>
                            <button
                              type="submit"
                              className="px-2.5 py-0.5 rounded bg-brand-teal text-on-brand-teal font-label font-semibold text-[10.5px]"
                            >
                              Simpan
                            </button>
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </aside>
        </div>
      </section>

      {/* Section 2: 4-Column Printer Group Comparison */}
      {(sectionTab === 'semua' || sectionTab === 'printer') && (
        <section aria-label="Perbandingan Mingguan per Grup Printer" className="flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-1">
            <h2 className="font-headline text-headline-md text-light-on-surface">
              Performa per Grup Printer
            </h2>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Output harian vs kapasitas dan catatan loss mingguan
            </p>
          </div>

          {showCharts && (
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
              {printerGroups.map((grp) => {
                const currSum = currWeek.reduce((acc, d) => acc + (d.byGroup[grp.id] ?? 0), 0);
                const prevSum = prevWeek.reduce((acc, d) => acc + (d.byGroup[grp.id] ?? 0), 0);
                const delta = calcDeltaPct(currSum, prevSum);

                const grpPoints: PairedDayPoint[] = currWeek.map((curr, idx) => {
                  const prev = prevWeek[idx];
                  const reason = getGroupLossReason(curr, grp.id);
                  return {
                    dayIndex: idx,
                    dayName: getIndonesianDayShortName(curr.isoDate),
                    currentDate: curr.dateLabel,
                    prevDate: prev?.dateLabel ?? '-',
                    isoDate: curr.isoDate,
                    currentVal: curr.byGroup[grp.id] ?? 0,
                    prevVal: prev?.byGroup[grp.id] ?? 0,
                    targetVal: grp.dailyCapacityPrs,
                    isPartial: curr.isPartial,
                    lossReason: reason || undefined,
                    currentNote: curr.note,
                    prevNote: prev?.note ?? '',
                    currentDowntime: curr.downtimeMinutes,
                    prevDowntime: prev?.downtimeMinutes ?? 0,
                    currentRecord: curr,
                    prevRecord: prev,
                  };
                });

                const lossEntries = grpPoints.filter((p) => p.lossReason);

                return (
                  <article
                    key={grp.id}
                    className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-3.5 flex flex-col gap-2.5"
                  >
                    <header className="flex items-start justify-between gap-2 pb-2 border-b border-light-outline-variant">
                      <div>
                        <h3 className={`font-headline text-[14px] font-bold ${GROUP_TEXT_COLOR[grp.id]}`}>
                          {grp.name}
                        </h3>
                        <p className="font-mono-num text-[10px] text-light-on-surface-variant tabular-nums mt-0.5">
                          {formatIndonesianNumber(grp.dailyCapacityPrs)} prs/hr · {grp.machinesActive}/{grp.machinesTotal} mesin
                        </p>
                      </div>
                      <div className="text-right font-mono-num tabular-nums">
                        <div className="text-[11.5px] font-bold text-light-on-surface">
                          {formatIndonesianNumber(currSum)} prs
                        </div>
                        <div className={`text-[10px] ${delta >= 0 ? 'text-status-safe' : 'text-status-warning'}`}>
                          vs {formatCompactPrs(prevSum)} ({delta >= 0 ? `+${delta}%` : `${delta}%`})
                        </div>
                      </div>
                    </header>

                    <VerticalComparisonChart
                      points={grpPoints}
                      targetVal={grp.dailyCapacityPrs}
                      barColorClass={grp.colorClass}
                      heightClass="h-24"
                      compact
                    />

                    <footer className="border-t border-light-outline-variant pt-2 font-body text-[11px] text-light-on-surface-variant min-h-[44px]">
                      {lossEntries.length > 0 ? (
                        <div>
                          <strong className="text-light-on-surface">Loss:</strong>{' '}
                          {lossEntries.map((le, i) => (
                            <span key={le.currentDate}>
                              {i > 0 ? ' · ' : ''}
                              <span className="text-status-warning font-medium">{le.dayName}:</span> {le.lossReason}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span>Tidak ada loss tercatat</span>
                      )}
                    </footer>
                  </article>
                );
              })}
            </div>
          )}

          {showTables && (
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-4 flex flex-col gap-3">
              <h3 className="font-headline text-title-sm text-light-on-surface">
                Matriks Output &amp; Loss per Grup Printer
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse font-mono-num text-[11px]">
                  <thead>
                    <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-[11px]">
                      <th className="py-2 pr-3">Grup Printer</th>
                      <th className="py-2 px-2">Baris</th>
                      {currWeek.map((curr, idx) => (
                        <th key={curr.isoDate} className="py-2 px-2 text-right whitespace-nowrap">
                          {getIndonesianDayShortName(curr.isoDate)} {curr.dateLabel.slice(0, 2)}/{prevWeek[idx]?.dateLabel.slice(0, 2) ?? '-'}
                        </th>
                      ))}
                      <th className="py-2 pl-3 text-right whitespace-nowrap">Total {currWeek.length} Hr Kerja</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant/60 tabular-nums">
                    {printerGroups.map((grp) => {
                      const currSum = currWeek.reduce((acc, d) => acc + (d.byGroup[grp.id] ?? 0), 0);
                      const prevSum = prevWeek.reduce((acc, d) => acc + (d.byGroup[grp.id] ?? 0), 0);
                      const dPct = calcDeltaPct(currSum, prevSum);
                      return (
                        <React.Fragment key={grp.id}>
                          <tr className="hover:bg-light-surface-container-low/40">
                            <td rowSpan={2} className={`py-2.5 pr-3 font-headline text-[13px] font-bold whitespace-nowrap align-top ${GROUP_TEXT_COLOR[grp.id]}`}>
                              {grp.name}
                            </td>
                            <td className="py-2 px-2 text-light-on-surface-variant whitespace-nowrap font-body">
                              Produksi (prs)
                            </td>
                            {currWeek.map((curr, idx) => {
                              const cVal = curr.byGroup[grp.id] ?? 0;
                              const pVal = prevWeek[idx]?.byGroup[grp.id] ?? 0;
                              const dayDelta = calcDeltaPct(cVal, pVal);
                              return (
                                <td key={curr.isoDate} className="py-2 px-2 text-right whitespace-nowrap">
                                  <div className="font-semibold text-light-on-surface">
                                    {formatCompactPrs(cVal)}
                                    {curr.isPartial ? '*' : ''}
                                  </div>
                                  <div className="text-[10px] text-light-on-surface-variant">
                                    {formatCompactPrs(pVal)}{' '}
                                    <span className={dayDelta >= 0 ? 'text-status-safe' : 'text-status-warning'}>
                                      ({dayDelta >= 0 ? `+${dayDelta}%` : `${dayDelta}%`})
                                    </span>
                                  </div>
                                </td>
                              );
                            })}
                            <td rowSpan={2} className="py-2.5 pl-3 text-right whitespace-nowrap align-top">
                              <div className="font-semibold text-light-on-surface">
                                {formatIndonesianNumber(currSum)}
                              </div>
                              <div className="text-[10px] text-light-on-surface-variant">
                                {formatIndonesianNumber(prevSum)}{' '}
                                <span className={dPct >= 0 ? 'text-status-safe font-semibold' : 'text-status-warning font-semibold'}>
                                  ({dPct >= 0 ? `+${dPct}%` : `${dPct}%`})
                                </span>
                              </div>
                            </td>
                          </tr>
                          <tr className="bg-light-surface-container-low/30">
                            <td className="py-1.5 px-2 text-status-warning whitespace-nowrap font-body">Loss / Kendala</td>
                            {currWeek.map((curr) => {
                              const reason = getGroupLossReason(curr, grp.id);
                              return (
                                <td key={curr.isoDate} className="py-1.5 px-2 text-right font-body text-[11px] max-w-[140px]">
                                  {reason ? (
                                    <span className="text-status-warning inline-block text-left">
                                      {reason}
                                    </span>
                                  ) : (
                                    <span className="text-light-outline">—</span>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* Section 3: 6-Column Operator PIC Cards + Matrix */}
      {(sectionTab === 'semua' || sectionTab === 'pic') && (
        <section aria-label="Performa per PIC Operator" className="flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="font-headline text-headline-md text-light-on-surface">
                Performa per PIC Operator
              </h2>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                {filteredPics.length} PIC aktif · Klik kartu untuk menampilkan tren PIC di grafik utama
              </p>
            </div>

            <div className="inline-flex flex-wrap rounded-md border border-light-outline-variant p-0.5 bg-light-surface-container-lowest self-start">
              {(['Semua', 'ADTP', 'Snap 700', 'Snap 500', 'RFID'] as const).map((grp) => (
                <button
                  key={grp}
                  type="button"
                  onClick={() => setPicGroupFilter(grp)}
                  className={`px-2.5 py-1 rounded-sm font-label text-[11px] whitespace-nowrap ${
                    picGroupFilter === grp
                      ? 'bg-light-surface-container-low text-light-on-surface font-semibold'
                      : 'text-light-on-surface-variant hover:text-light-on-surface'
                  }`}
                >
                  {grp}
                </button>
              ))}
            </div>
          </div>

          {showCharts && (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5">
              {filteredPics.map((pic) => {
                const grpMeta = printerGroups.find((g) => g.id === pic.primaryGroup);
                const barCls = grpMeta?.colorClass ?? 'bg-brand-teal';
                const currSum = currWeek.reduce((acc, d) => acc + getPicValue(d, pic.id), 0);
                const prevSum = prevWeek.reduce((acc, d) => acc + getPicValue(d, pic.id), 0);
                const delta = calcDeltaPct(currSum, prevSum);

                const picPoints: PairedDayPoint[] = currWeek.map((curr, idx) => {
                  const prev = prevWeek[idx];
                  const reason = getPicLossReason(curr, pic.id);
                  return {
                    dayIndex: idx,
                    dayName: getIndonesianDayShortName(curr.isoDate),
                    currentDate: curr.dateLabel,
                    prevDate: prev?.dateLabel ?? '-',
                    isoDate: curr.isoDate,
                    currentVal: getPicValue(curr, pic.id),
                    prevVal: prev ? getPicValue(prev, pic.id) : 0,
                    targetVal: pic.dailyTargetPrs,
                    isPartial: curr.isPartial,
                    lossReason: reason || undefined,
                    currentNote: curr.note,
                    prevNote: prev?.note ?? '',
                    currentDowntime: curr.downtimeMinutes,
                    prevDowntime: prev?.downtimeMinutes ?? 0,
                    currentRecord: curr,
                    prevRecord: prev,
                  };
                });

                const picLosses = picPoints.filter((p) => p.lossReason);
                const isSelectedPic = heroDimension === 'pic' && selectedPicId === pic.id;

                return (
                  <button
                    key={pic.id}
                    type="button"
                    onClick={() => {
                      setHeroDimension('pic');
                      setSelectedPicId(pic.id);
                    }}
                    className={`text-left bg-light-surface-container-lowest border rounded-md p-3 flex flex-col gap-1.5 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal ${
                      isSelectedPic
                        ? 'border-brand-teal'
                        : 'border-light-outline-variant hover:border-light-outline'
                    }`}
                  >
                    <div className="border-b border-light-outline-variant pb-1.5">
                      <div className={`font-headline text-[13px] font-bold truncate ${GROUP_TEXT_COLOR[pic.primaryGroup]}`}>
                        {pic.name}
                      </div>
                      <div className="font-mono-num text-[10px] text-light-on-surface-variant">
                        {pic.primaryGroup} · {pic.shift.split(' ')[0]} {pic.shift.split(' ')[1]} · Eff{' '}
                        <strong className={pic.efficiencyPct >= 92 ? 'text-status-safe' : 'text-light-on-surface'}>
                          {pic.efficiencyPct}%
                        </strong>
                      </div>
                    </div>

                    <div className="flex justify-between font-mono-num text-[10.5px] tabular-nums">
                      <span className="text-light-on-surface-variant">Output:</span>
                      <span className="font-semibold text-light-on-surface">{formatIndonesianNumber(currSum)}</span>
                    </div>
                    <div className="flex justify-between font-mono-num text-[10px] tabular-nums">
                      <span className="text-light-on-surface-variant">Minggu lalu:</span>
                      <span className={delta >= 0 ? 'text-status-safe' : 'text-status-warning'}>
                        {formatCompactPrs(prevSum)} ({delta >= 0 ? `+${delta}%` : `${delta}%`})
                      </span>
                    </div>

                    {/* Mini 7-day bar strip */}
                    <div className="h-10 flex items-end gap-1 border-b border-light-outline-variant/60 pb-1 pt-1">
                      {picPoints.map((pt) => {
                        const maxVal = Math.max(pic.dailyTargetPrs, ...picPoints.map((x) => Math.max(x.currentVal, x.prevVal)));
                        const hCurr = Math.max(8, Math.round((pt.currentVal / maxVal) * 100));
                        const hPrev = Math.max(8, Math.round((pt.prevVal / maxVal) * 100));
                        return (
                          <div key={pt.currentDate} className="flex-1 h-full flex items-end gap-px">
                            <div
                              className={`flex-1 rounded-t-xs ${barCls} ${pt.isPartial ? 'opacity-60' : ''}`}
                              style={{ height: `${hCurr}%` }}
                            />
                            <div
                              className="flex-1 rounded-t-xs bg-light-outline/60"
                              style={{ height: `${hPrev}%` }}
                            />
                          </div>
                        );
                      })}
                    </div>

                    <div className="pt-1 font-body text-[10.5px] text-light-on-surface-variant min-h-[32px] line-clamp-2 mt-auto">
                      {picLosses.length > 0
                        ? picLosses.map((pl) => `${pl.dayName}: ${pl.lossReason}`).join(' · ')
                        : 'Tidak ada loss tercatat'}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {showTables && (
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-4 flex flex-col gap-3">
              <h3 className="font-headline text-title-sm text-light-on-surface">
                Matriks Output &amp; Loss per PIC
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse font-mono-num text-[11px]">
                  <thead>
                    <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-[11px]">
                      <th className="py-2 pr-3">PIC / Mesin</th>
                      <th className="py-2 px-2">Baris</th>
                      {currWeek.map((curr, idx) => (
                        <th key={curr.isoDate} className="py-2 px-2 text-right whitespace-nowrap">
                          {getIndonesianDayShortName(curr.isoDate)} {curr.dateLabel.slice(0, 2)}/{prevWeek[idx]?.dateLabel.slice(0, 2) ?? '-'}
                        </th>
                      ))}
                      <th className="py-2 px-2 text-right whitespace-nowrap">Total {currWeek.length} Hr Kerja</th>
                      <th className="py-2 pl-2 text-right">Efisiensi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-light-outline-variant/60 tabular-nums">
                    {filteredPics.map((pic) => {
                      const currSum = currWeek.reduce((acc, d) => acc + getPicValue(d, pic.id), 0);
                      const prevSum = prevWeek.reduce((acc, d) => acc + getPicValue(d, pic.id), 0);
                      const dPct = calcDeltaPct(currSum, prevSum);

                      return (
                        <React.Fragment key={pic.id}>
                          <tr className="hover:bg-light-surface-container-low/40">
                            <td rowSpan={2} className="py-2.5 pr-3 whitespace-nowrap align-top">
                              <div className={`font-headline text-[12.5px] font-bold ${GROUP_TEXT_COLOR[pic.primaryGroup]}`}>
                                {pic.name}
                              </div>
                              <div className="text-[10px] text-light-on-surface-variant">
                                {pic.primaryGroup} · {pic.machineCode}
                              </div>
                            </td>
                            <td className="py-2 px-2 text-light-on-surface-variant whitespace-nowrap font-body">
                              Produksi (prs)
                            </td>
                            {currWeek.map((curr, idx) => {
                              const cVal = getPicValue(curr, pic.id);
                              const pVal = prevWeek[idx] ? getPicValue(prevWeek[idx], pic.id) : 0;
                              const dayDelta = calcDeltaPct(cVal, pVal);
                              return (
                                <td key={curr.isoDate} className="py-2 px-2 text-right whitespace-nowrap">
                                  <div className="font-semibold text-light-on-surface">
                                    {formatCompactPrs(cVal)}
                                    {curr.isPartial ? '*' : ''}
                                  </div>
                                  <div className="text-[10px] text-light-on-surface-variant">
                                    {formatCompactPrs(pVal)}{' '}
                                    <span className={dayDelta >= 0 ? 'text-status-safe' : 'text-status-warning'}>
                                      ({dayDelta >= 0 ? `+${dayDelta}%` : `${dayDelta}%`})
                                    </span>
                                  </div>
                                </td>
                              );
                            })}
                            <td rowSpan={2} className="py-2.5 px-2 text-right whitespace-nowrap align-top">
                              <div className="font-semibold text-light-on-surface">
                                {formatIndonesianNumber(currSum)}
                              </div>
                              <div className="text-[10px] text-light-on-surface-variant">
                                {formatIndonesianNumber(prevSum)}{' '}
                                <span className={dPct >= 0 ? 'text-status-safe font-semibold' : 'text-status-warning font-semibold'}>
                                  ({dPct >= 0 ? `+${dPct}%` : `${dPct}%`})
                                </span>
                              </div>
                            </td>
                            <td rowSpan={2} className="py-2.5 pl-2 text-right font-semibold whitespace-nowrap align-top">
                              <span
                                className={
                                  pic.efficiencyPct >= 92
                                    ? 'text-status-safe'
                                    : pic.efficiencyPct >= 88
                                    ? 'text-light-on-surface'
                                    : 'text-status-warning'
                                }
                              >
                                {pic.efficiencyPct}%
                              </span>
                            </td>
                          </tr>
                          <tr className="bg-light-surface-container-low/30">
                            <td className="py-1.5 px-2 text-status-warning whitespace-nowrap font-body">Loss / Kendala</td>
                            {currWeek.map((curr) => {
                              const reason = getPicLossReason(curr, pic.id);
                              return (
                                <td key={curr.isoDate} className="py-1.5 px-2 text-right font-body text-[11px] max-w-[140px]">
                                  {reason ? (
                                    <span className="text-status-warning inline-block text-left">
                                      {reason}
                                    </span>
                                  ) : (
                                    <span className="text-light-outline">—</span>
                                  )}
                                </td>
                              );
                            })}
                          </tr>
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      <footer className="border-t border-light-outline-variant pt-2.5 flex flex-wrap justify-between gap-2 font-mono-num text-[10.5px] text-light-on-surface-variant/75">
        <span>Satuan: prs (pairs)</span>
        <span>Perbandingan: {currRangeLabel}{prevWeek.length > 0 ? ` vs ${prevRangeLabel}` : ''}</span>
      </footer>
    </div>
  );
}
