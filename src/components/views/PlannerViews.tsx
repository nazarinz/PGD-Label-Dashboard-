import { displayOrderStatus, displayLabelType } from '../../utils/displayLabels';
import { CsCorrectionPanel } from '../CsCorrectionPanel';
import React, { useEffect, useState } from 'react';
import { useControlSystem } from '../../context/ControlSystemContext';
import { formatCompactJuta, formatIndonesianNumber } from '../../data/initialData';
import { PrinterGroupId } from '../../types';
import { formatBuyerDisplay } from '../../utils/buyerFormat';
import { OrderLabelBreakdownPanel, OrderLabelInlineSummary } from '../OrderLabelBreakdown';
import { WorkCalendarPanel } from '../WorkCalendarPanel';
import { estimateClearanceCalendarDate } from '../../utils/workCalendar';

export function MendesakView() {
  const {
    orders,
    pics,
    priorityBasisLabel,
    urgentItemCount,
    urgentTotalPrs,
    assignPicToOrder,
    assignPicToLabelComponent,
    markOrderCompleted,
    logOrderProgress,
    markLabelComponentPrinted,
  } = useControlSystem();

  const [filterType, setFilterType] = useState<'semua' | 'lewat-podd' | 'kritis'>('semua');
  const [search, setSearch] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [page, setPage] = useState<number>(1);
  const pageSize = 50;

  useEffect(() => {
    setPage(1);
  }, [filterType, search]);

  const urgentOrders = orders.filter((o) => {
    if (o.status === 'Selesai') return false;
    const isUrgent = o.urgency === 'lewat-podd' || o.urgency === 'kritis';
    if (!isUrgent) return false;
    if (filterType !== 'semua' && o.urgency !== filterType) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        o.poNumber.toLowerCase().includes(q) ||
        o.soNumber.toLowerCase().includes(q) ||
        o.buyer.toLowerCase().includes(q) ||
        formatBuyerDisplay(o).toLowerCase().includes(q) ||
        o.styleCode.toLowerCase().includes(q) ||
        (o.gpsCustNo?.toLowerCase().includes(q) ?? false) ||
        (o.siCode?.toLowerCase().includes(q) ?? false) ||
        (o.modelName?.toLowerCase().includes(q) ?? false) ||
        o.labelType.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const totalUrgentPages = Math.max(1, Math.ceil(urgentOrders.length / pageSize));
  const safeUrgentPage = Math.min(page, totalUrgentPages);
  const visibleUrgentOrders = urgentOrders.slice((safeUrgentPage - 1) * pageSize, safeUrgentPage * pageSize);

  return (
    <div className="flex flex-col gap-section">
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">Urgent Orders</h1>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Pending print urgent: <strong className="text-status-critical tabular-nums">{urgentItemCount} item</strong>{' '}
            ({formatIndonesianNumber(urgentTotalPrs)} prs) melewati {priorityBasisLabel} atau mendekati deadline
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <div className="inline-flex rounded border border-light-outline-variant p-0.5 bg-light-surface-container-low">
            {(
              [
                { id: 'semua', label: 'All' },
                { id: 'lewat-podd', label: `Melewati ${priorityBasisLabel}` },
                { id: 'kritis', label: 'Critical ≤ 2 Workdays' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterType(tab.id)}
                className={`px-3 py-1.5 rounded-sm font-label text-label-sm whitespace-nowrap transition-colors ${
                  filterType === tab.id
                    ? 'bg-light-surface-container-lowest text-light-on-surface'
                    : 'text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-sm">
          <label className="relative flex-1 max-w-md">
            <span className="sr-only">Cari PO, SO, atau buyer</span>
            <span className="material-symbols-outlined text-[18px] text-light-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2">
              search
            </span>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Cari PO, SO, buyer, atau label..."
              className="w-full pl-9 pr-3 py-2 rounded border border-light-outline-variant bg-light-surface text-body-sm text-light-on-surface focus:outline-none focus:border-brand-teal"
            />
          </label>
          <span className="font-label text-label-sm text-light-on-surface-variant tabular-nums">
            {urgentOrders.length} batch ditampilkan
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
                <th className="py-2.5 pr-3 font-medium">PO / SO</th>
                <th className="py-2.5 px-3 font-medium">Buyer &amp; Label</th>
                <th className="py-2.5 px-3 font-medium">Group</th>
                <th className="py-2.5 px-3 text-right font-medium">Print Backlog</th>
                <th className="py-2.5 px-3 font-medium">{priorityBasisLabel}</th>
                <th className="py-2.5 px-3 font-medium">PIC</th>
                <th className="py-2.5 pl-3 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
              {visibleUrgentOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-light-on-surface-variant">
                    Tidak ada order mendesak yang cocok dengan filter ini.
                  </td>
                </tr>
              ) : (
                visibleUrgentOrders.map((ord) => {
                  const remaining = Math.max(0, ord.qtyPrs - ord.printedPrs);
                  const isExpanded = Boolean(expandedIds[ord.id]);
                  const notReadyCount = (ord.labelBreakdown ?? []).filter(
                    (b) => b.status === 'Not ready'
                  ).length;

                  return (
                    <React.Fragment key={ord.id}>
                      <tr className="hover:bg-light-surface-container-low/60 align-top">
                        <td className="py-3 pr-3">
                          <div className="font-label text-label-lg text-light-on-surface tabular-nums">{ord.poNumber}</div>
                          <div className="text-light-on-surface-variant tabular-nums">{ord.soNumber}</div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-semibold text-light-on-surface">
                            {formatBuyerDisplay(ord)}
                            {ord.modelName ? ` · ${ord.modelName}` : ''}
                          </div>
                          <div className="text-light-on-surface-variant">{displayLabelType(ord.labelType)}</div>
                          <OrderLabelInlineSummary order={ord} />
                          {ord.notes && (
                            <div className="text-xs text-status-warning mt-1">{ord.notes}</div>
                          )}
                        </td>
                        <td className="py-3 px-3 font-label text-label-sm whitespace-nowrap">{ord.printerGroup}</td>
                        <td className="py-3 px-3 text-right tabular-nums">
                          <div className="font-semibold text-light-on-surface">{formatIndonesianNumber(remaining)} prs</div>
                          <div className="text-xs text-light-on-surface-variant">
                            dari {formatIndonesianNumber(ord.qtyPrs)}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`font-label text-label-sm tabular-nums ${
                              ord.daysDelta < 0 ? 'text-status-critical' : 'text-status-warning'
                            }`}
                          >
                            {ord.daysDelta < 0
                              ? `Melewati ${Math.abs(ord.daysDelta)} hari kerja`
                              : ord.daysDelta === 0
                              ? 'Hari ini'
                              : `+${ord.daysDelta} hari kerja`}
                          </span>
                          <div className="text-xs text-light-on-surface-variant tabular-nums">
                            {ord.priorityDate ?? ord.poddDate}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          {(() => {
                            const eligiblePics = pics.filter((p) => p.primaryGroup === ord.printerGroup);
                            const validPicId =
                              ord.assignedPicId && eligiblePics.some((p) => p.id === ord.assignedPicId)
                                ? ord.assignedPicId
                                : eligiblePics.length === 1
                                ? eligiblePics[0].id
                                : '';
                            return (
                              <select
                                aria-label={`Pilih PIC untuk ${ord.poNumber}`}
                                value={validPicId}
                                onChange={(e) => assignPicToOrder(ord.id, e.target.value)}
                                className="rounded border border-light-outline-variant bg-light-surface-container-lowest px-2 py-1 text-xs text-light-on-surface focus:outline-none focus:border-brand-teal"
                              >
                                <option value="" disabled>
                                  Pilih PIC ({ord.printerGroup})...
                                </option>
                                {eligiblePics.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name} ({p.primaryGroup})
                                  </option>
                                ))}
                              </select>
                            );
                          })()}
                        </td>
                        <td className="py-3 pl-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedIds((prev) => ({ ...prev, [ord.id]: !prev[ord.id] }))
                              }
                              className={`px-2.5 py-1 rounded border font-label text-label-sm ${
                                isExpanded
                                  ? 'bg-brand-teal text-on-brand-teal border-brand-teal'
                                  : 'border-light-outline-variant bg-light-surface-container-low hover:bg-light-surface-container text-light-on-surface'
                              }`}
                            >
                              {isExpanded ? 'Tutup' : `Label (${notReadyCount})`}
                            </button>
                            <button
                              type="button"
                              onClick={() => logOrderProgress(ord.id, Math.min(10000, remaining))}
                              className="px-2.5 py-1 rounded border border-light-outline-variant bg-light-surface-container-low hover:bg-light-surface-container font-label text-label-sm text-light-on-surface"
                            >
                              +10 rb
                            </button>
                            <button
                              type="button"
                              onClick={() => markOrderCompleted(ord.id)}
                              className="px-2.5 py-1 rounded bg-brand-teal text-on-brand-teal hover:opacity-90 font-label text-label-sm"
                            >
                              Selesai
                            </button>
                          </div>
                        </td>
                      </tr>
                      {isExpanded && (
                        <tr>
                          <td colSpan={7} className="pb-4 pt-1 px-2">
                            <OrderLabelBreakdownPanel
                              order={ord}
                              pics={pics}
                              onAssignComponentPic={assignPicToLabelComponent}
                              onMarkPrinted={markLabelComponentPrinted}
                            />
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {totalUrgentPages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-light-outline-variant text-xs text-light-on-surface-variant">
            <span className="tabular-nums">
              Menampilkan {(safeUrgentPage - 1) * pageSize + 1}–{Math.min(safeUrgentPage * pageSize, urgentOrders.length)} dari{' '}
              {formatIndonesianNumber(urgentOrders.length)} PO
            </span>
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                disabled={safeUrgentPage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded border border-light-outline-variant bg-light-surface hover:bg-light-surface-container-low disabled:opacity-40 font-label text-label-sm text-light-on-surface"
              >
                Previous
              </button>
              <span className="px-2 tabular-nums font-label text-label-sm text-light-on-surface">
                {safeUrgentPage} / {totalUrgentPages}
              </span>
              <button
                type="button"
                disabled={safeUrgentPage >= totalUrgentPages}
                onClick={() => setPage((p) => Math.min(totalUrgentPages, p + 1))}
                className="px-2.5 py-1 rounded border border-light-outline-variant bg-light-surface hover:bg-light-surface-container-low disabled:opacity-40 font-label text-label-sm text-light-on-surface"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function DeadlineLabelView() {
  const {
    orders,
    pics,
    priorityBasisLabel,
    assignPicToLabelComponent,
    markLabelComponentPrinted,
  } = useControlSystem();
  const [windowFilter, setWindowFilter] = useState<'semua' | 'lewat' | '3hari' | '7hari'>('semua');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [page, setPage] = useState<number>(1);
  const pageSize = 50;

  useEffect(() => {
    setPage(1);
  }, [windowFilter]);

  const sorted = [...orders]
    .filter((o) => o.status !== 'Selesai')
    .filter((o) => {
      if (windowFilter === 'lewat') return o.daysDelta < 0;
      if (windowFilter === '3hari') return o.daysDelta >= 0 && o.daysDelta <= 3;
      if (windowFilter === '7hari') return o.daysDelta > 3 && o.daysDelta <= 7;
      return true;
    })
    .sort((a, b) => a.daysDelta - b.daysDelta);

  const totalDeadlinePages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const safeDeadlinePage = Math.min(page, totalDeadlinePages);
  const visibleSorted = sorted.slice((safeDeadlinePage - 1) * pageSize, safeDeadlinePage * pageSize);

  return (
    <div className="flex flex-col gap-section">
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">Label Deadline</h1>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Prioritas print label berdasarkan {priorityBasisLabel}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <div className="inline-flex flex-wrap rounded border border-light-outline-variant p-0.5 bg-light-surface-container-low">
            {(
              [
                { id: 'semua', label: 'All' },
                { id: 'lewat', label: `Melewati ${priorityBasisLabel}` },
                { id: '3hari', label: '0–3 Workdays' },
                { id: '7hari', label: '4–7 Workdays' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setWindowFilter(f.id)}
                className={`px-3 py-1.5 rounded-sm font-label text-label-sm whitespace-nowrap ${
                  windowFilter === f.id
                    ? 'bg-light-surface-container-lowest text-light-on-surface'
                    : 'text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
              <th className="py-2.5 pr-3 font-medium">Label Deadline</th>
              <th className="py-2.5 px-3 font-medium">Acuan {priorityBasisLabel}</th>
              <th className="py-2.5 px-3 font-medium">PO / Style</th>
              <th className="py-2.5 px-3 font-medium">Buyer, Material &amp; Pending Labels</th>
              <th className="py-2.5 px-3 font-medium">Group</th>
              <th className="py-2.5 px-3 text-right font-medium">Progress</th>
              <th className="py-2.5 pl-3 text-right font-medium">Detail</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
            {visibleSorted.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-light-on-surface-variant">
                  {orders.length === 0
                    ? 'Belum ada data PO yang diunggah.'
                    : 'Tidak ada order aktif pada filter deadline ini.'}
                </td>
              </tr>
            ) : (
              visibleSorted.map((ord) => {
              const pct = ord.qtyPrs > 0 ? Math.round((ord.printedPrs / ord.qtyPrs) * 100) : 0;
              const isExpanded = Boolean(expandedIds[ord.id]);
              const notReadyCount = (ord.labelBreakdown ?? []).filter(
                (b) => b.status === 'Not ready'
              ).length;

              return (
                <React.Fragment key={ord.id}>
                  <tr className="hover:bg-light-surface-container-low/60 align-top">
                    <td className="py-3 pr-3 tabular-nums font-semibold text-light-on-surface whitespace-nowrap">
                      {ord.deadlineLabelDate}
                    </td>
                    <td className="py-3 px-3 tabular-nums text-light-on-surface-variant whitespace-nowrap">
                      <div className="font-medium text-light-on-surface">
                        {ord.priorityDate ?? ord.poddDate}
                      </div>
                      {priorityBasisLabel === 'LPD' ? (
                        <div className="text-xs text-light-on-surface-variant">
                          PODD {ord.poddDate}
                        </div>
                      ) : ord.lpdDate ? (
                        <div className="text-xs text-light-on-surface-variant">
                          LPD {ord.lpdDate}
                        </div>
                      ) : null}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-label text-label-lg text-light-on-surface tabular-nums">{ord.poNumber}</div>
                      <div className="text-light-on-surface-variant">{ord.styleCode}</div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold">
                        {formatBuyerDisplay(ord)}
                        {ord.modelName ? ` · ${ord.modelName}` : ''}
                      </div>
                      <div className="text-xs text-light-on-surface-variant">{ord.materialCode}</div>
                      <OrderLabelInlineSummary order={ord} />
                    </td>
                    <td className="py-3 px-3 font-label text-label-sm">{ord.printerGroup}</td>
                    <td className="py-3 px-3 text-right tabular-nums">
                      <div>
                        {formatIndonesianNumber(ord.printedPrs)} / {formatIndonesianNumber(ord.qtyPrs)}
                      </div>
                      <div className="text-xs text-light-on-surface-variant">
                        {displayOrderStatus(ord.status)}
                      </div>
                      <div className="w-24 ml-auto h-1.5 bg-light-surface-container-low rounded-xs mt-1 overflow-hidden">
                        <div className="h-full bg-brand-teal" style={{ width: `${Math.min(100, pct)}%` }} />
                      </div>
                    </td>
                    <td className="py-3 pl-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedIds((prev) => ({ ...prev, [ord.id]: !prev[ord.id] }))
                        }
                        className={`px-2.5 py-1 rounded border font-label text-label-sm ${
                          isExpanded
                            ? 'bg-brand-teal text-on-brand-teal border-brand-teal'
                            : 'border-light-outline-variant bg-light-surface-container-low hover:bg-light-surface-container text-light-on-surface'
                        }`}
                      >
                        {isExpanded ? 'Tutup' : `Label (${notReadyCount})`}
                      </button>
                    </td>
                  </tr>
                  {isExpanded && (
                    <tr>
                      <td colSpan={7} className="pb-4 pt-1 px-2">
                        <OrderLabelBreakdownPanel
                          order={ord}
                          pics={pics}
                          onAssignComponentPic={assignPicToLabelComponent}
                          onMarkPrinted={markLabelComponentPrinted}
                        />
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            }))}
          </tbody>
        </table>

        {totalDeadlinePages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 mt-3 border-t border-light-outline-variant text-xs text-light-on-surface-variant">
            <span className="tabular-nums">
              Menampilkan {(safeDeadlinePage - 1) * pageSize + 1}–{Math.min(safeDeadlinePage * pageSize, sorted.length)} dari{' '}
              {formatIndonesianNumber(sorted.length)} PO
            </span>
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                disabled={safeDeadlinePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded border border-light-outline-variant bg-light-surface hover:bg-light-surface-container-low disabled:opacity-40 font-label text-label-sm text-light-on-surface"
              >
                Previous
              </button>
              <span className="px-2 tabular-nums font-label text-label-sm text-light-on-surface">
                {safeDeadlinePage} / {totalDeadlinePages}
              </span>
              <button
                type="button"
                disabled={safeDeadlinePage >= totalDeadlinePages}
                onClick={() => setPage((p) => Math.min(totalDeadlinePages, p + 1))}
                className="px-2.5 py-1 rounded border border-light-outline-variant bg-light-surface hover:bg-light-surface-container-low disabled:opacity-40 font-label text-label-sm text-light-on-surface"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function JadwalTargetView() {
  const {
    printerGroups,
    poddQueueRisk,
    revision,
    todayIso,
    holidayIsoSet,
    workingDaysPerWeek,
  } = useControlSystem();
  const [fromGroup, setFromGroup] = useState<PrinterGroupId>('ADTP');
  const [toGroup, setToGroup] = useState<PrinterGroupId>('RFID');
  const [amountPrs, setAmountPrs] = useState<number>(250000);

  const [simulation, setSimulation] = useState<typeof printerGroups | null>(null);
  useEffect(() => { setSimulation(null); }, [revision]);
  const available = printerGroups.find(g => g.id === fromGroup)?.queuePrs ?? 0;
  const valid = fromGroup !== toGroup && Number.isSafeInteger(amountPrs) && amountPrs > 0 &&
    amountPrs <= available && printerGroups.some(g => g.id === toGroup);
  const handleTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setSimulation(printerGroups.map(g => {
      if (g.id !== fromGroup && g.id !== toGroup) return g;
      const queuePrs = g.queuePrs + (g.id === fromGroup ? -amountPrs : amountPrs);
      return { ...g, queuePrs, queueDays: Math.ceil(queuePrs / Math.max(1, g.dailyCapacityPrs)) };
    }));
  };

  return (
    <div className="flex flex-col gap-section">
      <header>
        <h1 className="font-headline text-headline-lg text-light-on-surface">Capacity Planning</h1>
        <p className="font-body text-body-sm text-light-on-surface-variant">
          Estimasi memakai {workingDaysPerWeek} hari kerja/minggu. Sorotan muncul jika cetak diperkirakan selesai lewat 7 hari kerja sebelum PODD.
        </p>
      </header>

      {printerGroups.length === 0 ? (
        <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-8 text-center text-body-sm text-light-on-surface-variant">
          Belum ada data kapasitas printer group. Silakan unggah data pada menu Update Data terlebih dahulu.
        </section>
      ) : (
        <>
          <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-gutter-md">
            {simulation && <button type="button" className="col-span-full text-brand-teal" onClick={() => setSimulation(null)}>Simulasi aktif · Kembali ke data aktual</button>}
            {(simulation ?? printerGroups).map((grp) => {
              const riskCount = poddQueueRisk.get(grp.id) ?? 0;
              const est = estimateClearanceCalendarDate(todayIso, grp.queueDays, holidayIsoSet);
              return (
                <article
                  key={grp.id}
                  className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-md flex flex-col gap-gutter-sm"
                >
                  <span className="font-headline text-headline-md text-light-on-surface">{grp.name}</span>
                  <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums">{grp.queueDays} hari kerja</p>
                  <p className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                    Pending Print: {formatCompactJuta(grp.queuePrs)} prs
                  </p>
                  {grp.queueDays > 0 && (
                    <p className="font-mono-num text-[11px] text-brand-teal tabular-nums">
                      Est. Finish: {est.finishLabel}
                      {est.skippedHolidays > 0 ? ` (lewati ${est.skippedHolidays} tgl merah)` : ''}
                    </p>
                  )}
                  <div className="pt-2 border-t border-light-outline-variant flex items-center justify-between text-xs mt-auto">
                    <span className="text-light-on-surface-variant tabular-nums">
                      {grp.machinesActive}/{grp.machinesTotal} mesin · {formatIndonesianNumber(grp.dailyCapacityPrs)}/hari
                    </span>
                    <span className={riskCount ? 'font-semibold text-status-critical' : 'font-semibold text-status-safe'}>
                      {riskCount ? `${riskCount} PO at risk` : 'On Track'}
                    </span>
                  </div>
                </article>
              );
            })}
          </section>

          <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
            <div>
              <h2 className="font-headline text-headline-md text-light-on-surface">Capacity Simulation</h2>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                Simulasi lokal ini hanya mengubah estimasi antrean. Assignment PO dan PIC tetap sama. Maksimal {formatIndonesianNumber(available)} prs dari {fromGroup}.
              </p>
            </div>

            <form onSubmit={handleTransfer} className="grid grid-cols-1 sm:grid-cols-4 gap-gutter-md items-end">
              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-light-on-surface-variant">From Group</span>
                <select
                  value={fromGroup}
                  onChange={(e) => setFromGroup(e.target.value as PrinterGroupId)}
                  className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 text-body-sm"
                >
                  {printerGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.queueDays} hari kerja)
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-light-on-surface-variant">To Group</span>
                <select
                  value={toGroup}
                  onChange={(e) => setToGroup(e.target.value as PrinterGroupId)}
                  className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 text-body-sm"
                >
                  {printerGroups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name} ({g.queueDays} hari kerja)
                    </option>
                  ))}
                </select>
              </label>

              <label className="flex flex-col gap-1">
                <span className="font-label text-label-sm text-light-on-surface-variant">Qty (prs)</span>
                <input
                  type="number"
                  min={10000}
                  step={10000}
                  value={amountPrs}
                  onChange={(e) => setAmountPrs(Number(e.target.value))}
                  className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 text-body-sm tabular-nums"
                />
              </label>

              <button
                type="submit"
                disabled={!valid}
                className="px-4 py-2 rounded bg-brand-teal text-on-brand-teal font-label text-label-lg hover:opacity-90 disabled:opacity-40 transition-opacity whitespace-nowrap"
              >
                Simulasikan
              </button>
            </form>
          </section>
        </>
      )}

      <WorkCalendarPanel />
    </div>
  );
}

export function PenugasanPicView() {
  const { pics, orders, assignPicToOrder, setSelectedPicId, setActiveSection } = useControlSystem();
  const [page, setPage] = useState<number>(1);
  const pageSize = 50;
  const activeOrders = orders.filter((o) => o.status !== 'Selesai');
  const totalPages = Math.max(1, Math.ceil(activeOrders.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const visibleActiveOrders = activeOrders.slice((safePage - 1) * pageSize, safePage * pageSize);

  return (
    <div className="flex flex-col gap-section">
      <header>
        <h1 className="font-headline text-headline-lg text-light-on-surface">PIC Assignment</h1>
        <p className="font-body text-body-sm text-light-on-surface-variant">
          Assign batch print ke PIC per shift dan monitor daily output.
        </p>
      </header>

      {pics.length === 0 ? (
        <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-8 text-center text-body-sm text-light-on-surface-variant">
          Belum ada data PIC. Silakan unggah laporan Printer &amp; Material atau file JSON Python ETL pada menu Update Data.
        </section>
      ) : (
        <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter-md">
          {pics.map((pic) => {
          const assignedOrders = orders.filter(
            (o) =>
              o.status !== 'Selesai' &&
              (o.assignedPicId === pic.id ||
                (o.labelBreakdown ?? []).some(
                  (b) => b.status === 'Not ready' && b.assignedPicId === pic.id
                ))
          );
          const pct = pic.dailyTargetPrs > 0 ? Math.round((pic.todayOutputPrs / pic.dailyTargetPrs) * 100) : 0;
          return (
            <article
              key={pic.id}
              className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-md flex flex-col gap-gutter-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="font-headline text-headline-md text-light-on-surface">{pic.name}</h2>
                  <p className="font-body text-body-sm text-light-on-surface-variant">
                    {pic.primaryGroup} · {pic.machineCode}
                  </p>
                  <p className="text-xs text-light-on-surface-variant">{pic.shift}</p>
                </div>
                <span className="font-label text-label-sm text-brand-teal tabular-nums shrink-0">
                  {assignedOrders.length} batch
                </span>
              </div>

              <div className="flex flex-col gap-1 mt-1">
                <div className="flex items-center justify-between text-xs tabular-nums">
                  <span className="text-light-on-surface-variant">Today’s Output</span>
                  <span className="font-semibold text-light-on-surface">
                    {formatIndonesianNumber(pic.todayOutputPrs)} / {formatIndonesianNumber(pic.dailyTargetPrs)} ({pct}%)
                  </span>
                </div>
                <div className="h-2 bg-light-surface-container-low rounded-xs overflow-hidden">
                  <div className="h-full bg-brand-teal" style={{ width: `${Math.min(100, pct)}%` }} />
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  setSelectedPicId(pic.id);
                  setActiveSection('mode-pic');
                }}
                className="mt-2 w-full py-2 rounded border border-light-outline-variant hover:bg-light-surface-container-low font-label text-label-sm text-brand-teal transition-colors"
              >
                Buka PIC Mode · {pic.name.split(' ')[0]}
              </button>
            </article>
          );
        })}
        </section>
      )}

      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        <h2 className="font-headline text-headline-md text-light-on-surface">Active Order Assignment</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
                <th className="py-2 pr-3 font-medium">PO Number</th>
                <th className="py-2 px-3 font-medium">Buyer &amp; Label</th>
                <th className="py-2 px-3 font-medium">Group</th>
                <th className="py-2 px-3 text-right font-medium">Qty</th>
                <th className="py-2 pl-3 font-medium">PIC</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
              {visibleActiveOrders.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-light-on-surface-variant">
                    Belum ada order aktif yang perlu ditugaskan.
                  </td>
                </tr>
              ) : (
                visibleActiveOrders.map((ord) => {
                const eligiblePics = pics.filter((p) => p.primaryGroup === ord.printerGroup);
                const validPicId =
                  ord.assignedPicId && eligiblePics.some((p) => p.id === ord.assignedPicId)
                    ? ord.assignedPicId
                    : eligiblePics.length === 1
                    ? eligiblePics[0].id
                    : '';
                return (
                  <tr key={ord.id}>
                    <td className="py-2.5 pr-3 font-label text-label-lg tabular-nums">{ord.poNumber}</td>
                    <td className="py-2.5 px-3">
                      {formatBuyerDisplay(ord)} — {displayLabelType(ord.labelType)}
                    </td>
                    <td className="py-2.5 px-3 font-label text-label-sm">{ord.printerGroup}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">{formatIndonesianNumber(ord.qtyPrs)}</td>
                    <td className="py-2.5 pl-3">
                      <select
                        aria-label={`Tugaskan PIC untuk ${ord.poNumber}`}
                        value={validPicId}
                        onChange={(e) => assignPicToOrder(ord.id, e.target.value)}
                        className="rounded border border-light-outline-variant bg-light-surface px-2.5 py-1 text-xs"
                      >
                        <option value="" disabled>
                          Pilih PIC ({ord.printerGroup})...
                        </option>
                        {eligiblePics.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.primaryGroup})
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                );
              }))}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-light-outline-variant text-xs text-light-on-surface-variant">
            <span className="tabular-nums">
              Menampilkan {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, activeOrders.length)} dari{' '}
              {formatIndonesianNumber(activeOrders.length)} PO aktif
            </span>
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded border border-light-outline-variant bg-light-surface hover:bg-light-surface-container-low disabled:opacity-40 font-label text-label-sm text-light-on-surface"
              >
                Previous
              </button>
              <span className="px-2 tabular-nums font-label text-label-sm text-light-on-surface">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-2.5 py-1 rounded border border-light-outline-variant bg-light-surface hover:bg-light-surface-container-low disabled:opacity-40 font-label text-label-sm text-light-on-surface"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

export function SpecialLabelView() {
  const { orders, priorityBasisLabel, escalateOrResolveCs, canManageOperations } = useControlSystem();
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<'N' | 'Y' | 'all'>('N');
  const [query, setQuery] = useState('');
  const pageSize = 50;
  const specialOrders = orders.filter((order) => order.isSpecialLabel || order.csReady === 'N');
  const pending = specialOrders.filter((order) => order.csReady === 'N');
  const approvedCount = specialOrders.length - pending.length;
  const remaining = pending.reduce((total, order) => total + Math.max(0, order.qtyPrs - order.printedPrs), 0);
  const search = query.trim().toLowerCase();
  const matchingOrders = specialOrders.filter((order) =>
    (statusFilter === 'all' || order.csReady === statusFilter)
    && (!search || [order.poNumber, order.soNumber, order.buyer].some((value) => value.toLowerCase().includes(search)))
  ).sort((a, b) => a.daysDelta - b.daysDelta);
  const totalPages = Math.max(1, Math.ceil(matchingOrders.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const visibleSpecialOrders = matchingOrders.slice((safePage - 1) * pageSize, safePage * pageSize);

  return (
    <div className="flex flex-col gap-section">
      <header>
        <h1 className="font-headline text-headline-lg text-light-on-surface">Special Label (CS)</h1>
        <p className="font-body text-body-sm text-light-on-surface-variant">
          Lihat persetujuan artwork dan data variabel sebelum label dicetak.
        </p>
      </header>

      <section className="grid grid-cols-2 gap-3">
        <article className="pgd-summary-card p-3.5 sm:p-5">
          <p className="font-label text-label-sm text-status-warning">Pending Approval (CS = N)</p>
          <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums mt-1">
            {formatIndonesianNumber(pending.length)} baris order
          </p>
          <p className="text-sm text-light-on-surface-variant">{formatIndonesianNumber(remaining)} prs sisa cetak</p>
        </article>
        <article className="pgd-summary-card p-3.5 sm:p-5">
          <p className="font-label text-label-sm text-status-safe">Approved (CS = Y)</p>
          <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums mt-1">
            {formatIndonesianNumber(approvedCount)} baris order
          </p>
        </article>
      </section>

      <section className="pgd-summary-card flex flex-col gap-4 p-4 sm:p-5">
        <h2 className="font-headline text-headline-md text-light-on-surface">
          {statusFilter === 'N' ? 'PO menunggu persetujuan CS' : statusFilter === 'Y' ? 'PO disetujui CS' : 'Semua PO Special Label'}
        </h2>
        <div className="flex flex-wrap items-end gap-3">
          <div role="group" aria-label="Filter status CS" className="flex flex-wrap gap-1">
            {(['N', 'Y', 'all'] as const).map((filter) => (
              <button key={filter} type="button" aria-pressed={statusFilter === filter}
                className={`rounded border border-light-outline-variant px-3 py-2 text-sm ${statusFilter === filter ? 'bg-brand-teal text-on-brand-teal' : ''}`}
                onClick={() => { setStatusFilter(filter); setPage(1); }}>
                {filter === 'all' ? 'Semua' : `CS = ${filter}`}
              </button>
            ))}
          </div>
          <label className="flex flex-col gap-1 text-sm">
            Cari PO, SO, atau buyer
            <input value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }}
              className="rounded border border-light-outline-variant bg-light-surface px-3 py-2" />
          </label>
        </div>
        <div className="overflow-x-auto rounded-lg border border-light-outline-variant" tabIndex={0} aria-label="Tabel pesanan Special Label">
          <table className="w-full min-w-[660px] border-collapse text-left">
            <thead className="bg-light-surface-container-low">
              <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
                <th className="px-3 py-2.5 font-medium">PO / SO</th>
                <th className="py-2.5 px-3 font-medium">Buyer &amp; Label Detail</th>
                <th className="py-2.5 px-3 text-right font-medium">Qty (prs)</th>
                <th className="py-2.5 px-3 font-medium">Sisa {priorityBasisLabel}</th>
                <th className="py-2.5 px-3 font-medium">Status CS</th>
                <th className="py-2.5 pl-3 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
              {visibleSpecialOrders.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-light-on-surface-variant">
                    {orders.length === 0
                      ? 'Belum ada data PO yang diunggah.'
                      : 'Tidak ada PO yang cocok dengan filter.'}
                  </td>
                </tr>
              ) : (
                visibleSpecialOrders.map((ord) => (
                <tr key={ord.id}>
                  <td className="px-3 py-3">
                    <div className="font-label text-label-lg tabular-nums">{ord.poNumber}</div>
                    <div className="text-light-on-surface-variant tabular-nums">{ord.soNumber}</div>
                  </td>
                  <td className="py-3 px-3">
                    <div className="font-semibold text-light-on-surface">{formatBuyerDisplay(ord)}</div>
                    <div className="text-light-on-surface-variant">{displayLabelType(ord.labelType)}</div>
                    {ord.notes && (
                      <details className="mt-1 max-w-[32ch] text-xs text-light-on-surface-variant">
                        <summary className="cursor-pointer text-brand-teal">Lihat catatan</summary>
                        <p className="mt-1">{ord.notes}</p>
                      </details>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right tabular-nums font-semibold">
                    {formatIndonesianNumber(ord.qtyPrs)}
                  </td>
                  <td className="py-3 px-3 tabular-nums">{ord.daysDelta < 0 ? `Lewat ${-ord.daysDelta} hari kerja` : ord.daysDelta === 0 ? 'Hari ini' : `${ord.daysDelta} hari kerja lagi`}</td>
                  <td className="px-3 py-3">
                    <span className={`inline-flex whitespace-nowrap rounded px-2 py-1 text-xs font-bold ${ord.csReady === 'N'
                      ? 'bg-status-warning-container text-on-status-warning-container'
                      : 'bg-status-safe-container text-on-status-safe-container'}`}>CS = {ord.csReady}</span>
                  </td>
                  <td className="px-3 py-3 text-right whitespace-nowrap">
                    {ord.csReady === 'N' && canManageOperations ? (
                      <div className="inline-flex gap-2">
                        <button
                          type="button"
                          onClick={() => escalateOrResolveCs(ord.id, 'escalate')}
                          className="px-3 py-1.5 rounded bg-status-warning text-on-status-warning font-label text-label-sm hover:opacity-90"
                        >
                          Escalate CS
                        </button>
                        <button
                          type="button"
                          onClick={() => escalateOrResolveCs(ord.id, 'approve')}
                          className="px-3 py-1.5 rounded bg-brand-teal text-on-brand-teal font-label text-label-sm hover:opacity-90"
                        >
                          Approve
                        </button>
                      </div>
                    ) : (
                      <span className="font-label text-label-sm text-status-safe">{ord.csReady === 'Y' ? 'Disetujui' : 'Menunggu CS'}</span>
                    )}
                  </td>
                </tr>
              )))}
            </tbody>
          </table>
        </div>

        {totalPages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-light-outline-variant text-xs text-light-on-surface-variant">
            <span className="tabular-nums">
              Menampilkan {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, matchingOrders.length)} dari{' '}
              {formatIndonesianNumber(matchingOrders.length)} baris
            </span>
            <div className="inline-flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="px-2.5 py-1 rounded border border-light-outline-variant bg-light-surface hover:bg-light-surface-container-low disabled:opacity-40 font-label text-label-sm text-light-on-surface"
              >
                Previous
              </button>
              <span className="px-2 tabular-nums font-label text-label-sm text-light-on-surface">
                {safePage} / {totalPages}
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="px-2.5 py-1 rounded border border-light-outline-variant bg-light-surface hover:bg-light-surface-container-low disabled:opacity-40 font-label text-label-sm text-light-on-surface"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </section>
      <CsCorrectionPanel />
    </div>
  );
}
