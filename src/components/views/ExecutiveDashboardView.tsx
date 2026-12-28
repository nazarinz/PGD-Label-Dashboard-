import React, { useState } from 'react';
import {
  DAILY_CAPACITY_TARGET_PRS,
  useControlSystem,
} from '../../context/ControlSystemContext';
import {
  formatCompactJuta,
  formatIndonesianNumber,
  LABEL_CATEGORIES,
  TODAY_LABEL,
} from '../../data/initialData';
import type { LabelCategoryKey, NavSectionId } from '../../types';
import { NavIcon, type NavIconName } from '../NavIcon';
import { estimateClearanceCalendarDate } from '../../utils/workCalendar';

export function ExecutiveDashboardView() {
  const {
    setActiveSection,
    canImport,
    priorityBasisLabel,
    effectiveOnTimePct,
    urgentItemCount,
    urgentTotalPrs,
    csBlockedCount,
    materialRiskCount,
    totalBacklogPrs,
    maxClearanceGroup,
    printerGroups,
    poddQueueRisk,
    dailyOutputs: allDays,
    adjustments,
    orders,
    pics,
    materials,
    uploadHistory,
    setLabelCategoryFilter,
    todayIso,
    todayCalendarStatus,
    holidayIsoSet,
  } = useControlSystem();

  const dailyOutputs = allDays.slice(-14);
  const hasAnyData =
    orders.length > 0 ||
    dailyOutputs.length > 0 ||
    materials.length > 0 ||
    uploadHistory.length > 0 ||
    printerGroups.length > 0;

  const [queueUnit, setQueueUnit] = useState<'days' | 'prs'>('days');
  const [hoveredDayIndex, setHoveredDayIndex] = useState<number | null>(null);
  const [hoveredGroupId, setHoveredGroupId] = useState<string | null>(null);
  const [showItemCodeTable, setShowItemCodeTable] = useState<boolean>(false);

  const sortedGroups = [...printerGroups].sort((a, b) => b.queueDays - a.queueDays);
  const maxQueueDays = Math.max(1, ...sortedGroups.map((g) => g.queueDays));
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

  const latestOutput = dailyOutputs.at(-1);
  const latestAchievement = latestOutput?.targetPrs ? Math.round(latestOutput.outputPrs / latestOutput.targetPrs * 100) : null;
  const metrics: { label: string; value: string; detail: string; icon: NavIconName }[] = [
    { label: 'Order aktif', value: formatIndonesianNumber(adjustments.activeTrackingRows || orders.length),
      detail: adjustments.trackingDateLabel !== '-' ? `Tracking ${adjustments.trackingDateLabel}` : 'Tracking PO / SO', icon: 'assignment' },
    { label: `Aman terhadap ${priorityBasisLabel}`, value: orders.length ? `${effectiveOnTimePct}%` : '—',
      detail: `${formatIndonesianNumber(urgentItemCount)} order mendesak`, icon: 'event_available' },
    { label: 'Sisa cetak', value: formatIndonesianNumber(totalBacklogPrs),
      detail: `Pasang · ${printerGroups.length} grup printer`, icon: 'print' },
    { label: 'Output terakhir', value: latestOutput ? formatIndonesianNumber(latestOutput.outputPrs) : '—',
      detail: latestOutput ? [latestAchievement !== null && `${latestAchievement}% dari target`, latestOutput.dateLabel, latestOutput.isPartial && 'Berjalan'].filter(Boolean).join(' · ') : 'Belum ada laporan', icon: 'monitoring' },
  ];
  const priorities: { section: NavSectionId; title: string; detail: string; icon: NavIconName; count: number; unit: string; color: string }[] = [
    { section: 'mendesak', title: 'Order mendesak', detail: `${formatIndonesianNumber(urgentTotalPrs)} pasang sisa cetak`,
      icon: 'schedule', count: urgentItemCount, unit: 'order', color: 'bg-status-critical-container text-on-status-critical-container' },
    { section: 'special-label', title: 'Menunggu persetujuan CS', detail: `Tenggat ${priorityBasisLabel} dalam 7 hari kerja atau lewat`,
      icon: 'pending_actions', count: csBlockedCount, unit: 'order', color: 'bg-status-warning-container text-on-status-warning-container' },
    { section: 'stok-material', title: 'Stok material kritis', detail: 'Persediaan kurang dari 3 hari',
      icon: 'inventory_2', count: materialRiskCount, unit: 'material', color: 'bg-status-warning-container text-on-status-warning-container' },
  ];

  return (
    <div className="flex flex-col gap-5 sm:gap-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="mb-1.5 text-sm font-medium text-light-on-surface-variant">{TODAY_LABEL}{!todayCalendarStatus.isWorkday && ` · ${todayCalendarStatus.reason}`}</p>
          <h1 className="font-headline text-[clamp(1.8rem,4vw,2.6rem)] font-extrabold leading-tight tracking-[-0.045em]">
            Ringkasan produksi
          </h1>
        </div>
        {canImport && (
          <button type="button" onClick={() => setActiveSection('data-update')}
            className="inline-flex w-fit shrink-0 items-center gap-2 rounded-lg bg-brand-teal px-4 py-2.5 text-sm font-bold text-on-brand-teal hover:bg-[#075e56]">
            <NavIcon name="upload" /> Unggah laporan
          </button>
        )}
      </header>

      {(!hasAnyData || adjustments.isDataStale) && (
        <div role="status" className="flex items-center gap-3 rounded-lg bg-status-warning-container px-4 py-3 text-sm text-on-status-warning-container">
          <NavIcon name="info" />
          {hasAnyData ? `Tracking terakhir ${adjustments.trackingDateLabel}. Data berusia ${adjustments.trackingDaysOld} hari.`
            : 'Belum ada laporan produksi.'}
        </div>
      )}

      <section aria-label="Indikator produksi" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {metrics.map(({ label, value, detail, icon }) => (
          <article key={label} className="pgd-summary-card flex flex-col gap-2 p-3.5 sm:p-5">
            <div className="flex items-center gap-2 text-light-on-surface-variant">
              <span className="hidden place-items-center rounded-md bg-light-primary-container p-1.5 text-brand-teal sm:grid"><NavIcon name={icon} /></span>
              <h2 className="text-xs font-semibold sm:text-sm">{label}</h2>
            </div>
            <p className="font-headline text-[clamp(1.28rem,3vw,1.9rem)] font-extrabold tracking-tight tabular-nums">{value}</p>
            <p className="text-[11px] leading-5 text-light-on-surface-variant sm:text-xs">{detail}</p>
          </article>
        ))}
      </section>

      <section className="pgd-summary-card" aria-labelledby="priority-heading">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b border-light-outline-variant px-4 py-3.5 sm:px-5">
          <h2 id="priority-heading" className="font-headline text-lg font-extrabold">Perlu ditindaklanjuti</h2>
          <button type="button" onClick={() => setActiveSection('radar-risiko')}
            className="inline-flex items-center gap-1 text-xs font-bold text-brand-teal hover:underline sm:text-sm">
            Lihat semua risiko <NavIcon name="arrow_forward" />
          </button>
        </header>
        <div className="grid md:grid-cols-3">
          {priorities.map(({section, title, detail, icon, count, unit, color}, index) => (
            <button key={section} type="button" onClick={() => setActiveSection(section)}
              className={`flex min-w-0 items-start gap-3 rounded-none px-4 py-4 text-left hover:bg-light-surface-container-low sm:px-5 ${index ? 'border-t border-light-outline-variant md:border-l md:border-t-0' : ''}`}>
              <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg ${count ? color : 'bg-light-surface-container-low text-light-on-surface-variant'}`}><NavIcon name={icon} /></span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-bold">{title}</span>
                <span className="mt-0.5 block text-[11px] leading-4 text-light-on-surface-variant">{detail}</span>
                <span className="mt-1.5 block text-sm font-bold tabular-nums">{formatIndonesianNumber(count)} {unit}</span>
              </span>
              <span className="text-light-on-surface-variant"><NavIcon name="chevron_right" /></span>
            </button>
          ))}
        </div>
      </section>

      {/* 3. Hierarki Ketiga: 2 Grafik Utama */}
      <section aria-label="Grafik Beban dan Output" className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-stretch">
        {/* Grafik 1: Beban Antrean vs Kapasitas */}
        <article className="pgd-summary-card flex h-full flex-col justify-between gap-4 p-4 sm:p-5">
          <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-gutter-sm">
            <div>
              <h2 className="font-headline text-headline-md text-light-on-surface">
                Antrean per grup printer
              </h2>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                PO disorot jika perkiraan selesai cetak melewati 7 hari kerja sebelum PODD.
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
                      </div>
                      <span className="col-span-3 sm:col-span-2 text-right font-label text-label-lg text-light-on-surface tabular-nums whitespace-nowrap">
                        {queueUnit === 'days'
                          ? `${group.queueDays} hr`
                          : formatCompactJuta(group.queuePrs)}
                      </span>
                      {(poddQueueRisk.get(group.id) ?? 0) > 0 && (
                        <span className="col-start-4 col-span-9 text-xs font-semibold text-status-critical">
                          {formatIndonesianNumber(poddQueueRisk.get(group.id) ?? 0)} PO berisiko lewat batas PODD − 7
                        </span>
                      )}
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
                  Antrean terlama {maxClearanceGroup.name}, {maxClearanceGroup.queueDays} hari kerja
                  {maxClearanceGroup.queueDays > 0 ? ` · estimasi selesai ${maxClearanceEstimate.finishLabel}` : ''}
                </>
              ) : (
                'Belum ada beban cetak yang tercatat.'
              )}
            </p>
          </footer>
        </article>

        {/* Grafik 2: Output vs Target 14 Hari */}
        <article className="pgd-summary-card flex h-full flex-col justify-between gap-4 p-4 sm:p-5">
          <header className="flex items-start justify-between gap-gutter-sm">
            <div>
              <h2 className="font-headline text-headline-md text-light-on-surface">
                Output harian dan target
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
                  {daysMetTarget} dari {fullDays.length} hari kerja dengan laporan lengkap mencapai target.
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
              Rincian label belum dicetak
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
