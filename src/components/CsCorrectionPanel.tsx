import { useState } from 'react';
import { useControlSystem } from '../context/ControlSystemContext';
import type { TrackingOrder } from '../types';
import { parseTrackingFile } from '../utils/trackingParser';

const keyFor = (order: TrackingOrder) => JSON.stringify([order.poNumber, order.soNumber, order.line ?? '']);

function indexOrders(orders: TrackingOrder[]) {
  const index = new Map<string, TrackingOrder | null>();
  for (const order of orders) {
    const key = keyFor(order);
    index.set(key, index.has(key) ? null : order);
  }
  return index;
}

export function CsCorrectionPanel() {
  const { orders, databaseRole, saveCsCorrections } = useControlSystem();
  const [corrections, setCorrections] = useState<Record<string, 'N' | 'Y'>>({});
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  if (databaseRole !== 'super_user' && databaseRole !== 'manager') return null;
  const changeCount = Object.keys(corrections).length;

  const read = async (file: File) => {
    setBusy(true);
    setCorrections({});
    setStatus('');
    try {
      const parsed = await parseTrackingFile(file);
      const active = indexOrders(orders);
      const incoming = indexOrders(parsed.orders);
      const changes: Record<string, 'N' | 'Y'> = {};
      let matched = 0;
      for (const [key, row] of incoming) {
        const order = active.get(key);
        if (!row?.sourceCsApproval || !order) continue;
        matched++;
        if (order.csReady !== row.sourceCsApproval) changes[order.id] = row.sourceCsApproval;
      }
      const count = Object.keys(changes).length;
      setCorrections(changes);
      setStatus(matched ? `${matched.toLocaleString('id-ID')} baris cocok · ${count.toLocaleString('id-ID')} perlu dikoreksi.` : 'Tidak ada baris dengan nilai CS eksplisit yang cocok.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Laporan belum dapat dibaca.');
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      await saveCsCorrections(corrections);
      setCorrections({});
      setStatus(`${changeCount.toLocaleString('id-ID')} koreksi CS tersimpan.`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Koreksi belum tersimpan.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="rounded border border-light-outline-variant bg-light-surface-container-lowest p-4">
      <summary className="cursor-pointer font-semibold">Koreksi CS dari laporan sumber</summary>
      <div className="mt-3 flex flex-col items-start gap-3 text-sm">
        <p>Cocokkan laporan berdasarkan PO, SO, dan Line. File dibaca di browser. Hanya perubahan status CS yang disimpan.</p>
        <label className="flex flex-col gap-1">Laporan sumber
          <input type="file" accept=".xlsx,.xls,.csv,.tsv" disabled={busy}
            onChange={(event) => { const file = event.target.files?.[0]; if (file) void read(file); }} />
        </label>
        {status && <p role="status">{status}</p>}
        <button type="button" disabled={!changeCount || busy} onClick={() => void save()}
          className="rounded bg-brand-teal px-4 py-2 text-on-brand-teal disabled:opacity-50">
          Simpan koreksi CS
        </button>
      </div>
    </details>
  );
}
