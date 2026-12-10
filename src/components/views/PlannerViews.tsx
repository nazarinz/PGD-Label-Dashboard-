import React, { useState } from 'react';
import { CAPACITY_LIMIT_DAYS, useControlSystem } from '../../context/ControlSystemContext';
import { formatCompactJuta, formatIndonesianNumber } from '../../data/initialData';
import { PrinterGroupId } from '../../types';
import { OrderLabelBreakdownPanel, OrderLabelInlineSummary } from '../OrderLabelBreakdown';

export function MendesakView() {
  const {
    orders,
    pics,
    urgentItemCount,
    urgentTotalPrs,
    assignPicToOrder,
    markOrderCompleted,
    logOrderProgress,
    markLabelComponentPrinted,
  } = useControlSystem();

  const [filterType, setFilterType] = useState<'semua' | 'lewat-podd' | 'kritis'>('semua');
  const [search, setSearch] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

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
        o.labelType.toLowerCase().includes(q)
      );
    }
    return true;
  });

  return (
    <div className="flex flex-col gap-section">
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">Daftar Mendesak</h1>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Antrean kritis: <strong className="text-status-critical tabular-nums">{urgentItemCount} item</strong>{' '}
            ({formatIndonesianNumber(urgentTotalPrs)} prs) lewat PODD atau mendekati deadline
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-sm">
          <div className="inline-flex rounded border border-light-outline-variant p-0.5 bg-light-surface-container-low">
            {(
              [
                { id: 'semua', label: 'Semua' },
                { id: 'lewat-podd', label: 'Lewat PODD' },
                { id: 'kritis', label: 'Kritis ≤ 2 Hari' },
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
                <th className="py-2.5 px-3 font-medium">Grup</th>
                <th className="py-2.5 px-3 text-right font-medium">Sisa Cetak</th>
                <th className="py-2.5 px-3 font-medium">PODD</th>
                <th className="py-2.5 px-3 font-medium">PIC</th>
                <th className="py-2.5 pl-3 text-right font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
              {urgentOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-light-on-surface-variant">
                    Tidak ada order mendesak yang cocok dengan filter ini.
                  </td>
                </tr>
              ) : (
                urgentOrders.map((ord) => {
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
                            {ord.buyer}
                            {ord.modelName ? ` · ${ord.modelName}` : ''}
                          </div>
                          <div className="text-light-on-surface-variant">{ord.labelType}</div>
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
                              ? `Lewat ${Math.abs(ord.daysDelta)} hr`
                              : ord.daysDelta === 0
                              ? 'Hari ini'
                              : `+${ord.daysDelta} hr`}
                          </span>
                        </td>
                        <td className="py-3 px-3">
                          <select
                            aria-label={`Pilih PIC untuk ${ord.poNumber}`}
                            value={ord.assignedPicId ?? ''}
                            onChange={(e) => assignPicToOrder(ord.id, e.target.value)}
                            className="rounded border border-light-outline-variant bg-light-surface-container-lowest px-2 py-1 text-xs text-light-on-surface focus:outline-none focus:border-brand-teal"
                          >
                            <option value="" disabled>
                              Pilih PIC...
                            </option>
                            {pics.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} ({p.primaryGroup})
                              </option>
                            ))}
                          </select>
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
      </div>
    </div>
  );
}

export function DeadlineLabelView() {
  const { orders, markLabelComponentPrinted } = useControlSystem();
  const [windowFilter, setWindowFilter] = useState<'semua' | 'lewat' | '3hari' | '7hari'>('semua');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const sorted = [...orders]
    .filter((o) => o.status !== 'Selesai')
    .filter((o) => {
      if (windowFilter === 'lewat') return o.daysDelta < 0;
      if (windowFilter === '3hari') return o.daysDelta >= 0 && o.daysDelta <= 3;
      if (windowFilter === '7hari') return o.daysDelta > 3 && o.daysDelta <= 7;
      return true;
    })
    .sort((a, b) => a.daysDelta - b.daysDelta);

  return (
    <div className="flex flex-col gap-section">
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">Deadline Label</h1>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Urutan deadline cetak label sebelum PODD packing
          </p>
        </div>

        <div className="inline-flex flex-wrap rounded border border-light-outline-variant p-0.5 bg-light-surface-container-low">
          {(
            [
              { id: 'semua', label: 'Semua' },
              { id: 'lewat', label: 'Lewat PODD' },
              { id: '3hari', label: '0–3 Hari' },
              { id: '7hari', label: '4–7 Hari' },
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
      </header>

      <div className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
              <th className="py-2.5 pr-3 font-medium">Deadline Label</th>
              <th className="py-2.5 px-3 font-medium">PODD Packing</th>
              <th className="py-2.5 px-3 font-medium">PO / Style</th>
              <th className="py-2.5 px-3 font-medium">Buyer, Material &amp; Sisa Label</th>
              <th className="py-2.5 px-3 font-medium">Grup</th>
              <th className="py-2.5 px-3 text-right font-medium">Progress</th>
              <th className="py-2.5 pl-3 text-right font-medium">Detail</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
            {sorted.map((ord) => {
              const pct = Math.round((ord.printedPrs / ord.qtyPrs) * 100);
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
                      {ord.poddDate}
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-label text-label-lg text-light-on-surface tabular-nums">{ord.poNumber}</div>
                      <div className="text-light-on-surface-variant">{ord.styleCode}</div>
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold">
                        {ord.buyer}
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
                      <div className="text-xs text-light-on-surface-variant">{ord.status}</div>
                      <div className="w-24 ml-auto h-1.5 bg-light-surface-container-low rounded-xs mt-1 overflow-hidden">
                        <div className="h-full bg-brand-teal" style={{ width: `${pct}%` }} />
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
                          onMarkPrinted={markLabelComponentPrinted}
                        />
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function JadwalTargetView() {
  const { printerGroups, reallocateGroupCapacity } = useControlSystem();
  const [fromGroup, setFromGroup] = useState<PrinterGroupId>('ADTP');
  const [toGroup, setToGroup] = useState<PrinterGroupId>('RFID');
  const [amountPrs, setAmountPrs] = useState<number>(250000);

  const handleTransfer = (e: React.FormEvent) => {
    e.preventDefault();
    if (fromGroup === toGroup || amountPrs <= 0) return;
    reallocateGroupCapacity(fromGroup, toGroup, amountPrs);
  };

  return (
    <div className="flex flex-col gap-section">
      <header>
        <h1 className="font-headline text-headline-lg text-light-on-surface">Jadwal &amp; Target Kapasitas</h1>
        <p className="font-body text-body-sm text-light-on-surface-variant">
          Beban antrean per grup printer dan simulasi pengalihan beban kerja (batas ideal {CAPACITY_LIMIT_DAYS} hari kerja)
        </p>
      </header>

      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-gutter-md">
        {printerGroups.map((grp) => {
          const overload = grp.queueDays > CAPACITY_LIMIT_DAYS;
          return (
            <article
              key={grp.id}
              className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-md flex flex-col gap-gutter-sm"
            >
              <span className="font-headline text-headline-md text-light-on-surface">{grp.name}</span>
              <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums">{grp.queueDays} hr</p>
              <p className="font-body text-body-sm text-light-on-surface-variant tabular-nums">
                Antrean: {formatCompactJuta(grp.queuePrs)} prs
              </p>
              <div className="pt-2 border-t border-light-outline-variant flex items-center justify-between text-xs">
                <span className="text-light-on-surface-variant tabular-nums">
                  {grp.machinesActive}/{grp.machinesTotal} mesin · {formatIndonesianNumber(grp.dailyCapacityPrs)}/hr
                </span>
                <span className={overload ? 'font-semibold text-status-critical' : 'font-semibold text-status-safe'}>
                  {overload ? `+${grp.queueDays - CAPACITY_LIMIT_DAYS} hr` : 'Aman'}
                </span>
              </div>
            </article>
          );
        })}
      </section>

      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        <div>
          <h2 className="font-headline text-headline-md text-light-on-surface">Alihkan Beban Antar Grup</h2>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Pindahkan batch yang kompatibel dari grup overload ke grup yang kapasitasnya masih longgar
          </p>
        </div>

        <form onSubmit={handleTransfer} className="grid grid-cols-1 sm:grid-cols-4 gap-gutter-md items-end">
          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-light-on-surface-variant">Dari Grup</span>
            <select
              value={fromGroup}
              onChange={(e) => setFromGroup(e.target.value as PrinterGroupId)}
              className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 text-body-sm"
            >
              {printerGroups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.queueDays} hr)
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-light-on-surface-variant">Ke Grup Tujuan</span>
            <select
              value={toGroup}
              onChange={(e) => setToGroup(e.target.value as PrinterGroupId)}
              className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 text-body-sm"
            >
              {printerGroups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.queueDays} hr)
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-light-on-surface-variant">Jumlah (prs)</span>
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
            disabled={fromGroup === toGroup || amountPrs <= 0}
            className="px-4 py-2 rounded bg-brand-teal text-on-brand-teal font-label text-label-lg hover:opacity-90 disabled:opacity-40 transition-opacity whitespace-nowrap"
          >
            Alihkan Beban
          </button>
        </form>
      </section>
    </div>
  );
}

export function PenugasanPicView() {
  const { pics, orders, assignPicToOrder, setSelectedPicId, setActiveSection } = useControlSystem();

  return (
    <div className="flex flex-col gap-section">
      <header>
        <h1 className="font-headline text-headline-lg text-light-on-surface">Penugasan PIC</h1>
        <p className="font-body text-body-sm text-light-on-surface-variant">
          Pembagian batch cetak ke operator per shift dan pantauan output harian
        </p>
      </header>

      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-gutter-md">
        {pics.map((pic) => {
          const assignedOrders = orders.filter((o) => o.assignedPicId === pic.id && o.status !== 'Selesai');
          const pct = Math.min(100, Math.round((pic.todayOutputPrs / pic.dailyTargetPrs) * 100));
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
                  <span className="text-light-on-surface-variant">Output Hari Ini</span>
                  <span className="font-semibold text-light-on-surface">
                    {formatIndonesianNumber(pic.todayOutputPrs)} / {formatIndonesianNumber(pic.dailyTargetPrs)} ({pct}%)
                  </span>
                </div>
                <div className="h-2 bg-light-surface-container-low rounded-xs overflow-hidden">
                  <div className="h-full bg-brand-teal" style={{ width: `${pct}%` }} />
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
                Buka Mode PIC · {pic.name.split(' ')[0]}
              </button>
            </article>
          );
        })}
      </section>

      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        <h2 className="font-headline text-headline-md text-light-on-surface">Penugasan Order Aktif</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
                <th className="py-2 pr-3 font-medium">PO Number</th>
                <th className="py-2 px-3 font-medium">Buyer &amp; Label</th>
                <th className="py-2 px-3 font-medium">Grup</th>
                <th className="py-2 px-3 text-right font-medium">Qty</th>
                <th className="py-2 pl-3 font-medium">PIC</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
              {orders
                .filter((o) => o.status !== 'Selesai')
                .map((ord) => (
                  <tr key={ord.id}>
                    <td className="py-2.5 pr-3 font-label text-label-lg tabular-nums">{ord.poNumber}</td>
                    <td className="py-2.5 px-3">
                      {ord.buyer} — {ord.labelType}
                    </td>
                    <td className="py-2.5 px-3 font-label text-label-sm">{ord.printerGroup}</td>
                    <td className="py-2.5 px-3 text-right tabular-nums">{formatIndonesianNumber(ord.qtyPrs)}</td>
                    <td className="py-2.5 pl-3">
                      <select
                        aria-label={`Tugaskan PIC untuk ${ord.poNumber}`}
                        value={ord.assignedPicId ?? ''}
                        onChange={(e) => assignPicToOrder(ord.id, e.target.value)}
                        className="rounded border border-light-outline-variant bg-light-surface px-2.5 py-1 text-xs"
                      >
                        <option value="" disabled>
                          Belum ada PIC
                        </option>
                        {pics.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.primaryGroup})
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function SpecialLabelView() {
  const { orders, csBlockedCount, csBlockedPrs, escalateOrResolveCs } = useControlSystem();
  const specialOrders = orders.filter((o) => o.isSpecialLabel);

  return (
    <div className="flex flex-col gap-section">
      <header>
        <h1 className="font-headline text-headline-lg text-light-on-surface">Special Label (CS)</h1>
        <p className="font-body text-body-sm text-light-on-surface-variant">
          Pantau status approval artwork &amp; data variabel (CS = Y) sebelum order naik mesin
        </p>
      </header>

      <section className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg">
          <p className="font-label text-label-sm text-status-warning">Pending CS = N (Deadline ≤ 7 hari)</p>
          <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums mt-1">
            {formatIndonesianNumber(csBlockedPrs)} prs ({csBlockedCount} order)
          </p>
          <p className="font-body text-body-sm text-light-on-surface-variant mt-1">
            Perlu eskalasi ke tim CS buyer agar tidak melewati jadwal PODD.
          </p>
        </article>

        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg">
          <p className="font-label text-label-sm text-status-safe">Siap Cetak (CS = Y)</p>
          <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums mt-1">
            {specialOrders.filter((o) => o.csReady === 'Y').length} batch
          </p>
          <p className="font-body text-body-sm text-light-on-surface-variant mt-1">
            Artwork dan data variabel sudah disetujui untuk dicetak.
          </p>
        </article>
      </section>

      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        <h2 className="font-headline text-headline-md text-light-on-surface">Order Special Label</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
                <th className="py-2.5 pr-3 font-medium">PO / SO</th>
                <th className="py-2.5 px-3 font-medium">Buyer &amp; Detail Label</th>
                <th className="py-2.5 px-3 text-right font-medium">Qty (prs)</th>
                <th className="py-2.5 px-3 font-medium">Sisa PODD</th>
                <th className="py-2.5 px-3 font-medium">Status CS</th>
                <th className="py-2.5 pl-3 text-right font-medium">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
              {specialOrders.map((ord) => (
                <tr key={ord.id}>
                  <td className="py-3 pr-3">
                    <div className="font-label text-label-lg tabular-nums">{ord.poNumber}</div>
                    <div className="text-light-on-surface-variant tabular-nums">{ord.soNumber}</div>
                  </td>
                  <td className="py-3 px-3">
                    <div className="font-semibold text-light-on-surface">{ord.buyer}</div>
                    <div className="text-light-on-surface-variant">{ord.labelType}</div>
                    {ord.notes && <div className="text-xs text-status-warning mt-0.5">{ord.notes}</div>}
                  </td>
                  <td className="py-3 px-3 text-right tabular-nums font-semibold">
                    {formatIndonesianNumber(ord.qtyPrs)}
                  </td>
                  <td className="py-3 px-3 tabular-nums">{ord.daysDelta} hari</td>
                  <td
                    className={`py-3 px-3 font-label text-label-sm ${
                      ord.csReady === 'N' ? 'text-status-warning' : 'text-status-safe'
                    }`}
                  >
                    CS = {ord.csReady}
                  </td>
                  <td className="py-3 pl-3 text-right whitespace-nowrap">
                    {ord.csReady === 'N' ? (
                      <div className="inline-flex gap-2">
                        <button
                          type="button"
                          onClick={() => escalateOrResolveCs(ord.id, 'escalate')}
                          className="px-3 py-1.5 rounded bg-status-warning text-on-status-warning font-label text-label-sm hover:opacity-90"
                        >
                          Eskalasi CS
                        </button>
                        <button
                          type="button"
                          onClick={() => escalateOrResolveCs(ord.id, 'approve')}
                          className="px-3 py-1.5 rounded bg-brand-teal text-on-brand-teal font-label text-label-sm hover:opacity-90"
                        >
                          Approve CS = Y
                        </button>
                      </div>
                    ) : (
                      <span className="font-label text-label-sm text-status-safe">Siap Cetak</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
