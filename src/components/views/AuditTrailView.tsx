import { displayOrderStatus } from '../../utils/displayLabels';
import { useEffect, useState } from 'react';
import { dashboardDatabase } from '../../services/dashboardDatabase';
import { useControlSystem } from '../../context/ControlSystemContext';

type AuditRecord = {
  id: number;
  occurred_at: string;
  actor_email: string | null;
  action: string;
  entity_id: string;
  before_value: Record<string, unknown> | null;
  after_value: Record<string, unknown> | null;
};

const labels: Record<string, string> = {
  stock_requested: 'Restock Request', stock_received: 'Stock Received',
  pic_assigned: 'PIC Assignment', label_pic_assigned: 'Label PIC Assignment',
  additional_print: 'Additional Print', bulk_print: 'Bulk Submit Print', print_progress: 'Print Progress', order_completed: 'Order Completed',
  label_printed: 'Label Printed', cs_escalated: 'Escalate CS', cs_approved: 'CS Approved',
  blocker_reported: 'Laporan kendala', tracking_import_recovered: 'Pemulihan impor Tracking',
  tracking_cs_corrected: 'CS Status Correction', daily_output_recorded: 'Daily Output Entry',
};
const fieldLabels: Record<string, string> = {
  assignedPicId: 'PIC', stockQty: 'Stock', restockRequested: 'Restock Request',
  printedPrs: 'Printed Qty (prs)', csReady: 'Status CS', status: 'Status',
  outputPrs: 'Output', notes: 'Remarks', activeTrackingRows: 'Active Rows',
  labelBreakdown: 'Label Breakdown', daysRemaining: 'Sisa stok (hari)',
};
const formatTime = new Intl.DateTimeFormat('id-ID', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta',
});

function formatValue(value: unknown, field?: string) {
  if (field === 'status' && typeof value === 'string') return displayOrderStatus(value);
  if (value === null || value === undefined) return '—';
  if (typeof value === 'boolean') return value ? 'Ya' : 'Tidak';
  return String(value);
}

export function AuditTrailView() {
  const { databaseRole, revision } = useControlSystem();
  const [items, setItems] = useState<AuditRecord[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const allowed = databaseRole === 'super_user' || databaseRole === 'manager';
  useEffect(() => {
    if (!allowed || !dashboardDatabase) return;
    let live = true;
    void (async () => {
      try {
        const { data, error: failure } = await dashboardDatabase.from('pgd_dashboard_audit')
          .select('id,occurred_at,actor_email,action,entity_id,before_value,after_value')
          .order('id', { ascending: false }).limit(50);
        if (failure) throw failure;
        if (live) setItems(data ?? []);
      } catch (failure) {
        if (live) setError((failure as { message?: string }).message ?? 'Riwayat audit belum dapat dimuat.');
      } finally {
        if (live) setLoading(false);
      }
    })();
    return () => { live = false; };
  }, [allowed, revision]);

  if (!allowed) return null;
  return (
    <div className="flex flex-col gap-4">
      <header><h1 className="font-headline text-headline-lg">Audit Trail</h1>
        <p className="mt-1 text-sm text-light-on-surface-variant">50 tindakan terakhir yang tersimpan di Supabase. Waktu ditampilkan dalam WIB.</p>
      </header>
      {error ? <p role="alert" className="text-status-critical">{error}</p> : loading ? <p>Memuat riwayat…</p> : (
        <div className="overflow-x-auto rounded border border-light-outline-variant bg-light-surface-container-lowest p-4">
          <table className="w-full text-left text-sm">
            <thead><tr>{['Time (WIB)', 'User', 'Action', 'Reference', 'Changes'].map((name) => <th key={name} scope="col" className="p-2">{name}</th>)}</tr></thead>
            <tbody>
              {!items.length && <tr><td colSpan={5} className="p-4">Belum ada tindakan yang tercatat.</td></tr>}
              {items.map((item) => {
                const before = item.before_value ?? {};
                const after = item.after_value ?? {};
                const changed = Object.keys(fieldLabels).filter((name) => JSON.stringify(before[name]) !== JSON.stringify(after[name]));
                const entity = typeof after.poNumber === 'string' ? `PO ${after.poNumber}`
                  : typeof after.filename === 'string' ? after.filename : item.entity_id;
                return (
                  <tr key={item.id} className="border-t border-light-outline-variant align-top">
                    <td className="p-2 whitespace-nowrap">{formatTime.format(new Date(item.occurred_at))}</td>
                    <td className="p-2">{item.actor_email ?? '—'}</td>
                    <td className="p-2">{labels[item.action] ?? item.action}</td>
                    <td className="p-2">{entity}</td>
                    <td className="p-2">
                      {Array.isArray(after) ? `${after.length} baris dikoreksi` : changed.map((name) => (
                        <div key={name}>{fieldLabels[name]}{name !== 'labelBreakdown' && ` · ${formatValue(before[name], name)} → ${formatValue(after[name], name)}`}</div>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
