import React, { useMemo, useState } from 'react';
import { useControlSystem } from '../context/ControlSystemContext';
import {
  formatIndonesianDateShort,
  getIndonesianDayShortName,
} from '../utils/workCalendar';

interface WorkCalendarPanelProps {
  compact?: boolean;
}

export function WorkCalendarPanel({ compact = false }: WorkCalendarPanelProps) {
  const {
    holidays,
    workingDaysPerWeek,
    todayIso,
    todayCalendarStatus,
    addHoliday,
    removeHoliday,
    resetHolidaysToNational,
  } = useControlSystem();

  const [newDate, setNewDate] = useState<string>('');
  const [newLabel, setNewLabel] = useState<string>('');
  const [yearFilter, setYearFilter] = useState<'mendatang' | '2025' | '2026' | '2027' | 'semua'>('mendatang');

  const handleAddHoliday = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDate) return;
    addHoliday(newDate, newLabel);
    setNewDate('');
    setNewLabel('');
  };

  const visibleHolidays = useMemo(() => {
    const sorted = [...holidays].sort((a, b) => a.isoDate.localeCompare(b.isoDate));
    if (yearFilter === 'mendatang') {
      const monthPrefix = todayIso.slice(0, 7);
      return sorted.filter((h) => h.isoDate >= `${monthPrefix}-01`);
    }
    if (yearFilter === 'semua') return sorted;
    return sorted.filter((h) => h.isoDate.startsWith(yearFilter));
  }, [holidays, yearFilter, todayIso]);

  return (
    <section
      aria-label="Pengaturan Hari Kerja dan Tanggal Merah"
      className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-gutter-md"
    >
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-gutter-sm border-b border-light-outline-variant pb-3">
        <div>
          <h2 className="font-headline text-headline-md text-light-on-surface">
            Kalender Hari Kerja ({workingDaysPerWeek} Hari/Minggu) &amp; Tanggal Merah
          </h2>
          <p className="font-body text-body-sm text-light-on-surface-variant mt-0.5">
            Jadwal kerja standar berlaku <strong>Senin – Jumat</strong>. Hari Sabtu, Minggu, dan tanggal merah pada daftar di bawah ini otomatis dikecualikan dari perhitungan sisa hari kerja, antrean cetak, serta evaluasi mingguan.
          </p>
        </div>
        <div className="flex flex-col sm:items-end gap-1 shrink-0">
          <span
            className={`font-label text-label-sm ${
              todayCalendarStatus.isWorkday ? 'text-status-safe' : 'text-status-warning'
            }`}
          >
            Status Hari Ini: {todayCalendarStatus.reason}
          </span>
          <button
            type="button"
            onClick={resetHolidaysToNational}
            className="font-label text-label-sm text-brand-teal hover:underline whitespace-nowrap"
          >
            Pulihkan Kalender Nasional RI
          </button>
        </div>
      </div>

      {/* Form Tambah Tanggal Merah / Cuti Bersama */}
      <form
        onSubmit={handleAddHoliday}
        className="grid grid-cols-1 sm:grid-cols-12 gap-gutter-sm items-end"
      >
        <label className="sm:col-span-3 flex flex-col gap-1">
          <span className="font-label text-label-sm text-light-on-surface-variant">
            Tanggal Libur
          </span>
          <input
            type="date"
            required
            value={newDate}
            onChange={(e) => setNewDate(e.target.value)}
            className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 text-body-sm text-light-on-surface focus:outline-none focus:border-brand-teal"
          />
        </label>

        <label className="sm:col-span-6 flex flex-col gap-1">
          <span className="font-label text-label-sm text-light-on-surface-variant">
            Keterangan Tanggal Merah / Cuti Bersama
          </span>
          <input
            type="text"
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="Contoh: Cuti Bersama Lebaran / Libur Pabrik"
            className="rounded border border-light-outline-variant bg-light-surface px-3 py-2 text-body-sm text-light-on-surface focus:outline-none focus:border-brand-teal"
          />
        </label>

        <div className="sm:col-span-3">
          <button
            type="submit"
            disabled={!newDate}
            className="w-full px-4 py-2 rounded bg-brand-teal text-on-brand-teal font-label text-label-lg hover:opacity-90 disabled:opacity-40 transition-opacity whitespace-nowrap"
          >
            Tambah Tanggal Merah
          </button>
        </div>
      </form>

      {/* Filter Periode */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Filter tahun tanggal merah"
          className="inline-flex flex-wrap rounded border border-light-outline-variant p-0.5 bg-light-surface"
        >
          {(
            [
              { id: 'mendatang', label: 'Bulan Ini & Mendatang' },
              { id: '2026', label: '2026' },
              { id: '2027', label: '2027' },
              { id: '2025', label: '2025' },
              { id: 'semua', label: `Semua (${holidays.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setYearFilter(tab.id)}
              className={`px-2.5 py-1 rounded-sm font-label text-label-sm whitespace-nowrap transition-colors ${
                yearFilter === tab.id
                  ? 'bg-light-surface-container-low text-light-on-surface font-semibold'
                  : 'text-light-on-surface-variant hover:text-light-on-surface'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <span className="font-mono-num text-[11px] text-light-on-surface-variant tabular-nums">
          {visibleHolidays.length} hari libur ditampilkan
        </span>
      </div>

      {/* Tabel Daftar Tanggal Merah */}
      <div className={`overflow-x-auto ${compact ? 'max-h-64 overflow-y-auto' : 'max-h-80 overflow-y-auto'} border-t border-light-outline-variant`}>
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-light-outline-variant text-light-on-surface-variant font-label text-label-sm">
              <th className="py-2 pr-3 font-medium">Tanggal</th>
              <th className="py-2 px-3 font-medium">Hari</th>
              <th className="py-2 px-3 font-medium">Keterangan</th>
              <th className="py-2 pl-3 text-right font-medium">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-light-outline-variant font-body text-body-sm">
            {visibleHolidays.length === 0 ? (
              <tr>
                <td colSpan={4} className="py-6 text-center text-light-on-surface-variant">
                  Tidak ada tanggal merah pada rentang filter ini.
                </td>
              </tr>
            ) : (
              visibleHolidays.map((h) => {
                const dayName = getIndonesianDayShortName(h.isoDate);
                const isWeekend = dayName === 'Sab' || dayName === 'Min';
                return (
                  <tr key={h.isoDate} className="hover:bg-light-surface-container-low/50">
                    <td className="py-2 pr-3 font-mono-num tabular-nums font-medium text-light-on-surface whitespace-nowrap">
                      {formatIndonesianDateShort(h.isoDate, true)}
                      <span className="ml-2 text-[11px] text-light-on-surface-variant">
                        ({h.isoDate})
                      </span>
                    </td>
                    <td className="py-2 px-3 whitespace-nowrap">
                      <span className={isWeekend ? 'text-light-on-surface-variant' : 'text-status-warning font-medium'}>
                        {dayName}
                      </span>
                    </td>
                    <td className="py-2 px-3 text-light-on-surface">
                      {h.label}
                      {h.isCustom && (
                        <span className="ml-2 font-mono-num text-[10.5px] text-brand-teal">
                          (Tambahan Manual)
                        </span>
                      )}
                    </td>
                    <td className="py-2 pl-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => removeHoliday(h.isoDate)}
                        className="font-label text-label-sm text-status-critical hover:underline"
                      >
                        Hapus
                      </button>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
