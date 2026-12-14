import React, { useState } from 'react';
import {
  CAPACITY_LIMIT_DAYS,
  DAILY_CAPACITY_TARGET_PRS,
  useControlSystem,
} from '../../context/ControlSystemContext';
import {
  formatCompactJuta,
  formatIndonesianNumber,
  LABEL_CATEGORIES,
  TODAY_LABEL,
} from '../../data/initialData';
import { LabelCategoryKey } from '../../types';
import { PriorityBasisToggle } from '../PriorityBasisToggle';
import { estimateClearanceCalendarDate } from '../../utils/workCalendar';

export function ExecutiveDashboardView() {
  const {
    setActiveSection,
    priorityBasisLabel,
    effectiveOnTimePct,
    urgentItemCount,
    urgentTotalPrs,
    csBlockedCount,
    csBlockedPrs,
    materialRiskCount,
    totalBacklogPrs,
    maxClearanceGroup,
    yesterdayRecord,
    yesterdayAchievementPct,
    printerGroups,
    dailyOutputs,
    adjustments,
    orders,
    pics,
    materials,
    uploadHistory,
    setLabelCategoryFilter,
    todayIso,
    todayCalendarStatus,
    holidayIsoSet,
    workingDaysPerWeek,
  } = useControlSystem();

  const hasAnyData =
    orders.length > 0 ||
    dailyOutputs.length > 0 ||
    materials.length > 0 ||
    uploadHistory.length > 0 ||
    printerGroups.length > 0;

  const [queueUnit, setQueueUnit] = useState<'days' | 'prs'>('days');
  const [hoveredDayIndex, setHoveredDayIndex] = useState<number | null>(null);
  const [hoveredGroupId, setHoveredGroupId] = useState<string | null>(null);
  const [showItemCodeTable, setShowItemCodeTable] = useState<boolean>(true);

  const sortedGroups = [...printerGroups].sort((a, b) => b.queueDays - a.queueDays);
  const maxQueueDays = Math.max(CAPACITY_LIMIT_DAYS + 5, ...sortedGroups.map((g) => g.queueDays));
  const maxQueuePrs = Math.max(100000, ...sortedGroups.map((g) => g.queuePrs));

  const maxOutputScale = 350000;
  const targetLinePct = Math.round((DAILY_CAPACITY_TARGET_PRS / maxOutputScale) * 100);

  const fullDays = dailyOutputs.filter((d) => !d.isPartial);
  const daysMetTarget = fullDays.filter((d) => d.outputPrs >= d.targetPrs).length;

  const maxClearanceEstimate = estimateClearanceCalendarDate(
    todayIso,
    maxClearanceGroup.queueDays,
    holidayIsoSet
  );

  // Aggregate unprinted label components ("Not ready") across active POs
  const activeOrders = orders.filter((o) => o.status !== 'Selesai');
  const notReadyComponents = activeOrders.flatMap((ord) =>
    (ord.labelBreakdown ?? [])
      .filter((comp) => comp.status === 'Not ready')
      .map((comp) => ({ orderId: ord.id, poNumber: ord.poNumber, comp }))
  );
  const totalNotReadyQty = notReadyComponents.reduce((sum, entry) => sum + entry.comp.qtyPrs, 0);
  const uniquePoWithNotReady = new Set(notReadyComponents.map((entry) => entry.orderId)).size;

  const categoryBreakdown = LABEL_CATEGORIES.map((category) => {
    const entries = notReadyComponents.filter((e) => e.comp.category === category);
    const qtyPrs = entries.reduce((sum, e) => sum + e.comp.qtyPrs, 0);
    const poCount = new Set(entries.map((e) => e.orderId)).size;
    const sharePct = totalNotReadyQty > 0 ? Math.round((qtyPrs / totalNotReadyQty) * 100) : 0;
    const itemMap = new Map<string, number>();
    entries.forEach((e) => {
      const code = e.comp.itemCode || category;
      itemMap.set(code, (itemMap.get(code) ?? 0) + e.comp.qtyPrs);
    });
    const topCodes = [...itemMap.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([code]) => code);

    return {
      category,
      qtyPrs,
      poCount,
      sharePct,
      topCodes,
    };
  });

  const itemCodeSummary = (() => {
    const map = new Map<
      string,
      {
        itemCode: string;
        category: LabelCategoryKey;
        printerGroup: string;
        qtyPrs: number;
        poIds: Set<string>;
      }
    >();
    notReadyComponents.forEach(({ orderId, comp }) => {
      const code = comp.itemCode || comp.category;
      const key = `${comp.category}__${code}__${comp.printerGroup}`;
      const existing = map.get(key);
      if (existing) {
        existing.qtyPrs += comp.qtyPrs;
        existing.poIds.add(orderId);
      } else {
        map.set(key, {
          itemCode: code,
          category: comp.category,
          printerGroup: comp.printerGroup,
          qtyPrs: comp.qtyPrs,
          poIds: new Set([orderId]),
        });
      }
    });
    return [...map.values()]
      .map((row) => ({
        itemCode: row.itemCode,
        category: row.category,
        printerGroup: row.printerGroup,
        qtyPrs: row.qtyPrs,
        poCount: row.poIds.size,
      }))
      .sort((a, b) => b.qtyPrs - a.qtyPrs);
  })();

  return (
    <div className="flex flex-col gap-section">
      {/* Page Header */}
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md border-b border-light-outline-variant pb-3.5">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">
            Executive Dashboard
          </h1>
          <p className="font-body text-body-sm text-light-on-surface-variant mt-0.5">
            Status jadwal {priorityBasisLabel}, bottleneck printer, dan prioritas cetak hari ini
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-body-sm text-light-on-surface-variant">
          <PriorityBasisToggle compact />
          <span aria-hidden="true">·</span>
          <span>
            Hari ini: <strong className="text-light-on-surface">{TODAY_LABEL}</strong>
            {!todayCalendarStatus.isWorkday && (
              <span className="ml-1.5 text-status-warning font-medium">
                ({todayCalendarStatus.reason})
              </span>
            )}
          </span>
          <span aria-hidden="true">·</span>
          {!hasAnyData ? (
            <button
              type="button"
              onClick={() => setActiveSection('data-update')}
              className="text-brand-teal hover:underline font-medium whitespace-nowrap"
            >
              Belum ada data · Unggah sekarang
            </button>
          ) : adjustments.isDataStale ? (
            <button
              type="button"
              onClick={() => setActiveSection('data-update')}
              className="text-status-warning hover:underline font-medium whitespace-nowrap"
            >
              Tracking {adjustments.trackingDateLabel} (Perlu pembaruan)
            </button>
          ) : (
            <span className="text-status-safe font-medium whitespace-nowrap">
              Tracking {adjustments.trackingDateLabel} (Terbaru)
            </span>
          )}
        </div>
      </header>

      {!hasAnyData && (
        <section
          aria-label="Belum ada data produksi"
          className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md"
        >
          <div className="flex flex-col gap-1">
            <h2 className="font-headline text-headline-md text-light-on-surface">
              Belum ada data yang diunggah
            </h2>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Unggah file <strong>dashboard_bundle.json</strong> hasil Python ETL atau unggah laporan Excel secara langsung pada menu Update Data untuk menampilkan status belum cetak, kapasitas mesin, dan stok material.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveSection('data-update')}
            className="inline-flex items-center justify-center px-4 py-2 rounded bg-brand-teal text-on-brand-teal hover:opacity-90 transition-opacity shrink-0 whitespace-nowrap font-label text-label-lg"
          >
            Unggah Data Produksi
          </button>
        </section>
      )}

      {/* Data Freshness Warning Banner (> 3 hari) */}
      {hasAnyData && adjustments.isDataStale && (
        <section
          aria-label="Peringatan pembaruan data tracking"
          className="border-b border-status-warning/50 pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm"
        >
          <p className="font-body text-body-sm text-on-status-warning-container">
            <strong>Data belum diperbarui ({adjustments.trackingDaysOld} hari yang lalu):</strong> Tracking Report terakhir{' '}
            {adjustments.trackingDateLabel}. Unggah file terbaru agar data belum print dan estimasi {priorityBasisLabel} tetap akurat.
          </p>
          <button
            type="button"
            onClick={() => setActiveSection('data-update')}
            className="inline-flex items-center justify-center px-4 py-1.5 rounded bg-status-warning text-on-status-warning hover:opacity-90 transition-opacity shrink-0 whitespace-nowrap font-label text-label-sm"
          >
            Unggah Tracking
          </button>
        </section>
      )}

      {/* 1. Hierarki Tertinggi: 3 Kartu Risiko */}
      <section aria-label="Kartu Risiko Utama" className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md items-stretch">
        <button
          type="button"
          onClick={() => setActiveSection('mendesak')}
          className="text-left group bg-light-surface-container-lowest border border-light-outline-variant hover:border-status-critical rounded-md p-gutter-lg flex flex-col justify-between gap-gutter-md h-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-teal"
        >
          <span className="font-label text-label-sm font-semibold text-status-critical">
            Berisiko Terlambat
          </span>
          <div className="flex flex-col gap-gutter-xs">
            <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums">
              {formatIndonesianNumber(urgentTotalPrs)} prs
            </p>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              {urgentItemCount} item melewati {priorityBasisLabel} atau mendekati tenggat waktu
            </p>
          </div>
          <span className="font-label text-label-lg text-brand-teal group-hover:underline">
            Lihat Daftar Mendesak
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSection('special-label')}
          className="text-left group bg-light-surface-container-lowest border border-light-outline-variant hover:border-status-warning rounded-md p-gutter-lg flex flex-col justify-between gap-gutter-md h-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-teal"
        >
          <span className="font-label text-label-sm font-semibold text-status-warning">
            Pending CS (CS = N)
          </span>
          <div className="flex flex-col gap-gutter-xs">
            <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums">
              {formatIndonesianNumber(csBlockedPrs)} prs
            </p>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              {csBlockedCount} order special label deadline ≤ 7 hari
            </p>
          </div>
          <span className="font-label text-label-lg text-brand-teal group-hover:underline">
            Eskalasi ke CS
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveSection('stok-material')}
          className="text-left group bg-light-surface-container-lowest border border-light-outline-variant hover:border-status-warning rounded-md p-gutter-lg flex flex-col justify-between gap-gutter-md h-full transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-teal"
        >
          <span className="font-label text-label-sm font-semibold text-status-warning">
            Stok Material Kritis
          </span>
          <div className="flex flex-col gap-gutter-xs">
            <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums">
              {materialRiskCount} material
            </p>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Sisa stok untuk &lt; 3 hari kerja
            </p>
          </div>
          <span className="font-label text-label-lg text-brand-teal group-hover:underline">
            Periksa Stok Material
          </span>
        </button>
      </section>

      {/* 2. Hierarki Kedua: 4 KPI Utama */}
      <section aria-label="Indikator Kinerja Utama" className="grid grid-cols-2 lg:grid-cols-4 gap-3 items-stretch">
        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-md flex flex-col gap-gutter-xs h-full">
          <header>
            <h2 className="font-label text-label-sm text-light-on-surface-variant">
              On-time {priorityBasisLabel}
            </h2>
          </header>
          <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums">
            {hasAnyData ? `${effectiveOnTimePct}%` : '—'}
          </p>
          <p className="font-mono-num text-[11px] text-light-on-surface-variant">
            {hasAnyData ? `Order dengan jadwal ${priorityBasisLabel} aman` : 'Menunggu unggahan Tracking Report'}
          </p>
        </article>

        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-md flex flex-col gap-gutter-xs h-full">
          <header>
            <h2 className="font-label text-label-sm text-light-on-surface-variant">
              Total Belum Print
            </h2>
          </header>
          <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums">
            {formatCompactJuta(totalBacklogPrs)} prs
          </p>
          <p className="font-mono-num text-[11px] text-light-on-surface-variant tabular-nums">
            {formatIndonesianNumber(adjustments.activeTrackingRows)} order aktif
          </p>
        </article>

        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-md flex flex-col gap-gutter-xs h-full">
          <header>
            <h2 className="font-label text-label-sm text-light-on-surface-variant">
              Output Kemarin
            </h2>
          </header>
          <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums">
            {yesterdayAchievementPct}%
          </p>
          <p className="font-mono-num text-[11px] text-light-on-surface-variant tabular-nums">
            {formatIndonesianNumber(yesterdayRecord.outputPrs)} / {formatIndonesianNumber(DAILY_CAPACITY_TARGET_PRS)} prs
          </p>
        </article>

        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-md flex flex-col gap-gutter-xs h-full">
          <header>
            <h2 className="font-label text-label-sm text-light-on-surface-variant">
              Estimasi Clearance
            </h2>
          </header>
          <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums">
            {maxClearanceGroup.queueDays} hari kerja
          </p>
          <p className="font-mono-num text-[11px] text-light-on-surface-variant">
            Terlama: {maxClearanceGroup.name}
            {maxClearanceGroup.queueDays > 0 ? ` · Est. ${maxClearanceEstimate.finishLabel}` : ''}
          </p>
        </article>
      </section>

      {/* 3. Hierarki Ketiga: 2 Grafik Utama */}
      <section aria-label="Grafik Beban dan Output" className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-md items-stretch">
        {/* Grafik 1: Beban Antrean vs Kapasitas */}
        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col justify-between gap-gutter-md h-full">
          <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-gutter-sm">
            <div>
              <h2 className="font-headline text-headline-md text-light-on-surface">
                Sisa Belum Print per Grup Printer
              </h2>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                Urutan sisa label belum print dibanding batas ideal {CAPACITY_LIMIT_DAYS} hari kerja
              </p>
            </div>
            <div
              role="group"
              aria-label="Satuan grafik belum print"
              className="inline-flex rounded border border-light-outline-variant p-0.5 bg-light-surface shrink-0"
            >
              <button
                type="button"
                onClick={() => setQueueUnit('days')}
                className={`px-2.5 py-1 rounded-sm transition-colors whitespace-nowrap ${
                  queueUnit === 'days'
                    ? 'bg-light-surface-container-low text-light-on-surface font-semibold'
                    : 'text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                <span className="font-label text-label-sm">Hari kerja</span>
              </button>
              <button
                type="button"
                onClick={() => setQueueUnit('prs')}
                className={`px-2.5 py-1 rounded-sm transition-colors whitespace-nowrap ${
                  queueUnit === 'prs'
                    ? 'bg-light-surface-container-low text-light-on-surface font-semibold'
                    : 'text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                <span className="font-label text-label-sm">prs</span>
              </button>
            </div>
          </header>

          {/* Horizontal Bar Chart */}
          <div className="relative flex flex-col gap-gutter-md py-gutter-sm">
            <div className="relative flex flex-col gap-3">
              {sortedGroups.length === 0 ? (
                <p className="py-8 text-center font-body text-body-sm text-light-on-surface-variant">
                  Belum ada data antrean printer. Silakan unggah Tracking Report atau file JSON Python ETL terlebih dahulu.
                </p>
              ) : (
                sortedGroups.map((group) => {
                  const widthPct =
                    queueUnit === 'days'
                      ? Math.min(100, Math.round((group.queueDays / maxQueueDays) * 100))
                      : Math.min(100, Math.round((group.queuePrs / maxQueuePrs) * 100));
                  const isHovered = hoveredGroupId === group.id;

                  return (
                    <button
                      key={group.id}
                      type="button"
                      onMouseEnter={() => setHoveredGroupId(group.id)}
                      onMouseLeave={() => setHoveredGroupId(null)}
                      onClick={() => setActiveSection('jadwal-target')}
                      title={`Atur jadwal & alihkan beban ${group.name}`}
                      className="grid grid-cols-12 items-center gap-gutter-sm text-left rounded py-0.5 hover:bg-light-surface-container-low/60 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal"
                    >
                      <span className="col-span-3 font-label text-label-lg text-light-on-surface">
                        {group.name}
                      </span>
                      <div className="col-span-6 sm:col-span-7 bg-light-surface-container-low rounded-sm h-7 relative overflow-hidden">
                        <div
                          className={`h-full ${group.colorClass} rounded-sm transition-opacity`}
                          style={{ width: `${widthPct}%`, opacity: isHovered ? 0.88 : 1 }}
                        />
                        {queueUnit === 'days' && (
                          <div
                            aria-hidden="true"
                            className="absolute top-0 bottom-0 border-l-2 border-dashed border-light-on-surface-variant/60 pointer-events-none"
                            style={{ left: `${Math.round((CAPACITY_LIMIT_DAYS / maxQueueDays) * 100)}%` }}
                          />
                        )}
                      </div>
                      <span className="col-span-3 sm:col-span-2 text-right font-label text-label-lg text-light-on-surface tabular-nums whitespace-nowrap">
                        {queueUnit === 'days'
                          ? `${group.queueDays} hr`
                          : formatCompactJuta(group.queuePrs)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-gutter-xs border-t border-light-outline-variant text-light-on-surface-variant">
              <span className="font-label text-label-sm">
                {queueUnit === 'days'
                  ? 'Basis kapasitas pabrik: 275.000 prs/hari'
                  : 'Total sisa belum print per grup (prs)'}
              </span>
              {hoveredGroupId && (
                <span className="font-label text-label-sm text-brand-teal tabular-nums">
                  {(() => {
                    const g = sortedGroups.find((item) => item.id === hoveredGroupId);
                    if (!g) return '';
                    return `${g.name}: ${formatIndonesianNumber(g.queuePrs)} prs (${g.machinesActive}/${g.machinesTotal} mesin aktif)`;
                  })()}
                </span>
              )}
            </div>
          </div>

          <footer className="border-t border-light-outline-variant pt-3">
            <p className="font-body text-body-sm text-light-on-surface-variant">
              {sortedGroups.length > 0 ? (
                <>
                  <strong className="text-light-on-surface">Catatan:</strong> Sisa belum print {maxClearanceGroup.name} memerlukan {maxClearanceGroup.queueDays} hari kerja
                  {maxClearanceGroup.queueDays > 0 ? ` (selesai est. ${maxClearanceEstimate.finishLabel})` : ''} pada pola {workingDaysPerWeek} hari kerja/minggu (dikecualikan akhir pekan &amp; tanggal merah) — pertimbangkan lembur atau pengalihan beban kerja.
                </>
              ) : (
                'Belum ada beban cetak yang tercatat.'
              )}
            </p>
          </footer>
        </article>

        {/* Grafik 2: Output vs Target 14 Hari */}
        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col justify-between gap-gutter-md h-full">
          <header className="flex items-start justify-between gap-gutter-sm">
            <div>
              <h2 className="font-headline text-headline-md text-light-on-surface">
                Output Harian vs Target (14 Hari Terakhir)
              </h2>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                Target harian: {formatIndonesianNumber(DAILY_CAPACITY_TARGET_PRS)} prs (garis putus-putus)
              </p>
            </div>
          </header>

          {/* 14-day Vertical Bar Chart */}
          <div className="flex flex-col gap-gutter-sm py-gutter-sm">
            {dailyOutputs.length === 0 ? (
              <div className="h-44 flex items-center justify-center border-b border-light-outline-variant">
                <p className="font-body text-body-sm text-light-on-surface-variant text-center">
                  Belum ada data output harian. Silakan unggah laporan Daily Output pada menu Update Data.
                </p>
              </div>
            ) : (
              <>
                <div className="relative h-44 flex items-end justify-between gap-1.5 pt-6 pb-1 border-b border-light-outline-variant">
                  {/* Target dashed line */}
                  <div
                    className="absolute left-0 right-0 border-t-2 border-dashed border-light-on-surface-variant pointer-events-none z-10"
                    style={{ bottom: `${targetLinePct}%` }}
                  >
                    <span className="font-label text-label-sm text-light-on-surface bg-light-surface-container-lowest px-1 -mt-5 inline-block">
                      Target {formatCompactJuta(DAILY_CAPACITY_TARGET_PRS)} prs
                    </span>
                  </div>

                  {dailyOutputs.map((day, idx) => {
                    const heightPct = Math.min(98, Math.max(12, Math.round((day.outputPrs / maxOutputScale) * 100)));
                    const barColor = day.isPartial
                      ? 'bg-chart-normal opacity-60'
                      : day.outputPrs >= day.targetPrs
                      ? 'bg-chart-safe'
                      : 'bg-chart-warning';
                    const isHovered = hoveredDayIndex === idx;

                    return (
                      <button
                        key={day.isoDate}
                        type="button"
                        onMouseEnter={() => setHoveredDayIndex(idx)}
                        onMouseLeave={() => setHoveredDayIndex(null)}
                        onFocus={() => setHoveredDayIndex(idx)}
                        onBlur={() => setHoveredDayIndex(null)}
                        onClick={() => setActiveSection('output-harian')}
                        aria-label={`${day.dateLabel}: ${formatIndonesianNumber(day.outputPrs)} prs`}
                        className={`flex-1 ${barColor} rounded-t-sm transition-opacity relative focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal ${
                          isHovered ? 'ring-2 ring-brand-teal ring-offset-1' : ''
                        }`}
                        style={{ height: `${heightPct}%` }}
                      />
                    );
                  })}
                </div>

                <div className="flex items-center justify-between text-light-on-surface-variant min-h-[20px]">
                  {hoveredDayIndex !== null && dailyOutputs[hoveredDayIndex] ? (
                    <div className="w-full flex flex-wrap items-center justify-between gap-2 text-light-on-surface">
                      <span className="font-label text-label-sm tabular-nums">
                        {dailyOutputs[hoveredDayIndex].dateLabel}:{' '}
                        <strong>{formatIndonesianNumber(dailyOutputs[hoveredDayIndex].outputPrs)} prs</strong> (
                        {Math.round(
                          (dailyOutputs[hoveredDayIndex].outputPrs / Math.max(1, dailyOutputs[hoveredDayIndex].targetPrs)) * 100
                        )}
                        %{dailyOutputs[hoveredDayIndex].isPartial ? ' · berjalan' : ''})
                      </span>
                      <span className="font-body text-body-sm text-light-on-surface-variant truncate max-w-xs">
                        {dailyOutputs[hoveredDayIndex].note}
                      </span>
                    </div>
                  ) : (
                    <>
                      <span className="font-label text-label-sm">{dailyOutputs[0]?.dateLabel ?? '-'}</span>
                      <span className="font-label text-label-sm">
                        {dailyOutputs[Math.floor(dailyOutputs.length / 2)]?.dateLabel ?? '-'}
                      </span>
                      <span className="font-label text-label-sm">
                        Terakhir ({dailyOutputs[dailyOutputs.length - 1]?.dateLabel ?? '-'})
                      </span>
                    </>
                  )}
                </div>
              </>
            )}
          </div>

          <footer className="border-t border-light-outline-variant pt-3">
            <p className="font-body text-body-sm text-light-on-surface-variant">
              {fullDays.length > 0 ? (
                <>
                  <strong className="text-light-on-surface">Catatan:</strong> {daysMetTarget} dari {fullDays.length} hari kerja penuh mencapai target; penurunan
                  output umumnya terjadi saat penggantian roll material.
                </>
              ) : (
                'Menunggu unggahan data output harian.'
              )}
            </p>
          </footer>
        </article>
      </section>

      {/* 4. Breakdown Sisa Label Belum Di-Print (Not Ready) */}
      <section
        aria-label="Breakdown Label Belum Print"
        className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md"
      >
        <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm">
          <div>
            <h2 className="font-headline text-headline-md text-light-on-surface">
              Breakdown Label Belum Print (Not Ready)
            </h2>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Komponen label berstatus <strong className="text-status-critical">Not ready</strong> pada{' '}
              <span className="tabular-nums font-semibold text-light-on-surface">{uniquePoWithNotReady} PO aktif</span>{' '}
              (total{' '}
              <span className="tabular-nums font-semibold text-light-on-surface">
                {formatIndonesianNumber(totalNotReadyQty)} pcs
              </span>
              )
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowItemCodeTable((v) => !v)}
              className="px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface-container-low hover:bg-light-surface-container font-label text-label-sm text-light-on-surface transition-colors whitespace-nowrap"
            >
              {showItemCodeTable ? 'Sembunyikan Detail Item' : 'Lihat Detail Item'}
            </button>
            <button
              type="button"
              onClick={() => {
                setLabelCategoryFilter('Semua');
                setActiveSection('tracking');
              }}
              className="px-3 py-1.5 rounded bg-brand-teal text-on-brand-teal font-label text-label-sm hover:opacity-90 transition-opacity whitespace-nowrap"
            >
              Tracking per PO
            </button>
          </div>
        </header>

        {/* 6 Label Category Summary Tiles (separated by hairline dividers, zero nested cards/pills) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 border-t border-l border-light-outline-variant">
          {categoryBreakdown.map((cat) => (
            <button
              key={cat.category}
              type="button"
              onClick={() => {
                setLabelCategoryFilter(cat.category);
                setActiveSection('tracking');
              }}
              className="text-left border-r border-b border-light-outline-variant hover:bg-light-surface-container-low/50 p-gutter-md flex flex-col justify-between gap-2 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-teal"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-label text-label-lg text-light-on-surface">{cat.category}</span>
                <span
                  className={`font-mono-num text-[11px] font-medium tabular-nums ${
                    cat.poCount > 0 ? 'text-status-warning' : 'text-status-safe'
                  }`}
                >
                  {cat.poCount > 0 ? `${cat.poCount} PO` : 'Semua siap'}
                </span>
              </div>

              <div className="flex items-baseline justify-between gap-2">
                <span className="font-kpi text-kpi-md text-light-on-surface tabular-nums">
                  {formatIndonesianNumber(cat.qtyPrs)}{' '}
                  <span className="text-body-sm font-normal text-light-on-surface-variant">pcs</span>
                </span>
                <span className="font-mono-num text-[11px] text-light-on-surface-variant tabular-nums">
                  {cat.sharePct}% dari sisa
                </span>
              </div>

              <div className="h-1.5 w-full bg-light-surface-container-low rounded-xs overflow-hidden">
                <div
                  className={cat.poCount > 0 ? 'h-full bg-status-warning' : 'h-full bg-status-safe'}
                  style={{ width: `${Math.max(cat.qtyPrs > 0 ? 6 : 0, cat.sharePct)}%` }}
                />
              </div>

              <div className="text-xs text-light-on-surface-variant truncate">
                {cat.topCodes.length > 0 ? (
                  <>
                    Item terbanyak:{' '}
                    <strong className="text-light-on-surface font-semibold tabular-nums">
                      {cat.topCodes.join(', ')}
                    </strong>
                  </>
                ) : (
                  <span>Seluruh item telah dicetak</span>
                )}
              </div>
            </button>
          ))}
        </div>

        {/* Rekap per Item Code Belum Di-Print */}
        {showItemCodeTable && (
          <div className="pt-gutter-sm flex flex-col gap-gutter-sm">
            <div className="flex items-center justify-between">
              <h3 className="font-label text-label-lg text-light-on-surface">
                Rekap per Item Code (Not Ready)
              </h3>
              <span className="font-mono-num text-[11px] text-light-on-surface-variant tabular-nums">
                {itemCodeSummary.length} item code
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
                    <th className="py-2 pr-3">Item Code</th>
                    <th className="py-2 px-3">Kategori</th>
                    <th className="py-2 px-3">Grup Printer</th>
                    <th className="py-2 px-3">PIC Seharusnya</th>
                    <th className="py-2 px-3 text-right">Jumlah PO</th>
                    <th className="py-2 px-3 text-right">Sisa Qty (pcs)</th>
                    <th className="py-2 pl-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
                  {itemCodeSummary.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-light-on-surface-variant">
                        Belum ada item label berstatus Not ready.
                      </td>
                    </tr>
                  ) : (
                    itemCodeSummary.map((row) => {
                    const eligiblePicNames =
                      pics
                        .filter((p) => p.primaryGroup === row.printerGroup)
                        .map((p) => p.name)
                        .join(', ') || `Grup ${row.printerGroup}`;
                    return (
                      <tr key={`${row.category}-${row.itemCode}-${row.printerGroup}`} className="hover:bg-light-surface-container-low/50">
                        <td className="py-2 pr-3 font-mono-num font-medium text-light-on-surface tabular-nums">
                          {row.itemCode}
                        </td>
                        <td className="py-2 px-3 text-light-on-surface">{row.category}</td>
                        <td className="py-2 px-3 text-light-on-surface-variant">
                          {row.printerGroup}
                        </td>
                        <td className="py-2 px-3 text-light-on-surface">
                          {eligiblePicNames}
                        </td>
                        <td className="py-2 px-3 text-right font-mono-num tabular-nums">{row.poCount} PO</td>
                        <td className="py-2 px-3 text-right font-mono-num tabular-nums font-semibold text-light-on-surface">
                          {formatIndonesianNumber(row.qtyPrs)}
                        </td>
                        <td className="py-2 pl-3 text-right">
                          <button
                            type="button"
                            onClick={() => {
                              setLabelCategoryFilter(row.category);
                              setActiveSection('tracking');
                            }}
                            className="font-label text-label-sm text-brand-teal hover:underline whitespace-nowrap"
                          >
                            Buka PO
                          </button>
                        </td>
                      </tr>
                    );
                  }))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
