import { displayLabelType, displayLabelStatus } from '../../utils/displayLabels';
import React, { useState } from 'react';
import { useControlSystem } from '../../context/ControlSystemContext';
import { formatIndonesianNumber, formatTodayLabel } from '../../data/initialData';
import { formatBuyerDisplay } from '../../utils/buyerFormat';
import { PriorityBasisToggle } from '../PriorityBasisToggle';
import { achievementPct, assignedBatchItem, PRINT_BATCH_LIMIT, type PrintBatchItem } from '../../utils/printBatch';

export function ModePicView() {
  const {
    pics,
    selectedPicId,
    setSelectedPicId,
    orders,
    priorityBasisLabel,
    setActiveSection,
    logOrderProgress,
    markOrderCompleted,
    markLabelComponentPrinted,
    flagOrderHambatan,
    databaseRole, usesSupabase, syncStatus, searchAdditionalPrint, submitPrintBatch,

  } = useControlSystem();

  const [customInputs, setCustomInputs] = useState<Record<string, string>>({});
  const [blockerOrderId, setBlockerOrderId] = useState<string | null>(null);
  const [blockerType, setBlockerType] = useState<'Hambatan Material' | 'Hambatan CS'>('Hambatan Material');
  const [blockerNote, setBlockerNote] = useState<string>('');
  const [batch, setBatch] = useState<PrintBatchItem[]>([]);
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<PrintBatchItem[]>([]);
  const [searched, setSearched] = useState(false);
  const [searching, setSearching] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmBatch, setConfirmBatch] = useState(false);
  const [batchError, setBatchError] = useState('');
  const [batchNotice, setBatchNotice] = useState('');


  const activePic = pics.find((p) => p.id === selectedPicId) ?? pics[0];

  if (!activePic) {
    return (
      <div className="min-h-screen bg-light-surface text-light-on-surface flex flex-col">
        <header className="bg-light-surface-container-lowest border-b border-light-outline-variant px-gutter-lg py-gutter-md flex items-center justify-between gap-gutter-md">
          <div>
            <h1 className="font-headline text-headline-md text-light-on-surface">PIC Mode · Production Floor</h1>
            <p className="font-body text-body-sm text-light-on-surface-variant">{formatTodayLabel()}</p>
          </div>
          <button
            type="button"
            onClick={() => setActiveSection('executive-dashboard')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded bg-light-surface-container-low hover:bg-light-surface-container border border-light-outline-variant font-label text-label-lg text-light-on-surface min-h-[44px]"
          >
            Kembali ke Dashboard
          </button>
        </header>
        <main className="flex-1 max-w-3xl w-full mx-auto p-gutter-lg flex items-center justify-center">
          <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-8 text-center flex flex-col items-center gap-3 w-full">
            <h2 className="font-headline text-headline-md text-light-on-surface">Belum ada data PIC &amp; order</h2>
            <p className="font-body text-body-sm text-light-on-surface-variant max-w-md">
              Silakan unggah laporan Printer &amp; Material atau file JSON hasil Python ETL pada menu Update Data terlebih dahulu.
            </p>
            <button
              type="button"
              onClick={() => setActiveSection('data-update')}
              className="mt-1 px-4 py-2.5 rounded bg-brand-teal text-on-brand-teal font-label text-label-lg hover:opacity-90"
            >
              Upload Data
            </button>
          </div>
        </main>
      </div>
    );
  }

  const picOrders = orders
    .filter((o) => {
      if (o.status === 'Selesai') return false;
      if (o.assignedPicId === activePic.id) return true;
      return (o.labelBreakdown ?? []).some((b) => {
        if (b.status !== 'Not ready') return false;
        if (b.assignedPicId) return b.assignedPicId === activePic.id;
        const groupPics = pics.filter((p) => p.primaryGroup === b.printerGroup);
        return groupPics.length === 1 && groupPics[0].id === activePic.id;
      });
    })
    .sort((a, b) => a.daysDelta - b.daysDelta);

  const shiftPct = achievementPct(activePic.todayOutputPrs, activePic.dailyTargetPrs);
  const canBatch = usesSupabase && databaseRole === 'pic';
  const batchTotal = batch.reduce((total, item) => total + item.remaining, 0);
  const staleAssigned = batch.some(item => !item.additional &&
    !picOrders.some(order => order.id === item.id &&
      assignedBatchItem(order, activePic.id, activePic.primaryGroup)?.remaining === item.remaining));
  const toggleBatch = (item: PrintBatchItem) => {
    if (submitting) return;
    setConfirmBatch(false);
    setBatchError('');
    setBatchNotice('');
    if (batch.some(row => row.id === item.id)) {
      setBatch(previous => previous.filter(row => row.id !== item.id));
    } else if (batch.length < PRINT_BATCH_LIMIT) {
      setBatch(previous => [...previous, item]);
    } else setBatchError('Maksimal 50 order dalam satu submit.');
  };
  const handleSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    setSearching(true); setBatchError(''); setSearched(false); setResults([]);
    try { setResults(await searchAdditionalPrint(query.trim())); setSearched(true); }
    catch (error) { setBatchError(error instanceof Error ? error.message : 'Pencarian gagal.'); }
    finally { setSearching(false); }
  };
  const handleBatchSubmit = async () => {
    if (!batch.length || submitting || staleAssigned || syncStatus === 'offline') return;
    if (!confirmBatch) { setConfirmBatch(true); return; }
    setSubmitting(true); setBatchError(''); setBatchNotice('');
    try {
      const result = await submitPrintBatch(batch);
      setBatchNotice(`${result.completed} order · ${formatIndonesianNumber(result.outputPrs)} prs tersimpan ke Supabase.`);
      setBatch([]); setResults([]); setSearched(false); setQuery('');
    } catch (error) {
      setBatchError(error instanceof Error ? error.message : 'Submit belum terkonfirmasi. Periksa data sebelum mengulangi.');
    } finally { setSubmitting(false); setConfirmBatch(false); }
  };

  const handleReportBlocker = (e: React.FormEvent) => {
    e.preventDefault();
    if (!blockerOrderId) return;
    flagOrderHambatan(blockerOrderId, blockerType, blockerNote);
    setBlockerOrderId(null);
    setBlockerNote('');
  };

  return (
    <div className="min-h-screen bg-light-surface text-light-on-surface flex flex-col">
      {/* Top PIC Tablet Bar */}
      <header className="bg-light-surface-container-lowest border-b border-light-outline-variant px-gutter-lg py-gutter-md flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div>
          <h1 className="font-headline text-headline-md text-light-on-surface">PIC Mode · Production Floor</h1>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            {formatTodayLabel()} · {activePic.machineCode} · {activePic.shift}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <PriorityBasisToggle compact />
          <label className="flex items-center gap-2">
            <span className="font-label text-label-sm text-light-on-surface-variant">PIC:</span>
            <select
              value={activePic.id}
              onChange={(e) => setSelectedPicId(e.target.value)}
              className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 font-label text-label-lg text-light-on-surface min-h-[44px]"
            >
              {pics.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.primaryGroup})
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            onClick={() => setActiveSection('executive-dashboard')}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded bg-light-surface-container-low hover:bg-light-surface-container border border-light-outline-variant font-label text-label-lg text-light-on-surface min-h-[44px]"
          >
            Kembali ke Dashboard
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-5xl w-full mx-auto p-gutter-lg flex flex-col gap-section">
        {/* Shift Progress Card */}
        <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
          <div className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-light-on-surface-variant">
              Shift Target {activePic.name}
            </span>
            <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums">
              {formatIndonesianNumber(activePic.todayOutputPrs)}{' '}
              <span className="text-body-md font-normal text-light-on-surface-variant">
                / {formatIndonesianNumber(activePic.dailyTargetPrs)} prs ({shiftPct}%)
              </span>
            </p>
          </div>
          <div className="w-full sm:w-72">
            <div className="h-3 rounded-xs bg-light-surface-container-low overflow-hidden">
              <div className="h-full bg-brand-teal transition-all" style={{ width: `${Math.min(100, shiftPct)}%` }} />
            </div>
            <p className="font-body text-body-sm text-light-on-surface-variant mt-1 text-right tabular-nums">
              {picOrders.length} batch pending
            </p>
            {shiftPct > 100 && <p className="mt-1 text-xs text-right text-status-safe font-semibold">
              Above Target: +{formatIndonesianNumber(activePic.todayOutputPrs - activePic.dailyTargetPrs)} prs
            </p>}
            {usesSupabase && <p className="text-xs text-right text-light-on-surface-variant mt-1" role="status">
              {syncStatus === 'realtime' ? 'Realtime Active' : syncStatus === 'polling' ? 'Auto Sync (periodik)' : syncStatus === 'offline' ? 'Sync Offline' : 'Connecting…'}
            </p>}
          </div>
        </section>

        {canBatch && (
          <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-3" aria-label="Bulk Submit dan Additional Print">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-headline text-headline-md">Daily Print Submission</h2>
                <p className="text-sm text-light-on-surface-variant">Centang order yang seluruh label sisanya sudah selesai dicetak, atau cari PO/SO tambahan.</p>
              </div>
              <button type="button" disabled={submitting || !batch.length} onClick={() => { setBatch([]); setConfirmBatch(false); }}
                className="px-3 py-2 rounded border border-light-outline-variant text-sm disabled:opacity-40">Clear Selection</button>
            </div>
            <form onSubmit={handleSearch} className="flex flex-wrap items-end gap-2">
              <label className="flex-1 min-w-[180px] flex flex-col gap-1 text-sm font-semibold">
                Additional Print
                <input value={query} onChange={e => { setQuery(e.target.value); setResults([]); setSearched(false); }} disabled={searching || submitting}
                  placeholder="Nomor PO atau SO lengkap" className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 min-h-[44px]" required minLength={3} maxLength={100} />
              </label>
              <button type="submit" disabled={searching || submitting || query.trim().length < 3}
                className="px-4 py-2 min-h-[44px] rounded border border-brand-teal text-brand-teal font-semibold disabled:opacity-40">{searching ? 'Mencari…' : 'Cari PO/SO'}</button>
            </form>
            {searched && !results.length && <p className="text-sm text-light-on-surface-variant">Tidak ditemukan order tambahan yang memenuhi syarat (grup sendiri, belum ditugaskan, CS siap, seluruh label sisa dapat dicetak).</p>}
            {results.length > 0 && <div className="divide-y divide-light-outline-variant max-h-60 overflow-y-auto border border-light-outline-variant rounded">
              {results.map(item => <label key={item.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                <input type="checkbox" checked={batch.some(b => b.id === item.id)} disabled={submitting} onChange={() => toggleBatch(item)} />
                <span className="flex-1">PO {item.poNumber} · SO {item.soNumber}{item.articleNo ? ' · ' + item.articleNo : ''}</span>
                <span className="tabular-nums font-semibold">{formatIndonesianNumber(item.remaining)} prs</span>
              </label>)}
            </div>}
            {batch.length > 0 && <div className="border border-light-outline-variant rounded divide-y divide-light-outline-variant max-h-60 overflow-y-auto">
              {batch.map(item => <div key={item.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                <div className="flex-1 min-w-0"><span className="font-semibold">PO {item.poNumber} · SO {item.soNumber}</span>
                  <span className="block text-xs text-light-on-surface-variant">{item.additional ? 'Additional Print' : 'Assigned Order'}{item.articleNo ? ' · ' + item.articleNo : ''}</span>
                </div>
                <span className="font-semibold tabular-nums">{formatIndonesianNumber(item.remaining)} prs</span>
                <button type="button" disabled={submitting} onClick={() => toggleBatch(item)} className="px-2 py-1 text-status-critical" aria-label={'Hapus PO ' + item.poNumber}>Hapus</button>
              </div>)}
            </div>}
            {staleAssigned && <p role="alert" className="text-sm text-status-warning">Pilihan berubah sejak sinkronisasi. Hapus order yang berubah lalu pilih kembali.</p>}
            {batchError && <p role="alert" className="text-sm text-status-warning">{batchError}</p>}
            {batchNotice && <p role="status" className="text-sm text-status-safe">{batchNotice}</p>}
            {confirmBatch && <p className="text-sm font-semibold text-status-warning">Pastikan seluruh sisa label untuk order yang dipilih benar-benar sudah dicetak. Konfirmasi akan menyimpan seluruh pilihan sekaligus.</p>}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-light-outline-variant pt-3">
              <span className="font-semibold tabular-nums text-sm">{batch.length}/50 order · {formatIndonesianNumber(batchTotal)} prs</span>
              <div className="flex gap-2">
                {confirmBatch && <button type="button" disabled={submitting} onClick={() => setConfirmBatch(false)} className="px-3 py-2 rounded border border-light-outline-variant">Batal</button>}
                <button type="button" disabled={!batch.length || submitting || staleAssigned || syncStatus === 'offline'} onClick={() => void handleBatchSubmit()}
                  className="px-4 py-2.5 rounded min-h-[44px] bg-brand-teal text-on-brand-teal font-label text-label-lg disabled:opacity-40">
                  {submitting ? 'Menyimpan…' : confirmBatch ? 'Konfirmasi submit' : 'Bulk Submit'}
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Prioritized Job Queue Cards (Large Touch Targets & PIC Typography) */}
        <section aria-label="Pending Print List" className="flex flex-col gap-gutter-md">
          {picOrders.length === 0 ? (
            <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-8 text-center">
              <p className="font-headline text-headline-md text-light-on-surface">
                Seluruh order untuk {activePic.name} telah selesai.
              </p>
              <p className="font-body text-body-sm text-light-on-surface-variant mt-1">
                Pilih PIC lain atau kembali ke Dashboard untuk assign batch baru.
              </p>
            </div>
          ) : (
            picOrders.map((ord, index) => {
              const remaining = Math.max(0, ord.qtyPrs - ord.printedPrs);
              const pct = Math.round((ord.printedPrs / ord.qtyPrs) * 100);
              const customVal = customInputs[ord.id] ?? '';
              const batchItem = canBatch ? assignedBatchItem(ord, activePic.id, activePic.primaryGroup) : null;
              const activeBreakdown = (ord.labelBreakdown ?? []).filter((b) => b.status !== 'NO NEED');
              const notReadyCount = activeBreakdown.filter((b) => b.status === 'Not ready').length;
              const ownNotReadyComps = activeBreakdown.filter(
                (b) => b.status === 'Not ready' && b.printerGroup === activePic.primaryGroup
              );
              const otherGroupNotReadyComps = activeBreakdown.filter(
                (b) => b.status === 'Not ready' && b.printerGroup !== activePic.primaryGroup
              );
              const canOperateOrder =
                ord.printerGroup === activePic.primaryGroup || ownNotReadyComps.length > 0;
              const readyCount = activeBreakdown.filter(
                (b) => b.status === 'Printed' || b.status === 'Supplier'
              ).length;

              return (
                <article
                  key={ord.id}
                  className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-gutter-sm">
                    <div className="flex flex-col gap-1">
                      <p className="font-label text-label-sm tabular-nums text-light-on-surface-variant">
                        Prioritas {index + 1} ·{' '}
                        <span
                          className={
                            ord.daysDelta < 0
                              ? 'text-status-critical'
                              : ord.daysDelta <= 3
                              ? 'text-status-warning'
                              : 'text-light-on-surface'
                          }
                        >
                          {ord.daysDelta < 0
                            ? `Melewati ${priorityBasisLabel} ${Math.abs(ord.daysDelta)} hari kerja`
                            : `${priorityBasisLabel} ${ord.daysDelta} hari kerja tersisa`}
                          {ord.priorityDate ? ` (${ord.priorityDate})` : ''}
                        </span>
                        {ord.csReady === 'N' && (
                          <span className="text-status-warning"> · Pending CS (CS = N)</span>
                        )}
                      </p>
                      <h2 className="font-pic text-pic-item text-light-on-surface">
                        {formatBuyerDisplay(ord)} — {ord.modelName ?? displayLabelType(ord.labelType)}
                      </h2>
                      <p className="font-body text-body-md text-light-on-surface-variant tabular-nums">
                        PO {ord.poNumber} · SO {ord.soNumber} · Style {ord.styleCode}
                        {ord.line ? ` · Line ${ord.line}` : ''} · Material {ord.materialCode}
                        {ord.gpsCustNo ? ` · GPS ${ord.gpsCustNo}` : ''}
                        {ord.siCode ? ` · SI ${ord.siCode}` : ''}
                      </p>
                    </div>

                    <div className="sm:text-right shrink-0 flex flex-col gap-1">
                      {batchItem && <label className="text-sm font-semibold flex items-center justify-end gap-2">
                        <input type="checkbox" checked={batch.some(item => item.id === batchItem.id)}
                          disabled={submitting} onChange={() => toggleBatch(batchItem)} />
                        Pilih untuk Bulk Submit
                      </label>}
                      <p className="font-label text-label-sm text-light-on-surface-variant">Remaining Qty</p>
                      <p className="font-pic text-pic-qty text-brand-teal tabular-nums">
                        {formatIndonesianNumber(remaining)} prs
                      </p>
                      <p className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                        Printed {pct}% ({formatIndonesianNumber(ord.printedPrs)} / {formatIndonesianNumber(ord.qtyPrs)})
                      </p>
                    </div>
                  </div>

                  {/* Breakdown Komponen Label Belum Di-Print (Flattened Hairline List) */}
                  {activeBreakdown.length > 0 && (
                    <div className="border-t border-light-outline-variant pt-3 flex flex-col gap-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-label text-label-sm text-light-on-surface">
                          Detail Item Label ({notReadyCount} belum print)
                        </span>
                        <span className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                          {readyCount} item sudah siap
                        </span>
                      </div>
                      <div className="divide-y divide-light-outline-variant">
                        {activeBreakdown.map((comp) => {
                          const compEligiblePics = pics.filter(
                            (p) => p.primaryGroup === comp.printerGroup
                          );
                          const compAssignedPic = comp.assignedPicId
                            ? pics.find((p) => p.id === comp.assignedPicId)
                            : compEligiblePics.length === 1
                            ? compEligiblePics[0]
                            : undefined;
                          const ownerLabel =
                            compAssignedPic?.name ??
                            (compEligiblePics.map((p) => p.name).join(' / ') || comp.printerGroup);
                          const isOwnGroup = comp.printerGroup === activePic.primaryGroup;
                          const isAssignedOtherPic = Boolean(
                            comp.assignedPicId && comp.assignedPicId !== activePic.id
                          );
                          const canPrintComp =
                            comp.status === 'Not ready' && isOwnGroup && !isAssignedOtherPic;

                          return (
                            <div
                              key={comp.category}
                              className="py-2 flex flex-wrap items-center justify-between gap-3"
                            >
                              <div className="min-w-0 flex-1">
                                <span className="font-label text-label-sm text-light-on-surface-variant">
                                  {comp.category}
                                </span>
                                <span className="mx-2 text-light-on-surface-variant">·</span>
                                <span className="font-label text-label-lg text-light-on-surface tabular-nums">
                                  {comp.itemCode}
                                </span>
                                <span className="ml-2 text-xs text-light-on-surface-variant tabular-nums">
                                  {comp.printerGroup} · PIC: {ownerLabel} ·{' '}
                                  {comp.status === 'Not ready'
                                    ? `${formatIndonesianNumber(comp.qtyPrs)} pcs · Not Ready`
                                    : `${displayLabelStatus(comp.status)}${comp.printDate ? ` (${comp.printDate})` : ''}`}
                                </span>
                              </div>
                              {comp.status === 'Not ready' ? (
                                canPrintComp ? (
                                  <button
                                    type="button"
                                    disabled={submitting || ord.csReady === 'N'}
                                    onClick={() =>
                                      markLabelComponentPrinted(ord.id, comp.category, activePic.id)
                                    }
                                    className="px-3 py-2 rounded bg-brand-teal text-on-brand-teal font-label text-label-sm min-h-[40px] shrink-0 hover:opacity-90 disabled:opacity-40"
                                  >
                                    Mark as Printed
                                  </button>
                                ) : (
                                  <span
                                    className="font-label text-label-sm text-light-on-surface-variant shrink-0"
                                    title={`Label ini hanya dapat dicetak oleh PIC ${comp.printerGroup}`}
                                  >
                                    {!isOwnGroup
                                      ? `Khusus ${comp.printerGroup} (${ownerLabel})`
                                      : `Tugas ${ownerLabel}`}
                                  </span>
                                )
                              ) : (
                                <span className="font-label text-label-sm text-status-safe shrink-0">
                                  Ready
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Touch-friendly Action Strip */}
                  <div className="pt-gutter-sm border-t border-light-outline-variant flex flex-wrap items-center justify-between gap-gutter-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={submitting || ord.csReady === 'N' || !canOperateOrder}
                        onClick={() => logOrderProgress(ord.id, Math.min(5000, remaining), activePic.id)}
                        className="px-4 py-2.5 rounded border border-light-outline-variant bg-light-surface-container-low hover:bg-light-surface-container font-label text-label-lg text-light-on-surface min-h-[44px] disabled:opacity-40"
                      >
                        +5.000 prs
                      </button>
                      <button
                        type="button"
                        disabled={submitting || ord.csReady === 'N' || !canOperateOrder}
                        onClick={() => logOrderProgress(ord.id, Math.min(10000, remaining), activePic.id)}
                        className="px-4 py-2.5 rounded border border-light-outline-variant bg-light-surface-container-low hover:bg-light-surface-container font-label text-label-lg text-light-on-surface min-h-[44px] disabled:opacity-40"
                      >
                        +10.000 prs
                      </button>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min={500}
                          step={500}
                          placeholder="Jumlah..."
                          value={customVal}
                          onChange={(e) => setCustomInputs((prev) => ({ ...prev, [ord.id]: e.target.value }))}
                          className="w-28 px-3 py-2 rounded border border-light-outline-variant bg-light-surface text-body-sm tabular-nums min-h-[44px]"
                        />
                        <button
                          type="button"
                          disabled={submitting || ord.csReady === 'N' || !canOperateOrder || !Number(customVal)}
                          onClick={() => {
                            const val = Number(customVal);
                            if (val > 0) {
                              logOrderProgress(ord.id, val, activePic.id);
                              setCustomInputs((prev) => ({ ...prev, [ord.id]: '' }));
                            }
                          }}
                          className="px-3 py-2.5 rounded bg-light-secondary-container text-light-on-secondary-container font-label text-label-sm min-h-[44px] disabled:opacity-40"
                        >
                          Input
                        </button>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setBlockerOrderId(blockerOrderId === ord.id ? null : ord.id)}
                        className="px-4 py-2.5 rounded border border-status-warning text-status-warning hover:bg-status-warning-container font-label text-label-lg min-h-[44px]"
                      >
                        Report Issue
                      </button>
                      <button
                        type="button"
                        disabled={
                          submitting || ord.csReady === 'N' ||
                          !canOperateOrder ||
                          (ownNotReadyComps.length === 0 && notReadyCount > 0)
                        }
                        onClick={() => markOrderCompleted(ord.id, activePic.id)}
                        className="px-5 py-2.5 rounded bg-brand-teal text-on-brand-teal hover:opacity-90 font-label text-label-lg min-h-[44px] disabled:opacity-40"
                      >
                        {otherGroupNotReadyComps.length > 0 && ownNotReadyComps.length > 0
                          ? `Selesai (${activePic.primaryGroup})`
                          : 'Tandai Selesai'}
                      </button>
                    </div>
                  </div>

                  {blockerOrderId === ord.id && (
                    <form
                      onSubmit={handleReportBlocker}
                      className="border-t border-light-outline-variant pt-3 flex flex-col sm:flex-row gap-gutter-sm items-end"
                    >
                      <label className="flex flex-col gap-1">
                        <span className="font-label text-label-sm text-status-warning">Issue Type</span>
                        <select
                          value={blockerType}
                          onChange={(e) =>
                            setBlockerType(e.target.value as 'Hambatan Material' | 'Hambatan CS')
                          }
                          className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 text-body-sm"
                        >
                          <option value="Hambatan Material">Material Habis / Bermasalah</option>
                          <option value="Hambatan CS">Revisi Artwork / CS = N</option>
                        </select>
                      </label>
                      <label className="flex-1 flex flex-col gap-1 w-full">
                        <span className="font-label text-label-sm text-status-warning">Remarks</span>
                        <input
                          type="text"
                          required
                          value={blockerNote}
                          onChange={(e) => setBlockerNote(e.target.value)}
                          placeholder="Jelaskan kendala di mesin..."
                          className="w-full rounded border border-light-outline-variant bg-light-surface px-3 py-2 text-body-sm"
                        />
                      </label>
                      <button
                        type="submit"
                        className="px-4 py-2 rounded bg-status-warning text-on-status-warning font-label text-label-sm min-h-[40px]"
                      >
                        Submit Issue
                      </button>
                    </form>
                  )}
                </article>
              );
            })
          )}
        </section>
      </main>
    </div>
  );
}
