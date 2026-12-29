import { displayOrderStatus, displayUploadStatus } from '../../utils/displayLabels';
import {ImportHistory} from '../ImportHistory';
import {compareRows,reconcile,matKey,spareKey,dateKey,orderKey,orderSignature,uploadDay,uploadKind,wibDate} from '../../utils/importPolicy';
async function fileHash(buffer:ArrayBuffer) {
  const digest=await crypto.subtle.digest('SHA-256',buffer);
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}
import React, { useEffect, useState } from 'react';
import { DAILY_CAPACITY_TARGET_PRS, useControlSystem } from '../../context/ControlSystemContext';
import { formatIndonesianNumber, LABEL_CATEGORIES, formatTodayLabel } from '../../data/initialData';
import { LabelCategoryKey, PrinterGroupId, PythonDashboardBundle, ValidationIssue } from '../../types';
import {
  detectExcelWorkbookKind,
  detectTableTextKind,
  ParsedDailyOutputResult,
  ParsedPrinterMaterialResult,
  ParsedTrackingResult,
  parseDailyOutputBuffer,
  parseDailyOutputText,
  parsePrinterMaterialBuffer,
  parsePythonBundleJson,
  parseTrackingBuffer,
  parseTrackingText,
  projectOrderForPriorityBasis,
} from '../../utils/trackingParser';
import { formatBuyerDisplay } from '../../utils/buyerFormat';
import { OrderLabelBreakdownPanel, OrderLabelInlineSummary } from '../OrderLabelBreakdown';
import { GoogleSignInButton } from '../GoogleSignInButton';
import { WorkCalendarPanel } from '../WorkCalendarPanel';
import { describeCalendarDay } from '../../utils/workCalendar';

export function OutputHarianView() {
  const { dailyOutputs, addDailyOutputEntry, holidays, databaseRole } = useControlSystem();
  const [group, setGroup] = useState<PrinterGroupId>('ADTP');
  const [qty, setQty] = useState<number>(0);
  const [saving, setSaving] = useState(false);
  const [downtime, setDowntime] = useState<number>(0);
  const [note, setNote] = useState<string>('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || qty <= 0) return;
    setSaving(true);
    try {
      if (await addDailyOutputEntry(group, qty, downtime, note)) {
        setQty(0);
        setDowntime(0);
        setNote('');
      }
    } finally { setSaving(false); }
  };

  return (
    <div className="flex flex-col gap-section">
      <header>
        <h1 className="font-headline text-headline-lg text-light-on-surface">Daily Output</h1>
        <p className="font-body text-body-sm text-light-on-surface-variant">
          Catat output per shift dan pantau daily target {formatIndonesianNumber(DAILY_CAPACITY_TARGET_PRS)} prs
        </p>
      </header>

      {(!databaseRole || ['super_user','manager'].includes(databaseRole)) && (
      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        <h2 className="font-headline text-headline-md text-light-on-surface">
          Input Daily Output ({formatTodayLabel()})
        </h2>
        <p className="text-sm">Masukkan hanya tambahan output yang belum dicatat PIC atau masuk ke report.</p>
        <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-gutter-md items-end">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-light-on-surface-variant">Printer Group</span>
            <select
              value={group}
              onChange={(e) => setGroup(e.target.value as PrinterGroupId)}
              className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 text-body-sm"
            >
              <option value="ADTP">ADTP</option>
              <option value="Snap 700">Snap 700</option>
              <option value="Snap 500">Snap 500</option>
              <option value="RFID">RFID</option>
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-light-on-surface-variant">Output (prs)</span>
            <input
              type="number"
              min={1} required disabled={saving}
              step={1}
              value={qty || ''}
              onChange={(e) => setQty(Number(e.target.value))}
              className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 text-body-sm tabular-nums"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-light-on-surface-variant">Downtime (menit)</span>
            <input
              type="number"
              min={0}
              step={5}
              value={downtime}
              onChange={(e) => setDowntime(Number(e.target.value))}
              className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 text-body-sm tabular-nums"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-light-on-surface-variant">Remarks</span>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Contoh: ganti roll satin"
              className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 text-body-sm"
            />
          </label>

          <button
            type="submit" disabled={saving || qty <= 0}
            className="px-4 py-2 rounded bg-brand-teal text-on-brand-teal font-label text-label-lg hover:opacity-90 transition-opacity whitespace-nowrap"
          >
            {saving ? 'Menyimpan…' : 'Save Output'}
          </button>
        </form>
      </section>

      )}
      {/* 14-day Log Table */}
      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
              <th className="py-2.5 pr-3 font-medium">Date</th>
              <th className="py-2.5 px-3 text-right font-medium">ADTP</th>
              <th className="py-2.5 px-3 text-right font-medium">Snap 700</th>
              <th className="py-2.5 px-3 text-right font-medium">Snap 500</th>
              <th className="py-2.5 px-3 text-right font-medium">RFID</th>
              <th className="py-2.5 px-3 text-right font-medium">Total Output</th>
              <th className="py-2.5 px-3 text-right font-medium">Downtime</th>
              <th className="py-2.5 pl-3 font-medium">Remarks</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
            {dailyOutputs.length === 0 ? (
              <tr>
                <td colSpan={8} className="py-8 text-center text-light-on-surface-variant">
                  Belum ada data output harian. Silakan unggah laporan Daily Output pada menu Update Data atau masukkan output hari ini di atas.
                </td>
              </tr>
            ) : (
              [...dailyOutputs].reverse().map((day) => {
              const pct = Math.round((day.outputPrs / day.targetPrs) * 100);
              const calInfo = describeCalendarDay(day.isoDate, holidays);
              return (
                <tr key={day.isoDate} className="hover:bg-light-surface-container-low/60">
                  <td className="py-2.5 pr-3 font-label text-label-lg whitespace-nowrap">
                    {day.dateLabel}
                    {day.isPartial && (
                      <span className="ml-1.5 text-xs text-status-normal font-normal">(berjalan)</span>
                    )}
                    {!calInfo.isWorkday && (
                      <span className="ml-1.5 text-xs text-status-warning font-normal">
                        ({calInfo.kind === 'holiday' ? 'Tanggal Merah' : 'Akhir Pekan'})
                      </span>
                    )}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums">{formatIndonesianNumber(day.byGroup.ADTP)}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums">
                    {formatIndonesianNumber(day.byGroup['Snap 700'])}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums">
                    {formatIndonesianNumber(day.byGroup['Snap 500'])}
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums">{formatIndonesianNumber(day.byGroup.RFID)}</td>
                  <td className="py-2.5 px-3 text-right tabular-nums font-semibold">
                    <span
                      className={
                        day.isPartial
                          ? 'text-status-normal'
                          : pct >= 100
                          ? 'text-status-safe'
                          : 'text-status-warning'
                      }
                    >
                      {formatIndonesianNumber(day.outputPrs)} ({pct}%)
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right tabular-nums">{day.downtimeMinutes} mnt</td>
                  <td className="py-2.5 pl-3 text-light-on-surface-variant">{day.note}</td>
                </tr>
              );
            }))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

export function StokMaterialView() {
  const { materials, materialRiskCount, requestMaterialRestock, receiveMaterialRestock } = useControlSystem();
  const [filterMode, setFilterMode] = useState<'kritis' | 'semua'>('semua');

  const visibleMaterials = materials.filter((m) => (filterMode === 'kritis' ? m.daysRemaining < 3 : true));

  return (
    <div className="flex flex-col gap-section">
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">Material Stock</h1>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            <strong className="text-status-warning tabular-nums">{materialRiskCount} material</strong> dengan estimasi stok
            di bawah 3 hari kerja
          </p>
        </div>

        <div className="inline-flex rounded border border-light-outline-variant p-0.5 bg-light-surface-container-low">
          <button
            type="button"
            onClick={() => setFilterMode('semua')}
            className={`px-3 py-1.5 rounded-sm font-label text-label-sm ${
              filterMode === 'semua'
                ? 'bg-light-surface-container-lowest text-light-on-surface'
                : 'text-light-on-surface-variant'
            }`}
          >
            All ({materials.length})
          </button>
          <button
            type="button"
            onClick={() => setFilterMode('kritis')}
            className={`px-3 py-1.5 rounded-sm font-label text-label-sm ${
              filterMode === 'kritis'
                ? 'bg-light-surface-container-lowest text-light-on-surface'
                : 'text-light-on-surface-variant'
            }`}
          >
            Critical &lt; 3 Days ({materialRiskCount})
          </button>
        </div>
      </header>

      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
              <th className="py-2.5 pr-3 font-medium">Material Code &amp; Name</th>
              <th className="py-2.5 px-3 font-medium">Group</th>
              <th className="py-2.5 px-3 text-right font-medium">Available Stock</th>
              <th className="py-2.5 px-3 text-right font-medium">Daily Usage</th>
              <th className="py-2.5 px-3 text-right font-medium">Est. Stockout</th>
              <th className="py-2.5 px-3 font-medium">Incoming PO</th>
              <th className="py-2.5 pl-3 text-right font-medium">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
            {visibleMaterials.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-light-on-surface-variant">
                  {materials.length === 0
                    ? 'Belum ada data stok material. Silakan unggah laporan Printer & Material pada menu Update Data.'
                    : 'Tidak ada material dengan estimasi stok di bawah 3 hari kerja.'}
                </td>
              </tr>
            ) : (
              visibleMaterials.map((mat) => {
              const isCritical = mat.daysRemaining < 3;
              const restockAmount = mat.dailyBurn * 5;
              return (
                <tr key={mat.code} className="hover:bg-light-surface-container-low/60">
                  <td className="py-3 pr-3">
                    <div className="font-label text-label-lg text-light-on-surface">{mat.name}</div>
                    <div className="text-xs text-light-on-surface-variant tabular-nums">
                      {mat.code} · {mat.category}
                    </div>
                  </td>
                  <td className="py-3 px-3 font-label text-label-sm">{mat.printerGroup}</td>
                  <td className="py-3 px-3 text-right tabular-nums font-semibold">
                    {formatIndonesianNumber(mat.stockQty)} {mat.unit}
                  </td>
                  <td className="py-3 px-3 text-right tabular-nums text-light-on-surface-variant">
                    {formatIndonesianNumber(mat.dailyBurn)} {mat.unit}
                  </td>
                  <td className="py-3 px-3 text-right tabular-nums">
                    <span
                      className={`font-label text-label-sm ${
                        isCritical ? 'text-status-warning' : 'text-status-safe'
                      }`}
                    >
                      {mat.daysRemaining.toFixed(1).replace('.', ',')} hr
                    </span>
                  </td>
                  <td className="py-3 px-3 text-xs">
                    {mat.incomingPo ? (
                      <div>
                        <div className="font-semibold text-light-on-surface tabular-nums">{mat.incomingPo}</div>
                        <div className="text-light-on-surface-variant">ETA {mat.incomingEta}</div>
                      </div>
                    ) : (
                      <span className="text-light-on-surface-variant">Belum ada PO</span>
                    )}
                  </td>
                  <td className="py-3 pl-3 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      {!mat.restockRequested && isCritical && (
                        <button
                          type="button"
                          onClick={() => requestMaterialRestock(mat.code)}
                          className="px-2.5 py-1 rounded bg-status-warning text-on-status-warning font-label text-label-sm hover:opacity-90"
                        >
                          Create PR
                        </button>
                      )}
                      {mat.restockRequested && (
                        <span className="text-xs font-label text-brand-teal mr-1">Active PR</span>
                      )}
                      <button
                        type="button"
                        onClick={() => receiveMaterialRestock(mat.code, restockAmount)}
                        className="px-2.5 py-1 rounded border border-light-outline-variant bg-light-surface-container-low hover:bg-light-surface-container font-label text-label-sm"
                      >
                        +Stok 5 Hr
                      </button>
                    </div>
                  </td>
                </tr>
              );
            }))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

export function TrackingSearchView() {
  const {
    orders,
    pics,
    priorityDateBasis,
    priorityBasisLabel,
    labelCategoryFilter,
    setLabelCategoryFilter,
    assignPicToLabelComponent,
    markLabelComponentPrinted,
  } = useControlSystem();
  const [query, setQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState<'Semua' | PrinterGroupId>('Semua');
  const [onlyNotReady, setOnlyNotReady] = useState<boolean>(false);
  const [expandedOrderIds, setExpandedOrderIds] = useState<Record<string, boolean>>({});
  const [page, setPage] = useState<number>(1);
  const pageSize = 50;

  useEffect(() => {
    setPage(1);
  }, [query, groupFilter, onlyNotReady, labelCategoryFilter]);

  const toggleExpanded = (orderId: string) => {
    setExpandedOrderIds((prev) => ({ ...prev, [orderId]: !prev[orderId] }));
  };

  const filtered = orders.filter((o) => {
    if (groupFilter !== 'Semua' && o.printerGroup !== groupFilter) return false;

    const breakdown = o.labelBreakdown ?? [];
    const notReadyComps = breakdown.filter((b) => b.status === 'Not ready');

    if (onlyNotReady && notReadyComps.length === 0) return false;

    if (labelCategoryFilter !== 'Semua') {
      const hasCategoryNotReady = breakdown.some(
        (b) => b.category === labelCategoryFilter && b.status === 'Not ready'
      );
      if (!hasCategoryNotReady) return false;
    }

    if (!query.trim()) return true;
    const q = query.toLowerCase();
    const matchesBreakdown = breakdown.some(
      (b) =>
        b.itemCode.toLowerCase().includes(q) || b.category.toLowerCase().includes(q)
    );
    return (
      o.poNumber.toLowerCase().includes(q) ||
      o.soNumber.toLowerCase().includes(q) ||
      o.buyer.toLowerCase().includes(q) ||
      formatBuyerDisplay(o).toLowerCase().includes(q) ||
      o.styleCode.toLowerCase().includes(q) ||
      (o.gpsCustNo?.toLowerCase().includes(q) ?? false) ||
      (o.siCode?.toLowerCase().includes(q) ?? false) ||
      (o.modelName?.toLowerCase().includes(q) ?? false) ||
      (o.articleNo?.toLowerCase().includes(q) ?? false) ||
      (o.line?.toLowerCase().includes(q) ?? false) ||
      o.labelType.toLowerCase().includes(q) ||
      matchesBreakdown
    );
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const visibleOrders = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const totalNotReadyInFiltered = filtered.reduce(
    (sum, o) => sum + (o.labelBreakdown ?? []).filter((b) => b.status === 'Not ready').length,
    0
  );

  return (
    <div className="flex flex-col gap-section">
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-gutter-md">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">Tracking PO / SO</h1>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Cari status cetak, {priorityBasisLabel}, detail item label (Size, Shoebox, RFID, Special), dan PIC
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <p className="font-label text-label-sm text-light-on-surface-variant tabular-nums whitespace-nowrap">
            {formatIndonesianNumber(filtered.length)} PO ·{' '}
            <strong className="text-status-critical">{formatIndonesianNumber(totalNotReadyInFiltered)} item Not ready</strong>
          </p>
        </div>
      </header>

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        <div className="flex flex-col lg:flex-row gap-gutter-sm">
          <label className="relative flex-1">
            <span className="sr-only">Cari PO, SO, Model, Article, atau Item Code</span>
            <span className="material-symbols-outlined text-[18px] text-light-on-surface-variant absolute left-3 top-1/2 -translate-y-1/2">
              search
            </span>
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari PO, SO, Model, Article, ATLL, ABSBOX, atau Buyer..."
              className="w-full pl-9 pr-3 py-2 rounded border border-light-outline-variant bg-light-surface text-body-sm"
            />
          </label>
          <div className="flex flex-wrap items-center gap-gutter-sm">
            <select
              aria-label="Filter kategori pending label"
              value={labelCategoryFilter}
              onChange={(e) => setLabelCategoryFilter(e.target.value as 'Semua' | LabelCategoryKey)}
              className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 text-body-sm"
            >
              <option value="Semua">All Categories</option>
              {LABEL_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  Not Ready: {cat}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter printer group"
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value as 'Semua' | PrinterGroupId)}
              className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 text-body-sm"
            >
              <option value="Semua">All Groups</option>
              <option value="ADTP">ADTP</option>
              <option value="Snap 700">Snap 700</option>
              <option value="Snap 500">Snap 500</option>
              <option value="RFID">RFID</option>
            </select>
            <button
              type="button"
              onClick={() => setOnlyNotReady((v) => !v)}
              aria-pressed={onlyNotReady}
              className={`px-3 py-2 rounded border font-label text-label-sm whitespace-nowrap transition-colors ${
                onlyNotReady
                  ? 'bg-brand-teal border-brand-teal text-on-brand-teal'
                  : 'bg-light-surface border-light-outline-variant text-light-on-surface-variant hover:text-light-on-surface'
              }`}
            >
              Not Ready Only
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
                <th className="py-2.5 pr-3 font-medium">PO / SO</th>
                <th className="py-2.5 px-3 font-medium">Buyer, Model &amp; Pending Labels</th>
                <th className="py-2.5 px-3 font-medium">Group</th>
                <th className="py-2.5 px-3 text-right font-medium">Printed / Total</th>
                <th className="py-2.5 px-3 font-medium">
                  {priorityDateBasis === 'lpd' ? 'LPD / PODD' : 'PODD / LPD'}
                </th>
                <th className="py-2.5 px-3 font-medium">PIC</th>
                <th className="py-2.5 pl-3 text-right font-medium">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
              {visibleOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-light-on-surface-variant">
                    Tidak ada PO/SO yang cocok dengan filter ini.
                  </td>
                </tr>
              ) : (
                visibleOrders.map((ord) => {
                  const eligibleOrderPics = pics.filter((p) => p.primaryGroup === ord.printerGroup);
                  const assignedPic = eligibleOrderPics.find((p) => p.id === ord.assignedPicId);
                  const picName =
                    assignedPic?.name ??
                    (eligibleOrderPics.length === 1
                      ? eligibleOrderPics[0].name
                      : `Belum ditugaskan (${ord.printerGroup})`);
                  const isExpanded = Boolean(expandedOrderIds[ord.id]);
                  const notReadyCount = (ord.labelBreakdown ?? []).filter(
                    (b) => b.status === 'Not ready'
                  ).length;

                  return (
                    <React.Fragment key={ord.id}>
                      <tr className="hover:bg-light-surface-container-low/60 align-top">
                        <td className="py-3 pr-3 tabular-nums">
                          <div className="font-label text-label-lg text-light-on-surface">{ord.poNumber}</div>
                          <div className="text-xs text-light-on-surface-variant">SO {ord.soNumber}</div>
                          {ord.line && (
                            <div className="text-xs text-light-on-surface-variant">Line {ord.line}</div>
                          )}
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-semibold text-light-on-surface">
                            {formatBuyerDisplay(ord)} · <span className="tabular-nums">{ord.styleCode}</span>
                            {ord.modelName && (
                              <span className="font-normal text-light-on-surface-variant">
                                {' '}
                                · {ord.modelName} ({ord.articleNo})
                              </span>
                            )}
                            {(ord.gpsCustNo || ord.siCode) && (
                              <span className="font-normal text-light-on-surface-variant tabular-nums">
                                {' '}
                                · {ord.gpsCustNo ? `GPS ${ord.gpsCustNo}` : ''}
                                {ord.gpsCustNo && ord.siCode ? ' · ' : ''}
                                {ord.siCode ? `SI ${ord.siCode}` : ''}
                              </span>
                            )}
                          </div>
                          <OrderLabelInlineSummary
                            order={ord}
                            highlightCategory={labelCategoryFilter}
                          />
                        </td>
                        <td className="py-3 px-3 font-label text-label-sm whitespace-nowrap">
                          <div>{ord.printerGroup}</div>
                          {ord.rfidType && (
                            <div className="text-xs font-normal text-light-on-surface-variant">
                              {ord.rfidType}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-light-on-surface">
                            {formatIndonesianNumber(ord.printedPrs)} / {formatIndonesianNumber(ord.qtyPrs)}
                          </div>
                          <div className="text-xs text-light-on-surface-variant">
                            {displayOrderStatus(ord.status)}
                          </div>
                        </td>
                        <td className="py-3 px-3 tabular-nums whitespace-nowrap">
                          {priorityDateBasis === 'lpd' ? (
                            <>
                              <div className="font-medium text-light-on-surface">
                                {ord.lpdDate ? `LPD ${ord.lpdDate}` : `PODD ${ord.poddDate}`}
                              </div>
                              <div className="text-xs text-light-on-surface-variant">
                                {ord.lpdDate ? `PODD ${ord.poddDate}` : 'LPD kosong · beralih ke PODD'}
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="font-medium text-light-on-surface">PODD {ord.poddDate}</div>
                              {ord.lpdDate && (
                                <div className="text-xs text-light-on-surface-variant">LPD {ord.lpdDate}</div>
                              )}
                            </>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">{picName}</td>
                        <td className="py-3 pl-3 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => toggleExpanded(ord.id)}
                            aria-expanded={isExpanded}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded border font-label text-label-sm transition-colors ${
                              isExpanded
                                ? 'bg-brand-teal text-on-brand-teal border-brand-teal'
                                : 'bg-light-surface-container-low border-light-outline-variant text-light-on-surface hover:bg-light-surface-container'
                            }`}
                          >
                            <span>{isExpanded ? 'Tutup' : `Breakdown (${notReadyCount})`}</span>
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
                              highlightCategory={labelCategoryFilter}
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

        {totalPages > 1 && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-light-outline-variant text-xs text-light-on-surface-variant">
            <span className="tabular-nums">
              Menampilkan {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filtered.length)} dari{' '}
              {formatIndonesianNumber(filtered.length)} PO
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
      </div>
    </div>
  );
}

type UploadSourceMode = 'excel-harian' | 'tempel-tabel' | 'python-json';
type ExcelKind = 'tracking' | 'daily' | 'printer';

export function DataUpdateView() {
  const [reportDate,setReportDate]=useState(wibDate);
  const {
    importBase, databaseRole,
    adjustments,
    uploadHistory,
    pics,
    priorityDateBasis,
    priorityBasisLabel,
    googleUser,
    hasSheetsAccessToken,
    sheetConfig,
    hasUnsyncedSheetChanges,
    isSheetsBusy,
    signInWithGoogle,
    signOutGoogle,
    connectExistingSpreadsheet,
    disconnectSpreadsheet,
    requestCreateSpreadsheet,
    requestSaveToSpreadsheet,
    requestLoadFromSpreadsheet,
    canImport,
    usesSupabase,
    importParsedTrackingReport,
    importDailyOutputReport,
    importPrinterMaterialReport,
    importPythonBundle,
    resetAllData,
    showToast,
  } = useControlSystem();

  const [sourceMode, setSourceMode] = useState<UploadSourceMode>('excel-harian');
  const [excelKind, setExcelKind] = useState<ExcelKind>('tracking');
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [selectedFileSha256, setSelectedFileSha256] = useState<string>();
  const [pastedText, setPastedText] = useState<string>('');
  const [parsedTracking, setParsedTracking] = useState<ParsedTrackingResult | null>(null);
  const [dailyPrintCoverage, setDailyPrintCoverage] = useState<boolean | undefined>(undefined);
  const [parsedDaily, setParsedDaily] = useState<ParsedDailyOutputResult | null>(null);
  const [parsedPrinter, setParsedPrinter] = useState<ParsedPrinterMaterialResult | null>(null);
  const [parsedBundle, setParsedBundle] = useState<PythonDashboardBundle | null>(null);
  const [validationIssues, setValidationIssues] = useState<ValidationIssue[]>([]);
  const [parseError, setParseError] = useState<string>('');
  const [isParsing, setIsParsing] = useState<boolean>(false);
  const [isImporting, setIsImporting] = useState<boolean>(false);
  const [sheetInput, setSheetInput] = useState<string>('');
  const [newSheetTitle, setNewSheetTitle] = useState<string>('Label Print Control - Data Produksi');

  const clearSelection = () => {
    setReportDate(wibDate());
    setSelectedFileName('');
    setSelectedFileSha256(undefined);
    setParsedTracking(null);
    setParsedDaily(null);
    setDailyPrintCoverage(undefined);
    setParsedPrinter(null);
    setParsedBundle(null);
    setValidationIssues([]);
    setParseError('');
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || isParsing || isImporting) return;
    clearSelection();
    setSelectedFileName(file.name);
    setIsParsing(true);

    try {
      const lowerName = file.name.toLowerCase();
      const buffer=await file.arrayBuffer();
      const digest=await fileHash(buffer);
      const previous=uploadHistory.find(u=>u.fileSha256===digest);
      if(previous)throw Error('File identik sudah diunggah sebagai '+previous.filename);
      setSelectedFileSha256(digest);
      if (lowerName.endsWith('.json')) {
        setSourceMode('python-json');
        const bundle = await parsePythonBundleJson(file);
        setParsedBundle(bundle);
        setValidationIssues(bundle.validationIssues ?? []);
      } else {
        setSourceMode('excel-harian');
        const detectedKind = detectExcelWorkbookKind(buffer);
        const targetKind: ExcelKind = detectedKind ?? excelKind;
        if (detectedKind && detectedKind !== excelKind) {
          setExcelKind(detectedKind);
        }

        if (targetKind === 'tracking') {
          const res = parseTrackingBuffer(buffer);
          setParsedTracking(res);
          setValidationIssues(res.validationIssues);
        } else if (targetKind === 'daily') {
          const res = parseDailyOutputBuffer(buffer, pics);
          setParsedDaily(res);
          setValidationIssues(res.validationIssues);
        } else {
          const res = parsePrinterMaterialBuffer(buffer);
          setParsedPrinter(res);
          setValidationIssues(res.validationIssues);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membaca file.';
      setParseError(msg);
      showToast(msg, 'warning');
    } finally {
      setIsParsing(false);
    }
  };

  const handleParsePastedTable = async () => {
    if (!pastedText.trim()) return;
    clearSelection();
    setIsParsing(true);
    try {
      const digest=await fileHash(new TextEncoder().encode(pastedText.trim()).buffer);
      if(uploadHistory.some(u=>u.fileSha256===digest))throw Error('Data tempel identik sudah diunggah.');
      setSelectedFileSha256(digest);
      const detected = detectTableTextKind(pastedText);
      if (detected === 'daily') {
        const res = parseDailyOutputText(pastedText, pics);
        setSelectedFileName(`Data Daily Output Tempel (${res.dailyOutputs.length} hari)`);
        setParsedDaily(res);
        setValidationIssues(res.validationIssues);
      } else {
        const res = parseTrackingText(pastedText);
        setSelectedFileName(`Data Tracking Tempel (${res.orders.length} baris)`);
        setParsedTracking(res);
        setValidationIssues(res.validationIssues);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membaca data tabel yang ditempel.';
      setParseError(msg);
      showToast(msg, 'warning');
    } finally {
      setIsParsing(false);
    }
  };

  const hasReadyData = Boolean(parsedBundle || parsedTracking || parsedDaily || parsedPrinter);

  const review=React.useMemo(()=>{
    if(parsedTracking||parsedBundle){
      const incoming=(parsedTracking??parsedBundle)!.orders;
      const updated=reconcile(importBase.orders,incoming);
      return {...compareRows(importBase.orders,updated,orderKey,orderSignature),unit:'order',reportDay:reportDate};
    }
    if(parsedDaily){
      const days=parsedDaily.dailyOutputs;
      const months=new Set(days.map(d=>d.isoDate.slice(0,7)));
      const prior=importBase.dailyOutputs.filter(d=>months.has(d.isoDate.slice(0,7)));
      return {...compareRows(prior,days,dateKey),unit:'tanggal',reportDay:days.at(-1)?.isoDate??''};
    }
    if(parsedPrinter){
      const items=[...parsedPrinter.materials.map(x=>({id:matKey(x),qty:x.stockQty})),
        ...(parsedPrinter.spares??[]).map(x=>({id:'Spare '+spareKey(x),qty:x.stockQty}))];
      const prev=[...importBase.materials.map(x=>({id:matKey(x),qty:x.stockQty})),
        ...(parsedPrinter.spares?importBase.spares??[]:[]).map(x=>({id:'Spare '+spareKey(x),qty:x.stockQty}))];
      return {...compareRows(prev,items,x=>x.id),unit:'item stok',reportDay:reportDate};
    }
    return null;
  },[parsedTracking,parsedBundle,parsedDaily,parsedPrinter,importBase,reportDate]);
  const overlapsLivePrint = parsedDaily?.dailyOutputs.filter(d => importBase.dailyOutputs.some(p => p.isoDate === d.isoDate && (p.dashboardPrint?.outputPrs ?? (p.isPartial ? p.outputPrs : 0)) > 0)) ?? [];
  const corrections=React.useMemo(()=>{
    if(!parsedDaily)return [];
    const prev=new Map(importBase.dailyOutputs.map(d=>[d.isoDate,d.outputPrs]));
    return parsedDaily.dailyOutputs.filter(d=>prev.has(d.isoDate)&&prev.get(d.isoDate)!==d.outputPrs)
      .map(d=>d.isoDate+' · '+prev.get(d.isoDate)?.toLocaleString('id-ID')+' → '+d.outputPrs.toLocaleString('id-ID')+' prs');
  },[importBase,parsedDaily]);
  const lastStock=uploadHistory.find(u=>uploadKind(u)==='weekly');
  const lastTracking=uploadHistory.find(u=>['tracking','bundle'].includes(uploadKind(u)));
  const olderTracking=!!((parsedTracking||parsedBundle)&&lastTracking&&reportDate<uploadDay(lastTracking));
  const invalid=review && ((overlapsLivePrint.length > 0 && dailyPrintCoverage === undefined) || olderTracking || !review.summary.incoming || review.duplicates.length ||
    validationIssues.some(i=>i.level==='error') || !review.reportDay || review.reportDay>wibDate() ||
    (parsedPrinter&&(!parsedPrinter.materials.length || (lastStock && reportDate<uploadDay(lastStock)))) ||
    (databaseRole==='editor'&&(parsedPrinter||parsedBundle)));
  const handleConfirmImport = async () => {
    if (!canImport || !hasReadyData || !selectedFileName || isImporting) return;
    if(!review||invalid||!selectedFileSha256)return;
    const {summary,reportDay,unit}=review;
    const promptText=selectedFileName+' · '+reportDay+'\n'+summary.before+' → '+summary.incoming+' '+unit+
      '. '+summary.added+' baru, '+summary.changed+' berubah, '+summary.missing+' tidak tercantum.\n'+
      (parsedDaily?'Tanggal di luar file tetap tersimpan.':parsedPrinter?'Stok aktif mengikuti laporan ini.':'Daftar order aktif mengikuti laporan lengkap ini.')+
      '\nSimpan perubahan?';
    if(summary.drop?window.prompt(promptText+'\nPerubahan lebih dari 10%. Ketik SIMPAN untuk konfirmasi.')!=='SIMPAN':!window.confirm(promptText))return;
    const meta={summary,reportDay,reviewed:true as const, ...(parsedDaily && dailyPrintCoverage !== undefined ? {dailyPrintCoverage} : {})};
    setIsImporting(true);
    try {
      if (parsedBundle) {
        await importPythonBundle(selectedFileName, parsedBundle, selectedFileSha256, meta);
      } else if (parsedTracking) {
        await importParsedTrackingReport(selectedFileName, parsedTracking, selectedFileSha256, meta);
      } else if (parsedDaily) {
        await importDailyOutputReport(selectedFileName, parsedDaily, selectedFileSha256, meta);
      } else if (parsedPrinter) {
        await importPrinterMaterialReport(selectedFileName, parsedPrinter, selectedFileSha256, meta);
      }
      clearSelection();
      setPastedText('');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Gagal menyimpan impor.';
      setParseError(message);
      showToast(message, 'warning');
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className="flex flex-col gap-section">
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">Update Data &amp; Google Sheets</h1>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            {usesSupabase
              ? canImport
                ? 'Terapkan laporan Excel atau hasil Python ETL untuk menyimpan data dashboard di Supabase.'
                : 'Akun ini memiliki akses lihat. Hubungi pengelola dashboard untuk memperoleh akses impor.'
              : 'Impor hasil proses Python ETL (dashboard_bundle.json) atau unggah laporan Excel harian dan mingguan secara langsung, lalu simpan ke Google Sheets'}
          </p>
        </div>
        <button
          type="button"
          onClick={resetAllData}
          className="px-3 py-2 rounded border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container-low font-label text-label-sm text-light-on-surface self-start"
        >
          Reset Local Data
        </button>
      </header>

      <ImportHistory />
      {/* Google Sheets Storage & Sync Card */}
      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-headline text-headline-md text-light-on-surface">
              Google Sheets Sync
            </h2>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Simpan dan muat seluruh tabel produksi (Orders, Daily Output, Material, PIC, Upload History) langsung di spreadsheet Google Anda
            </p>
          </div>
          {googleUser && (
            <div className="flex items-center gap-3">
              <span className="font-body text-body-sm text-light-on-surface-variant">
                {googleUser.displayName || googleUser.email}
              </span>
              <button
                type="button"
                onClick={() => void signOutGoogle()}
                disabled={isSheetsBusy}
                className="px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface hover:bg-light-surface-container-low font-label text-label-sm text-light-on-surface"
              >
                Logout
              </button>
            </div>
          )}
        </div>

        {!googleUser || !hasSheetsAccessToken ? (
          <div className="flex flex-wrap items-center justify-between gap-4 rounded border border-light-outline-variant bg-light-surface p-4">
            <div className="flex flex-col gap-1 max-w-xl">
              <strong className="font-label text-label-lg text-light-on-surface">
                {googleUser
                  ? 'Reconnect Google Sheets'
                  : 'Connect Google Sheets'}
              </strong>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                {googleUser
                  ? 'Halaman telah dimuat ulang. Silakan pilih tombol di samping untuk mengaktifkan kembali akses Google Sheets.'
                  : 'Gunakan akun Google Anda untuk membuat atau menghubungkan spreadsheet penyimpanan data produksi.'}
              </p>
            </div>
            <GoogleSignInButton
              onClick={() => void signInWithGoogle()}
              disabled={isSheetsBusy}
              label={googleUser ? 'Reconnect Google Sheets' : 'Sign in with Google'}
            />
          </div>
        ) : sheetConfig ? (
          <div className="flex flex-col gap-3 rounded border border-light-outline-variant bg-light-surface p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-headline text-title-sm text-light-on-surface">
                    {sheetConfig.spreadsheetTitle}
                  </span>
                  <span
                    className={`font-label text-label-sm ${
                      hasUnsyncedSheetChanges ? 'text-status-warning' : 'text-status-safe'
                    }`}
                  >
                    {hasUnsyncedSheetChanges
                      ? '· Unsaved changes'
                      : '· Synced'}
                  </span>
                </div>
                <span className="font-mono-num text-[11px] text-light-on-surface-variant break-all">
                  ID: {sheetConfig.spreadsheetId}
                  {sheetConfig.lastSyncedAt
                    ? ` · Terakhir disimpan pada: ${new Date(sheetConfig.lastSyncedAt).toLocaleString('id-ID')}`
                    : ''}
                </span>
              </div>
              <a
                href={`https://docs.google.com/spreadsheets/d/${sheetConfig.spreadsheetId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded border border-light-outline-variant bg-light-surface-container-low hover:border-brand-teal font-label text-label-sm text-brand-teal"
              >
                <span>Buka Google Sheets</span>
                <span className="material-symbols-outlined text-[15px]" aria-hidden="true">
                  open_in_new
                </span>
              </a>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={isSheetsBusy}
                onClick={() =>
                  requestSaveToSpreadsheet('Apakah Anda ingin menyimpan seluruh data dashboard saat ini ke Google Sheets?')
                }
                className="px-4 py-2 rounded bg-brand-teal text-on-brand-teal font-label text-label-lg hover:opacity-90 disabled:opacity-40 transition-opacity"
              >
                Save to Google Sheets
              </button>
              <button
                type="button"
                disabled={isSheetsBusy}
                onClick={() => void requestLoadFromSpreadsheet()}
                className="px-4 py-2 rounded border border-light-outline-variant bg-light-surface-container-low hover:bg-light-surface-container font-label text-label-sm text-light-on-surface disabled:opacity-40"
              >
                Muat dari Spreadsheet
              </button>
              <button
                type="button"
                disabled={isSheetsBusy}
                onClick={disconnectSpreadsheet}
                className="px-3 py-2 rounded border border-light-outline-variant bg-light-surface hover:text-status-critical font-label text-label-sm text-light-on-surface-variant disabled:opacity-40"
              >
                Putuskan Tautan
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded border border-light-outline-variant bg-light-surface p-4 flex flex-col gap-3">
              <strong className="font-label text-label-lg text-light-on-surface">
                Buat Spreadsheet Baru
              </strong>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                Otomatis membuat Google Sheets dengan 7 tab untuk order, printer group, daily output, material stock, PIC, upload history, dan settings.
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={newSheetTitle}
                  onChange={(e) => setNewSheetTitle(e.target.value)}
                  placeholder="Nama spreadsheet baru"
                  className="flex-1 px-3 py-2 rounded border border-light-outline-variant bg-light-surface-container-lowest font-body text-body-sm text-light-on-surface focus:outline-none focus:border-brand-teal"
                />
                <button
                  type="button"
                  disabled={isSheetsBusy || !newSheetTitle.trim()}
                  onClick={() => requestCreateSpreadsheet(newSheetTitle.trim())}
                  className="px-4 py-2 rounded bg-brand-teal text-on-brand-teal font-label text-label-lg hover:opacity-90 disabled:opacity-40 whitespace-nowrap"
                >
                  Buat Spreadsheet Baru
                </button>
              </div>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!sheetInput.trim()) return;
                const ok = await connectExistingSpreadsheet(sheetInput);
                if (ok) setSheetInput('');
              }}
              className="rounded border border-light-outline-variant bg-light-surface p-4 flex flex-col gap-3"
            >
              <strong className="font-label text-label-lg text-light-on-surface">
                Hubungkan Spreadsheet yang Sudah Ada
              </strong>
              <p className="font-body text-body-sm text-light-on-surface-variant">
                Tempelkan URL lengkap Google Sheets atau Spreadsheet ID Anda untuk memuat atau menyinkronkan data.
              </p>
              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="text"
                  value={sheetInput}
                  onChange={(e) => setSheetInput(e.target.value)}
                  placeholder="https://docs.google.com/spreadsheets/d/..."
                  className="flex-1 px-3 py-2 rounded border border-light-outline-variant bg-light-surface-container-lowest font-body text-body-sm text-light-on-surface focus:outline-none focus:border-brand-teal"
                />
                <button
                  type="submit"
                  disabled={isSheetsBusy || !sheetInput.trim()}
                  className="px-4 py-2 rounded border border-brand-teal text-brand-teal hover:bg-brand-teal/10 font-label text-label-lg disabled:opacity-40 whitespace-nowrap"
                >
                  Hubungkan
                </button>
              </div>
            </form>
          </div>
        )}
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-md">
        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-headline text-headline-md text-light-on-surface">Impor Data Produksi</h2>
            <span
              className={`font-label text-label-sm ${
                uploadHistory.length === 0 && !adjustments.hasUploadedLiveTracking
                  ? 'text-light-on-surface-variant'
                  : adjustments.isDataStale
                  ? 'text-status-warning'
                  : 'text-status-safe'
              }`}
            >
              {uploadHistory.length === 0 && !adjustments.hasUploadedLiveTracking
                ? 'Belum ada data yang diunggah'
                : adjustments.isDataStale
                ? `Perlu pembaruan (${adjustments.trackingDaysOld} hari yang lalu)`
                : `Terbaru (${adjustments.trackingDateLabel})`}
            </span>
          </div>

          <div
            role="group"
            aria-label="Pilih data source"
            className="inline-flex flex-wrap rounded border border-light-outline-variant p-0.5 bg-light-surface self-start"
          >
            <button
              type="button"
              onClick={() => {
                setSourceMode('excel-harian');
                clearSelection();
              }}
              className={`px-3 py-1.5 rounded-sm font-label text-label-sm transition-colors ${
                sourceMode === 'excel-harian'
                  ? 'bg-light-surface-container-low text-light-on-surface font-semibold'
                  : 'text-light-on-surface-variant hover:text-light-on-surface'
              }`}
            >
              Laporan Excel (.xlsx / .csv / .tsv)
            </button>
            <button
              type="button"
              onClick={() => {
                setSourceMode('tempel-tabel');
                clearSelection();
              }}
              className={`px-3 py-1.5 rounded-sm font-label text-label-sm transition-colors ${
                sourceMode === 'tempel-tabel'
                  ? 'bg-light-surface-container-low text-light-on-surface font-semibold'
                  : 'text-light-on-surface-variant hover:text-light-on-surface'
              }`}
            >
              Tempel Data Tabel (Excel)
            </button>
            <button
              type="button"
              onClick={() => {
                setSourceMode('python-json');
                clearSelection();
              }}
              className={`px-3 py-1.5 rounded-sm font-label text-label-sm transition-colors ${
                sourceMode === 'python-json'
                  ? 'bg-light-surface-container-low text-light-on-surface font-semibold'
                  : 'text-light-on-surface-variant hover:text-light-on-surface'
              }`}
            >
              Python ETL (.json)
            </button>
          </div>

          {sourceMode === 'excel-harian' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(
                [
                  { id: 'tracking', label: '1. Tracking Report' },
                  { id: 'daily', label: '2. Daily Output' },
                  { id: 'printer', label: '3. Printer & Material (mingguan)' },
                ] as const
              ).map((kind) => (
                <button
                  key={kind.id}
                  type="button"
                  onClick={() => {
                    setExcelKind(kind.id);
                    clearSelection();
                  }}
                  className={`px-3 py-2 rounded border text-left font-label text-label-sm transition-colors ${
                    excelKind === kind.id
                      ? 'border-brand-teal text-brand-teal bg-light-surface-container-low'
                      : 'border-light-outline-variant text-light-on-surface-variant hover:text-light-on-surface'
                  }`}
                >
                  {kind.label}
                </button>
              ))}
            </div>
          )}

          {sourceMode === 'tempel-tabel' ? (
            <div className="flex flex-col gap-2">
              <label className="flex flex-col gap-1.5">
                <span className="font-label text-label-sm text-light-on-surface">
                  Salin baris header beserta data Tracking Report atau Daily Output langsung dari Excel (Tab-Separated):
                </span>
                <textarea
                  rows={6}
                  value={pastedText}
                  onChange={(e) => {
                    setPastedText(e.target.value);
                    if (parsedTracking || parsedDaily || parseError) clearSelection();
                  }}
                  placeholder={'PO No\tSO\t... ATAU Name\tLabel item\tQty\t12/1\t12/2\t...'}
                  className="w-full rounded border border-light-outline-variant bg-light-surface px-3 py-2 font-mono-num text-xs text-light-on-surface focus:outline-none focus:border-brand-teal"
                />
              </label>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!pastedText.trim() || isParsing}
                  onClick={handleParsePastedTable}
                  className="px-3.5 py-2 rounded border border-brand-teal text-brand-teal hover:bg-brand-teal/10 font-label text-label-sm disabled:opacity-40"
                >
                  Validate Data
                </button>
              </div>
            </div>
          ) : (
            <label className="border border-dashed border-light-outline-variant hover:border-brand-teal rounded-md p-6 flex flex-col items-center justify-center gap-2 text-center cursor-pointer transition-colors">
              <span className="material-symbols-outlined text-[28px] text-brand-teal" aria-hidden="true">
                upload_file
              </span>
              <span className="font-label text-label-lg text-light-on-surface">
                {selectedFileName ||
                  (sourceMode === 'python-json'
                    ? 'Pilih file dashboard_bundle.json hasil Python ETL'
                    : excelKind === 'tracking'
                    ? 'Pilih file Label_Tracking_Report (.xlsx / .csv / .tsv)'
                    : excelKind === 'daily'
                    ? 'Pilih file PGD_Daily_Label_Printing_Report (.xlsx)'
                    : 'Pilih file Printer_Material_Spare_Part_Label_Report (.xlsx)')}
              </span>
              <span className="font-body text-body-sm text-light-on-surface-variant">
                {sourceMode === 'python-json'
                  ? 'Berisi hasil penggabungan 3 file Excel, verifikasi CANCEL&RE-ROUTE, serta laporan validasi Python'
                  : excelKind === 'tracking'
                  ? 'Membaca sheet LPD ALL (atau sheet Tracking dengan kolom PO No) dan mengecualikan SO pada sheet CANCEL&RE-ROUTE'
                  : excelKind === 'daily'
                  ? 'Membaca sheet Summary Output Status (Output, Target, Reason Loss, Reason-Hour)'
                  : 'Membaca sheet Printer Inhouse dan Material Stock'}
              </span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv,.tsv,.json"
                onChange={handleFileChange}
                disabled={isParsing || isImporting}
                className="sr-only"
              />
            </label>
          )}

          {sourceMode === 'python-json' && (
            <div className="bg-light-surface border border-light-outline-variant rounded p-3 text-xs flex flex-col gap-1">
              <span className="font-label text-label-sm text-light-on-surface">
                Python ETL Command (3 File Excel ke dashboard_bundle.json):
              </span>
              <code className="font-mono-num text-[11px] text-brand-teal break-all">
                python etl/label_etl.py --tracking Label_Tracking_Report.xlsx --daily PGD_Daily_Label_Printing_Report.xlsx --printer Printer_Material_Spare_Part_Label_Report.xlsx --out out
              </code>
            </div>
          )}

          {isParsing && (
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Memproses file dan menjalankan validasi...
            </p>
          )}

          {parseError && (
            <p className="font-body text-body-sm text-status-critical border-l-2 border-status-critical pl-3">
              {parseError}
            </p>
          )}

          {parsedBundle && (
            <div className="border-t border-light-outline-variant pt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <span className="text-light-on-surface-variant block">Active Orders</span>
                <strong className="font-label text-label-lg text-light-on-surface tabular-nums">
                  {formatIndonesianNumber(parsedBundle.orders.length)}
                </strong>
              </div>
              <div>
                <span className="text-light-on-surface-variant block">Output Days</span>
                <strong className="font-label text-label-lg text-light-on-surface tabular-nums">
                  {parsedBundle.dailyOutputs?.length ?? 0} hari
                </strong>
              </div>
              <div>
                <span className="text-light-on-surface-variant block">Material Items</span>
                <strong className="font-label text-label-lg text-light-on-surface tabular-nums">
                  {parsedBundle.materials?.length ?? 0} item
                </strong>
              </div>
              <div>
                <span className="text-light-on-surface-variant block">PIC</span>
                <strong className="font-label text-label-lg text-light-on-surface tabular-nums">
                  {parsedBundle.pics?.length ?? 0} PIC
                </strong>
              </div>
            </div>
          )}

          {parsedTracking && (
            <div className="border-t border-light-outline-variant pt-3 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div>
                <span className="text-light-on-surface-variant block">Active Orders</span>
                <strong className="font-label text-label-lg text-light-on-surface tabular-nums">
                  {formatIndonesianNumber(parsedTracking.summary.totalRows)}
                </strong>
              </div>
              <div>
                <span className="text-light-on-surface-variant block">Total Order Qty</span>
                <strong className="font-label text-label-lg text-light-on-surface tabular-nums">
                  {formatIndonesianNumber(parsedTracking.summary.totalOrderQtyPrs)} prs
                </strong>
              </div>
              <div>
                <span className="text-light-on-surface-variant block">Label Not Ready</span>
                <strong className="font-label text-label-lg text-status-warning tabular-nums">
                  {formatIndonesianNumber(parsedTracking.summary.notReadyComponentCount)} item
                </strong>
              </div>
              <div>
                <span className="text-light-on-surface-variant block">Mendesak ({priorityBasisLabel})</span>
                <strong className="font-label text-label-lg text-status-critical tabular-nums">
                  {formatIndonesianNumber(
                    priorityDateBasis === 'lpd'
                      ? parsedTracking.orders.filter((o) => {
                          const p = projectOrderForPriorityBasis(o, 'lpd');
                          return p.status !== 'Selesai' && (p.urgency === 'lewat-podd' || p.urgency === 'kritis');
                        }).length
                      : parsedTracking.summary.urgentCount
                  )}{' '}
                  PO
                </strong>
              </div>
            </div>
          )}

          {parsedDaily && (
            <div className="border-t border-light-outline-variant pt-3 grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-light-on-surface-variant block">Output Days</span>
                <strong className="font-label text-label-lg text-light-on-surface tabular-nums">
                  {parsedDaily.dailyOutputs.length} hari (s.d. {parsedDaily.latestDateLabel})
                </strong>
              </div>
              <div>
                <span className="text-light-on-surface-variant block">Source Rows</span>
                <strong className="font-label text-label-lg text-light-on-surface tabular-nums">
                  {formatIndonesianNumber(parsedDaily.rowCount)} baris
                </strong>
              </div>
            </div>
          )}

          {parsedPrinter && (
            <div className="border-t border-light-outline-variant pt-3 grid grid-cols-2 gap-3 text-xs">
              <div>
                <span className="text-light-on-surface-variant block">Material Stock</span>
                <strong className="font-label text-label-lg text-light-on-surface tabular-nums">
                  {parsedPrinter.materials.length} item
                </strong>
              </div>
              <div>
                <span className="text-light-on-surface-variant block">Master Printer / PIC</span>
                <strong className="font-label text-label-lg text-light-on-surface tabular-nums">
                  {parsedPrinter.pics.length} mesin
                </strong>
              </div>
            </div>
          )}

          {review&&<section className="border-t border-light-outline-variant pt-3 text-xs flex flex-col gap-2">
            <strong>Import Preview · {review.unit}</strong>
            {parsedDaily?<p>Periode file {parsedDaily.dailyOutputs[0]?.isoDate} – {review.reportDay}. Tanggal yang tidak tercantum tetap tersimpan.</p>:
              <label>Report Date <input type="date" className="p-1 rounded border" value={reportDate} max={wibDate()} onChange={e=>setReportDate(e.target.value)}/></label>}
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
              {Object.entries({Sebelum:review.summary.before,File:review.summary.incoming,Baru:review.summary.added,Berubah:review.summary.changed,Tetap:review.summary.same,'Tidak ada':review.summary.missing}).map(([label,n])=>
              <div key={label} className="bg-light-surface rounded p-2">{label}<strong className="block text-base">{n.toLocaleString('id-ID')}</strong></div>)}
            </div>
            {overlapsLivePrint.length>0&&<div className="rounded border border-light-outline-variant p-2">
              <p className="font-semibold">Laporan mencakup hasil submit dashboard? ({overlapsLivePrint.map(d=>d.isoDate).join(', ')})</p>
              <select className="mt-1 rounded border p-1" value={dailyPrintCoverage===undefined?'':dailyPrintCoverage?'yes':'no'} onChange={e=>setDailyPrintCoverage(e.target.value===''?undefined:e.target.value==='yes')}>
                <option value="">Pilih untuk menghindari double count</option>
                <option value="yes">Sudah termasuk — gunakan total report</option>
                <option value="no">Belum termasuk — tambahkan output dashboard</option>
              </select>
            </div>}
            {parsedPrinter&&<p>{parsedPrinter.spares?.length??0} spare part terbaca. Gunakan tanggal stok aktual.</p>}
            {corrections.length>0&&<details><summary className="cursor-pointer">Koreksi output · {corrections.length} tanggal</summary>
              <div className="max-h-40 overflow-auto whitespace-pre-line">{corrections.join('\n')}</div></details>}
            {review.summary.drop&&<strong role="alert" className="text-status-warning">Jumlah turun atau lebih dari 10% data lama tidak ada. Pastikan laporan lengkap.</strong>}
            {review.absent.length>0&&<details><summary className="cursor-pointer">{parsedDaily?'Tanggal dipertahankan':'Missing · keluar dari daftar aktif, tersedia di riwayat'}</summary>
              <div className="max-h-40 overflow-auto whitespace-pre-line">{review.absent.join('\n')}</div></details>}
            {review.duplicates.length>0&&<p role="alert">Duplikat ({review.duplicates.length}) · {review.duplicates.slice(0,8).join(', ')}</p>}
            {invalid&&<p role="alert" className="text-status-critical">{databaseRole==='editor'&&(parsedPrinter||parsedBundle)?'Unggahan ini memerlukan Manager atau Super User.':'Impor diblokir. Periksa tanggal, data kosong, duplikat, dan hasil validasi. Tanggal tracking dan stok tidak boleh mundur.'}</p>}
          </section>}
          {validationIssues.length > 0 && (
            <div className="border-t border-light-outline-variant pt-3 flex flex-col gap-1.5">
              <span className="font-label text-label-sm text-light-on-surface">
                Data Validation ({validationIssues.length})
              </span>
              <ul className="flex flex-col gap-1 text-xs">
                {validationIssues.map((issue, i) => (
                  <li
                    key={`${issue.level}-${i}`}
                    className={`border-l-2 pl-2.5 ${
                      issue.level === 'error'
                        ? 'border-status-critical text-status-critical'
                        : issue.level === 'warning'
                        ? 'border-status-warning text-status-warning'
                        : 'border-light-outline-variant text-light-on-surface-variant'
                    }`}
                  >
                    {issue.message}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-gutter-sm">
            <button
              type="button"
              disabled={!canImport || !hasReadyData || isParsing || isImporting || !!invalid || !selectedFileSha256}
              onClick={handleConfirmImport}
              className="px-4 py-2 rounded bg-brand-teal text-on-brand-teal font-label text-label-lg hover:opacity-90 disabled:opacity-40 transition-opacity"
            >
              {isImporting
                ? 'Menyinkronkan data...'
                : !canImport
                ? 'Akses Lihat'
                : hasReadyData
                ? (parsedTracking && parseError?.includes('Lanjutkan Impor Tracking') ? 'Lanjutkan Impor Tracking' : 'Apply to Dashboard')
                : 'Pilih file terlebih dahulu'}
            </button>
          </div>
        </article>

        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <h2 className="font-headline text-headline-md text-light-on-surface">Upload History</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
                  <th className="py-2 pr-3 font-medium">File Name</th>
                  <th className="py-2 px-3 font-medium">Upload Time</th>
                  <th className="py-2 px-3 text-right font-medium">Rows</th>
                  <th className="py-2 pl-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
                {uploadHistory.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-light-on-surface-variant">
                      Belum ada file yang diunggah.
                    </td>
                  </tr>
                ) : (
                  uploadHistory.map((item) => (
                    <tr key={item.id}>
                      <td className="py-2.5 pr-3 font-semibold text-light-on-surface">{item.filename}</td>
                      <td className="py-2.5 px-3 text-light-on-surface-variant">{item.uploadedAt}</td>
                      <td className="py-2.5 px-3 text-right tabular-nums">
                        {formatIndonesianNumber(item.rowsProcessed)}
                      </td>
                      <td className="py-2.5 pl-3 font-label text-label-sm text-status-safe">{displayUploadStatus(item.status)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </article>
      </section>

      <WorkCalendarPanel compact />
    </div>
  );
}
