import { displayOrderStatus } from '../utils/displayLabels';
import React, { useEffect, useState } from 'react';
import { useControlSystem } from '../context/ControlSystemContext';
import { dashboardRpc } from '../services/dashboardDatabase';
import {
  uploadKind,
  uploadDay,
  wibDate,
  weekStart,
  matKey,
  spareKey,
  type Summary,
  type Spare,
} from '../utils/importPolicy';
import type { MaterialStock } from '../types';

const titles: Record<string, string> = {
  tracking: 'Tracking',
  daily: 'Daily Output',
  weekly: 'Weekly Stock',
  bundle: 'ETL',
  restore: 'Restore',
  baseline: 'Initial Backup',
  before: 'Before Import',
};
const button =
  'border border-light-outline-variant rounded px-3 py-1.5 text-xs font-semibold hover:bg-light-surface-container-low disabled:opacity-50';
type Version = {
  revision: number;
  kind: string;
  recorded_at: string;
  filename: string;
  report_day: string;
  restored_from: number;
  previous_revision: number;
  summary?: Summary;
};
type Stock = { materials: MaterialStock[]; spares: Spare[] };
type Delta = {
  po: string;
  so: string;
  article: string;
  old_status: string;
  new_status: string;
  old_qty: string;
  new_qty: string;
  old_cs: string;
  new_cs: string;
};
const message = (e: unknown) => (e instanceof Error ? e.message : 'Gagal memuat riwayat.');
export function ImportHistory() {
  const { uploadHistory, importBase, revision, restoreVersion, canImport, usesSupabase, databaseRole } =
    useControlSystem();
  const [versions, setVersions] = useState<Version[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [details, setDetails] = useState<{ title: string; headers: string[]; rows: string[][] } | null>(
    null,
  );
  const [filter, setFilter] = useState('');
  const [limit, setLimit] = useState(50);
  const [more, setMore] = useState(false);
  const today = wibDate();
  async function run(action: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
    }
  }
  async function list(before: number | null) {
    const items = await dashboardRpc<Version[]>('pgd_versions_list', { p_before: before });
    setVersions((old) => (before ? [...old, ...items] : items));
    setMore(items.length === 20);
  }
  useEffect(() => {
    setVersions([]);
    setDetails(null);
    setError('');
    setMore(false);
  }, [revision]);
  const stocks = async (v: Version) => {
    const read = (n: number) => dashboardRpc<Stock>('pgd_version_stock', { p_revision: n });
    const [now, old] = await Promise.all([
      read(v.revision),
      v.previous_revision ? read(v.previous_revision) : null,
    ]);
    function lines(s: Stock | null) {
      return new Map([
        ...(s?.materials ?? []).map((m) => ['Material · ' + matKey(m), m] as const),
        ...(s?.spares ?? []).map((m) => ['Spare part · ' + spareKey(m), m] as const),
      ]);
    }
    const left = lines(old),
      right = lines(now);
    return {
      headers: ['Code / Group', 'Name', 'Unit', 'Previous', 'Stock', 'Variance'],
      rows: [...new Set([...right.keys(), ...left.keys()])].map((k) => {
        const a = left.get(k),
          b = right.get(k);
        return [
          k,
          (b ?? a)!.name,
          (b ?? a)!.unit,
          String(a?.stockQty ?? '—'),
          String(b?.stockQty ?? 'Missing'),
          a && b && a.unit === b.unit ? String(b.stockQty - a.stockQty) : '—',
        ];
      }),
    };
  };
  const show = async (v: Version, stock: boolean) => {
    setLimit(50);
    setFilter('');
    const data = stock
      ? await stocks(v)
      : {
          headers: ['PO', 'SO', 'Article', 'Previous Status', 'New Status', 'Printed (prs)', 'CS'],
          rows: (await dashboardRpc<Delta[]>('pgd_order_changes', { p_revision: v.revision })).map((d) => [
            d.po,
            d.so,
            d.article,
            d.old_status ? displayOrderStatus(d.old_status) : 'New',
            d.new_status ? displayOrderStatus(d.new_status) : 'Missing',
            (d.old_qty ?? '—') + ' → ' + (d.new_qty ?? '—'),
            (d.old_cs ?? '—') + ' → ' + (d.new_cs ?? '—'),
          ]),
        };
    setDetails({ title: (stock ? 'Stok' : 'Perubahan order') + ' · R' + v.revision, ...data });
  };
  const filtered =
    details?.rows.filter((row) => !filter || row.join(' ').toLowerCase().includes(filter.toLowerCase())) ??
    [];
  if (!canImport) return null;
  return (
    <section className="bg-light-surface-container-lowest border border-light-outline-variant rounded-md p-gutter-lg flex flex-col gap-3 text-light-on-surface">
      <h2 className="font-headline text-headline-md">Report Status</h2>
      <div className="grid sm:grid-cols-3 gap-3">
        {['tracking', 'daily', 'weekly'].map((k) => {
          const last = uploadHistory.find((u) => uploadKind(u) === k);
          const date = k === 'daily' ? importBase.dailyOutputs.at(-1)?.isoDate : last && uploadDay(last);
          const age = date ? (Date.parse(today) - Date.parse(date)) / 86400000 : Infinity;
          const fresh = age >= 0 && age < (k === 'weekly' ? 7 : 1);
          return (
            <div key={k} className="bg-light-surface rounded p-3 text-xs">
              <div className="flex justify-between gap-2">
                <strong>{titles[k]}</strong>
                <span className={fresh ? 'text-status-safe' : 'text-status-warning'}>
                  {!date ? 'Belum tersedia' : fresh ? 'Up to Date' : 'Update Needed'}
                </span>
              </div>
              <div className="mt-2">
                {date ?? '—'} · {k === 'weekly' ? '7 hari' : 'Harian'}
              </div>
              <div className="text-light-on-surface-variant">
                Unggah terakhir · {last?.uploadedAt ?? '—'}
              </div>
            </div>
          );
        })}
      </div>
      {usesSupabase && (
        <details
          onToggle={(e) => {
            if (e.currentTarget.open && !versions.length) void run(() => list(null));
          }}
        >
          <summary className="cursor-pointer text-sm font-semibold">
            Version History, Stock & Restore · R{revision}
          </summary>
          <p className="text-xs my-2">
            Stok dihitung sejak Senin. Jika ada koreksi dalam minggu yang sama, gunakan versi terakhir.
            Selisih dibandingkan dengan stok sebelum unggah.
          </p>
          {versions.map((v) => (
            <div
              key={v.revision}
              className="flex flex-wrap items-center gap-2 py-2 text-xs border-t border-light-outline-variant"
            >
              <div className="flex-1 min-w-48 break-all">
                <strong>
                  R{v.revision} · {titles[v.kind]} {v.restored_from ? 'dari R' + v.restored_from : ''}
                </strong>{' '}
                · {new Date(v.recorded_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB
                <div>
                  {v.filename}{' '}
                  {v.kind === 'weekly' && v.report_day ? ' · Pekan ' + weekStart(v.report_day) : ''}
                </div>
                {v.summary && (
                  <div>
                    {v.summary.added} baru · {v.summary.changed} diubah · {v.summary.same} tetap ·{' '}
                    {v.summary.missing} tidak tercantum
                  </div>
                )}
              </div>
              {['tracking', 'bundle'].includes(v.kind) && v.previous_revision != null && (
                <button className={button} disabled={busy} onClick={() => run(() => show(v, false))}>
                  Status PO
                </button>
              )}
              {['baseline', 'weekly', 'bundle', 'restore'].includes(v.kind) && (
                <button className={button} disabled={busy} onClick={() => run(() => show(v, true))}>
                  View Stock
                </button>
              )}
              {databaseRole === 'super_user' && v.revision < revision && (
                <button
                  className={button}
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      if (
                        window.prompt(
                          'Pulihkan SELURUH dashboard ke R' +
                            v.revision +
                            '? Data sesudahnya akan keluar dari tampilan aktif dan disimpan sebagai cadangan. Ketik R' +
                            v.revision +
                            ' untuk melanjutkan.',
                        ) ===
                        'R' + v.revision
                      )
                        await restoreVersion(v.revision, revision);
                    })
                  }
                >
                  Pulihkan R{v.revision}
                </button>
              )}
            </div>
          ))}
          {busy && <p role="status">Memproses…</p>}
          {error && (
            <p role="alert">
              {error}{' '}
              <button className={button} onClick={() => run(() => list(null))}>
                Refresh Versions
              </button>
            </p>
          )}
          {more && (
            <button
              className={button}
              disabled={busy}
              onClick={() => run(() => list(versions.at(-1)!.revision))}
            >
              Previous Version
            </button>
          )}
          {details && (
            <div className="mt-3 text-xs">
              <strong>
                {details.title} · {filtered.length} hasil
              </strong>
              <input
                type="search"
                value={filter}
                placeholder="Cari PO, Missing, kode…"
                className="border p-2 m-2 rounded"
                onChange={(e) => {
                  setFilter(e.target.value);
                  setLimit(50);
                }}
              />
              <button className={button} onClick={() => setDetails(null)}>
                Tutup
              </button>
              <div className="overflow-auto max-h-80">
                <table className="w-full text-left">
                  <thead>
                    <tr>
                      {details.headers.map((h) => (
                        <th className="p-2" key={h}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.slice(0, limit).map((row, i) => (
                      <tr key={i} className="border-t border-light-outline-variant">
                        {row.map((v, j) => (
                          <td key={j} className="p-2">
                            {v}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {filtered.length > limit && (
                <button className={button} onClick={() => setLimit(limit + 100)}>
                  Tampilkan lagi
                </button>
              )}
            </div>
          )}
        </details>
      )}
    </section>
  );
}
