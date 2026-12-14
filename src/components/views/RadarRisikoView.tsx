import React, { useState } from 'react';
import { useControlSystem } from '../../context/ControlSystemContext';
import { formatIndonesianNumber } from '../../data/initialData';
import { PrinterGroupId } from '../../types';
import { formatBuyerDisplay } from '../../utils/buyerFormat';
import { PriorityBasisToggle } from '../PriorityBasisToggle';
import { estimateClearanceCalendarDate } from '../../utils/workCalendar';

export function RadarRisikoView() {
  const {
    orders,
    materials,
    printerGroups,
    setActiveSection,
    priorityBasisLabel,
    urgentItemCount,
    urgentTotalPrs,
    todayIso,
    holidayIsoSet,
  } = useControlSystem();

  const [selectedGroup, setSelectedGroup] = useState<'Semua' | PrinterGroupId>('Semua');

  const filteredOrders = orders.filter(
    (o) => (selectedGroup === 'Semua' || o.printerGroup === selectedGroup) && o.status !== 'Selesai'
  );

  const overdueOrders = filteredOrders.filter((o) => o.daysDelta < 0);
  const nearDeadlineOrders = filteredOrders.filter((o) => o.daysDelta >= 0 && o.daysDelta <= 3);
  const csBlockedOrders = filteredOrders.filter((o) => o.csReady === 'N');
  const lowMaterials = materials.filter(
    (m) => m.daysRemaining < 3 && (selectedGroup === 'Semua' || m.printerGroup === selectedGroup)
  );

  return (
    <div className="flex flex-col gap-section">
      <header className="flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md">
        <div>
          <h1 className="font-headline text-headline-lg text-light-on-surface">Risk Monitoring</h1>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Pantauan potensi keterlambatan {priorityBasisLabel}, pending approval CS, dan stok material kritis
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <PriorityBasisToggle compact />
          <div
            role="group"
            aria-label="Filter grup printer"
            className="inline-flex flex-wrap rounded border border-light-outline-variant p-0.5 bg-light-surface-container-low shrink-0"
          >
            {(['Semua', 'ADTP', 'Snap 700', 'Snap 500', 'RFID'] as const).map((grp) => (
              <button
                key={grp}
                type="button"
                onClick={() => setSelectedGroup(grp)}
                className={`px-3 py-1.5 rounded-sm font-label text-label-sm transition-colors whitespace-nowrap ${
                  selectedGroup === grp
                    ? 'bg-light-surface-container-lowest text-light-on-surface'
                    : 'text-light-on-surface-variant hover:text-light-on-surface'
                }`}
              >
                {grp}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Risk Matrix Summary */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-gutter-md">
        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-sm">
          <span className="font-label text-label-sm text-status-critical">
            Risiko {priorityBasisLabel}
          </span>
          <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums">
            {urgentItemCount} item ({formatIndonesianNumber(urgentTotalPrs)} prs)
          </p>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            {overdueOrders.length} order prioritas telah melewati {priorityBasisLabel} dan perlu segera dicetak.
          </p>
          <button
            type="button"
            onClick={() => setActiveSection('mendesak')}
            className="mt-auto self-start font-label text-label-lg text-brand-teal hover:underline"
          >
            Buka Daftar Mendesak
          </button>
        </article>

        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-sm">
          <span className="font-label text-label-sm text-status-warning">
            Pending Approval CS
          </span>
          <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums">
            {csBlockedOrders.length} order tertahan
          </p>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Order special label menunggu konfirmasi CS = Y sebelum dapat diproses pada mesin cetak.
          </p>
          <button
            type="button"
            onClick={() => setActiveSection('special-label')}
            className="mt-auto self-start font-label text-label-lg text-brand-teal hover:underline"
          >
            Kelola Special Label
          </button>
        </article>

        <article className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-sm">
          <span className="font-label text-label-sm text-status-warning">
            Stok Material &lt; 3 Hari
          </span>
          <p className="font-kpi text-kpi-lg text-light-on-surface tabular-nums">
            {lowMaterials.length} material kritis
          </p>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Stok ribbon, satin, atau inlay RFID menipis dan berisiko menghentikan operasi mesin.
          </p>
          <button
            type="button"
            onClick={() => setActiveSection('stok-material')}
            className="mt-auto self-start font-label text-label-lg text-brand-teal hover:underline"
          >
            Periksa Stok Material
          </button>
        </article>
      </section>

      {/* Printer Group Risk Breakdown */}
      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="font-headline text-headline-md text-light-on-surface">
              Sisa Belum Print per Grup Printer
            </h2>
            <p className="font-body text-body-sm text-light-on-surface-variant">
              Perbandingan sisa belum print saat ini terhadap batas ideal 20 hari kerja dan mesin aktif
            </p>
          </div>
          <button
            type="button"
            onClick={() => setActiveSection('jadwal-target')}
            className="px-3 py-2 rounded bg-brand-teal text-on-brand-teal font-label text-label-sm hover:opacity-90 transition-opacity whitespace-nowrap self-start"
          >
            Alihkan Beban
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
                <th className="py-2.5 pr-4 font-medium">Grup Printer</th>
                <th className="py-2.5 px-4 font-medium">Mesin Aktif</th>
                <th className="py-2.5 px-4 text-right font-medium">Kapasitas / Hari</th>
                <th className="py-2.5 px-4 text-right font-medium">Belum Print (prs)</th>
                <th className="py-2.5 px-4 text-right font-medium">Estimasi Clearance</th>
                <th className="py-2.5 pl-4 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
              {printerGroups.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-light-on-surface-variant">
                    Belum ada data grup printer. Silakan unggah data pada menu Update Data terlebih dahulu.
                  </td>
                </tr>
              ) : (
                printerGroups
                  .filter((g) => selectedGroup === 'Semua' || g.id === selectedGroup)
                  .map((grp) => {
                    const statusLabel =
                      grp.queueDays >= 40
                        ? { text: 'Kritis (Overload)', cls: 'text-status-critical' }
                        : grp.queueDays > 20
                        ? { text: 'Waspada (>20 hr)', cls: 'text-status-warning' }
                        : { text: 'Aman', cls: 'text-status-safe' };
                    return (
                      <tr key={grp.id} className="hover:bg-light-surface-container-low/60">
                        <td className="py-3 pr-4 font-label text-label-lg text-light-on-surface">
                          {grp.name}
                        </td>
                        <td className="py-3 px-4 tabular-nums">
                          {grp.machinesActive} / {grp.machinesTotal} unit
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums">
                          {formatIndonesianNumber(grp.dailyCapacityPrs)} prs
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums font-semibold">
                          {formatIndonesianNumber(grp.queuePrs)} prs
                        </td>
                        <td className="py-3 px-4 text-right tabular-nums font-semibold">
                          <div>{grp.queueDays} hari kerja</div>
                          {grp.queueDays > 0 && (
                            <div className="text-xs font-normal text-light-on-surface-variant">
                              Est. {estimateClearanceCalendarDate(todayIso, grp.queueDays, holidayIsoSet).finishLabel}
                            </div>
                          )}
                        </td>
                        <td className={`py-3 pl-4 font-label text-label-sm ${statusLabel.cls}`}>
                          {statusLabel.text}
                        </td>
                      </tr>
                    );
                  })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Immediate Attention List */}
      <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md">
        <h2 className="font-headline text-headline-md text-light-on-surface">
          Order Berisiko Tinggi ({overdueOrders.length + nearDeadlineOrders.length} batch prioritas)
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
                <th className="py-2.5 pr-4 font-medium">PO / SO</th>
                <th className="py-2.5 px-4 font-medium">Buyer &amp; Label</th>
                <th className="py-2.5 px-4 font-medium">Grup</th>
                <th className="py-2.5 px-4 text-right font-medium">Qty (prs)</th>
                <th className="py-2.5 px-4 font-medium">Sisa Waktu {priorityBasisLabel}</th>
                <th className="py-2.5 pl-4 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
              {overdueOrders.length + nearDeadlineOrders.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-light-on-surface-variant">
                    {orders.length === 0
                      ? 'Belum ada data PO yang diunggah.'
                      : 'Tidak ada order berisiko tinggi pada grup ini.'}
                  </td>
                </tr>
              ) : (
                [...overdueOrders, ...nearDeadlineOrders].map((ord) => (
                  <tr key={ord.id} className="hover:bg-light-surface-container-low/60">
                    <td className="py-3 pr-4">
                      <div className="font-label text-label-lg text-light-on-surface tabular-nums">{ord.poNumber}</div>
                      <div className="text-light-on-surface-variant tabular-nums">{ord.soNumber}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-light-on-surface">{formatBuyerDisplay(ord)}</div>
                      <div className="text-light-on-surface-variant">{ord.labelType}</div>
                    </td>
                    <td className="py-3 px-4 font-label text-label-sm">{ord.printerGroup}</td>
                    <td className="py-3 px-4 text-right tabular-nums font-semibold">
                      {formatIndonesianNumber(ord.qtyPrs)}
                    </td>
                    <td className="py-3 px-4 tabular-nums">
                      {ord.daysDelta < 0 ? (
                        <span className="font-label text-label-sm text-status-critical">
                          Melewati {Math.abs(ord.daysDelta)} hari kerja
                        </span>
                      ) : (
                        <span className="font-label text-label-sm text-status-warning">
                          {ord.daysDelta} hari kerja tersisa
                        </span>
                      )}
                      <div className="text-xs text-light-on-surface-variant">
                        {ord.priorityDate ?? ord.poddDate}
                      </div>
                    </td>
                    <td className="py-3 pl-4 font-label text-label-sm text-light-on-surface">
                      {ord.status === 'Antre' ? 'Belum Print' : ord.status}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
