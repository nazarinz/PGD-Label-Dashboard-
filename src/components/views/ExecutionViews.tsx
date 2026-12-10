import React, { useState } from 'react';
import { DAILY_CAPACITY_TARGET_PRS, useControlSystem } from '../../context/ControlSystemContext';
import { formatIndonesianNumber, LABEL_CATEGORIES } from '../../data/initialData';
import { LabelCategoryKey, PrinterGroupId } from '../../types';
import { OrderLabelBreakdownPanel, OrderLabelInlineSummary } from '../OrderLabelBreakdown';

export function OutputHarianView() {
  const { dailyOutputs, addDailyOutputEntry } = useControlSystem();
  const [group, setGroup] = useState<PrinterGroupId>('ADTP');
  const [qty, setQty] = useState<number>(25000);
  const [downtime, setDowntime] = useState<number>(0);
  const [note, setNote] = useState<string>('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (qty <= 0) return;
    addDailyOutputEntry(group, qty, downtime, note);
    setNote('');
  };

  return (
    <div className="flex flex-col gap-section">
      <header>
        <h1 className="font-headline text-headline-lg text-light-on-surface">Output Harian</h1>
        <p className="font-body text-body-sm text-light-on-surface-variant">
          Input hasil cetak per shift dan pantau pencapaian target harian {formatIndonesianNumber(DAILY_CAPACITY_TARGET_PRS)} prs
        </p>
      </header>

      {/* Input Output Form */}
      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        <h2 className="font-headline text-headline-md text-light-on-surface">Input Output Hari Ini (07 Des 2026)</h2>
        <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-gutter-md items-end">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-light-on-surface-variant">Grup Printer</span>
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
              min={1000}
              step={1000}
              value={qty}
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
            <span className="font-label text-label-sm text-light-on-surface-variant">Catatan</span>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Contoh: ganti roll satin"
              className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 text-body-sm"
            />
          </label>

          <button
            type="submit"
            className="px-4 py-2 rounded bg-brand-teal text-on-brand-teal font-label text-label-lg hover:opacity-90 transition-opacity whitespace-nowrap"
          >
            Simpan Output
          </button>
        </form>
      </section>

      {/* 14-day Log Table */}
      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
              <th className="py-2.5 pr-3 font-medium">Tanggal</th>
              <th className="py-2.5 px-3 text-right font-medium">ADTP</th>
              <th className="py-2.5 px-3 text-right font-medium">Snap 700</th>
              <th className="py-2.5 px-3 text-right font-medium">Snap 500</th>
              <th className="py-2.5 px-3 text-right font-medium">RFID</th>
              <th className="py-2.5 px-3 text-right font-medium">Total Output</th>
              <th className="py-2.5 px-3 text-right font-medium">Downtime</th>
              <th className="py-2.5 pl-3 font-medium">Catatan</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
            {[...dailyOutputs].reverse().map((day) => {
              const pct = Math.round((day.outputPrs / day.targetPrs) * 100);
              return (
                <tr key={day.isoDate} className="hover:bg-light-surface-container-low/60">
                  <td className="py-2.5 pr-3 font-label text-label-lg whitespace-nowrap">
                    {day.dateLabel}
                    {day.isPartial && (
                      <span className="ml-1.5 text-xs text-status-normal font-normal">(berjalan)</span>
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
            })}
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
          <h1 className="font-headline text-headline-lg text-light-on-surface">Stok Material</h1>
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
            Semua ({materials.length})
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
            Kritis &lt; 3 Hari ({materialRiskCount})
          </button>
        </div>
      </header>

      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
              <th className="py-2.5 pr-3 font-medium">Kode &amp; Material</th>
              <th className="py-2.5 px-3 font-medium">Grup</th>
              <th className="py-2.5 px-3 text-right font-medium">Stok Tersedia</th>
              <th className="py-2.5 px-3 text-right font-medium">Pemakaian/Hr</th>
              <th className="py-2.5 px-3 text-right font-medium">Estimasi Habis</th>
              <th className="py-2.5 px-3 font-medium">PO Masuk</th>
              <th className="py-2.5 pl-3 text-right font-medium">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
            {visibleMaterials.map((mat) => {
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
                          Buat PR
                        </button>
                      )}
                      {mat.restockRequested && (
                        <span className="text-xs font-label text-brand-teal mr-1">PR Aktif</span>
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
            })}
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
    labelCategoryFilter,
    setLabelCategoryFilter,
    markLabelComponentPrinted,
  } = useControlSystem();
  const [query, setQuery] = useState('');
  const [groupFilter, setGroupFilter] = useState<'Semua' | PrinterGroupId>('Semua');
  const [onlyNotReady, setOnlyNotReady] = useState<boolean>(false);
  const [expandedOrderIds, setExpandedOrderIds] = useState<Record<string, boolean>>({});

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
      o.styleCode.toLowerCase().includes(q) ||
      (o.modelName?.toLowerCase().includes(q) ?? false) ||
      (o.articleNo?.toLowerCase().includes(q) ?? false) ||
      (o.line?.toLowerCase().includes(q) ?? false) ||
      o.labelType.toLowerCase().includes(q) ||
      matchesBreakdown
    );
  });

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
            Cari status cetak, PODD, detail item label (Size, Shoebox, RFID, Special), dan PIC
          </p>
        </div>
        <p className="font-label text-label-sm text-light-on-surface-variant tabular-nums whitespace-nowrap">
          {filtered.length} PO · <strong className="text-status-critical">{totalNotReadyInFiltered} item Not ready</strong>
        </p>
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
              aria-label="Filter kategori label belum print"
              value={labelCategoryFilter}
              onChange={(e) => setLabelCategoryFilter(e.target.value as 'Semua' | LabelCategoryKey)}
              className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 text-body-sm"
            >
              <option value="Semua">Semua Kategori</option>
              {LABEL_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  Not Ready: {cat}
                </option>
              ))}
            </select>
            <select
              aria-label="Filter grup printer"
              value={groupFilter}
              onChange={(e) => setGroupFilter(e.target.value as 'Semua' | PrinterGroupId)}
              className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 text-body-sm"
            >
              <option value="Semua">Semua Grup</option>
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
              Hanya Not Ready
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
                <th className="py-2.5 pr-3 font-medium">PO / SO</th>
                <th className="py-2.5 px-3 font-medium">Buyer, Model &amp; Breakdown Sisa Label</th>
                <th className="py-2.5 px-3 font-medium">Grup</th>
                <th className="py-2.5 px-3 text-right font-medium">Cetak / Total</th>
                <th className="py-2.5 px-3 font-medium">PODD / LPD</th>
                <th className="py-2.5 px-3 font-medium">PIC</th>
                <th className="py-2.5 pl-3 text-right font-medium">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-light-on-surface-variant">
                    Tidak ada PO/SO yang cocok dengan filter ini.
                  </td>
                </tr>
              ) : (
                filtered.map((ord) => {
                  const picName = pics.find((p) => p.id === ord.assignedPicId)?.name ?? 'Belum ditugaskan';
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
                            {ord.buyer} · <span className="tabular-nums">{ord.styleCode}</span>
                            {ord.modelName && (
                              <span className="font-normal text-light-on-surface-variant">
                                {' '}
                                · {ord.modelName} ({ord.articleNo})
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
                          <div className="text-xs text-light-on-surface-variant">{ord.status}</div>
                        </td>
                        <td className="py-3 px-3 tabular-nums whitespace-nowrap">
                          <div>{ord.poddDate}</div>
                          {ord.lpdDate && (
                            <div className="text-xs text-light-on-surface-variant">LPD {ord.lpdDate}</div>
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
      </div>
    </div>
  );
}

export function DataUpdateView() {
  const { adjustments, uploadHistory, uploadTrackingReport, resetAllData } = useControlSystem();
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [parsedRows, setParsedRows] = useState<number>(6742);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSelectedFileName(file.name);
    if (file.name.endsWith('.csv') || file.name.endsWith('.tsv')) {
      try {
        const text = await file.text();
        const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
        setParsedRows(Math.max(1, lines.length - 1));
      } catch {
        setParsedRows(6742);
      }
    } else {
      setParsedRows(6742);
    }
  };

  return (
    <div className="flex flex-col gap-section">
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">Update Data Tracking</h1>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Upload Tracking Report PPIC terbaru agar data antrean, PODD, dan prioritas PIC tetap akurat
          </p>
        </div>
        <button
          type="button"
          onClick={resetAllData}
          className="px-3 py-2 rounded border border-light-outline-variant bg-light-surface-container-lowest hover:bg-light-surface-container-low font-label text-label-sm text-light-on-surface self-start"
        >
          Reset ke Baseline (04 Nov)
        </button>
      </header>

      <section className="grid grid-cols-1 lg:grid-cols-2 gap-gutter-md">
        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-headline text-headline-md text-light-on-surface">Upload Tracking Report</h2>
            <span
              className={`font-label text-label-sm ${
                adjustments.isDataStale ? 'text-status-warning' : 'text-status-safe'
              }`}
            >
              {adjustments.isDataStale
                ? `Perlu update (${adjustments.trackingDaysOld} hari lalu)`
                : `Terbaru (${adjustments.trackingDateLabel})`}
            </span>
          </div>

          <label className="border border-dashed border-light-outline-variant hover:border-brand-teal rounded-md p-6 flex flex-col items-center justify-center gap-2 text-center cursor-pointer transition-colors">
            <span className="material-symbols-outlined text-[28px] text-brand-teal" aria-hidden="true">
              upload_file
            </span>
            <span className="font-label text-label-lg text-light-on-surface">
              {selectedFileName || 'Pilih file Tracking Report (.xlsx atau .csv)'}
            </span>
            <span className="font-body text-body-sm text-light-on-surface-variant">
              Kolom standar PPIC: PO, SO, Buyer, Grup Printer, Qty, PODD, Status CS
            </span>
            <input type="file" accept=".csv,.tsv,.xlsx,.xls" onChange={handleFileChange} className="sr-only" />
          </label>

          <div className="flex flex-wrap items-center gap-gutter-sm">
            <button
              type="button"
              onClick={() =>
                uploadTrackingReport(selectedFileName || 'Tracking_Report_07Des2026.xlsx', parsedRows)
              }
              className="px-4 py-2 rounded bg-brand-teal text-on-brand-teal font-label text-label-lg hover:opacity-90 transition-opacity"
            >
              {selectedFileName ? 'Upload & Sinkronkan' : 'Gunakan Update Hari Ini (07 Des)'}
            </button>
          </div>
        </article>

        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
          <h2 className="font-headline text-headline-md text-light-on-surface">Riwayat Upload</h2>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
                  <th className="py-2 pr-3 font-medium">Nama File</th>
                  <th className="py-2 px-3 font-medium">Waktu Upload</th>
                  <th className="py-2 px-3 text-right font-medium">Baris</th>
                  <th className="py-2 pl-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
                {uploadHistory.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2.5 pr-3 font-semibold text-light-on-surface">{item.filename}</td>
                    <td className="py-2.5 px-3 text-light-on-surface-variant">{item.uploadedAt}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">
                      {formatIndonesianNumber(item.rowsProcessed)}
                    </td>
                    <td className="py-2.5 pl-3 font-label text-label-sm text-status-safe">{item.status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </article>
      </section>
    </div>
  );
}
