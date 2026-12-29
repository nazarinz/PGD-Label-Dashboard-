import { readDashboardPages } from './dashboardPages';
import { createClient } from '@supabase/supabase-js';
import type { PersistedState } from '../context/ControlSystemContext';
import type { PrinterGroupId, TrackingOrder, UploadHistoryItem } from '../types';

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();

export const dashboardDatabaseConfigured = Boolean(url || key);
export const dashboardDatabase = url && key ? createClient(url, key) : null;

export type DatabaseRole = 'super_user' | 'manager' | 'supervisor' | 'pic' | 'editor' | 'viewer';
export const roleNames: Record<DatabaseRole, string> = {
  super_user: 'Super User', manager: 'Manager', supervisor: 'Supervisor',
  pic: 'PIC', editor: 'Editor', viewer: 'View Only',
};
export const canImportForRole = (role: DatabaseRole) => ['super_user', 'manager', 'editor'].includes(role);

export interface DatabaseDashboard {
  revision: number;
  payload: PersistedState | null;
  role: DatabaseRole;
  printerGroup: PrinterGroupId | null;
  picId: string | null;
}

export async function dashboardRpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  if (!dashboardDatabase) throw new Error('Konfigurasi Supabase belum lengkap.');
  const { data, error } = await dashboardDatabase.rpc(name, args);
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data as T;
}

export async function loadDatabaseDashboard(): Promise<DatabaseDashboard> {
  // Only retry reads. Never combine results from different revisions.
  const read = () => readDashboardPages((p_start,p_revision) =>
    dashboardRpc<DatabaseDashboard>('pgd_dashboard_page', {p_start,p_revision}));
  const data = await read().catch(async (error: unknown) => {
    if (!(error instanceof Error) || !('code' in error) ||
        (error.code !== 'PT409' && error.code !== '57014')) throw error;
    await new Promise(resolve => setTimeout(resolve, 750));
    return read();
  });
  if (typeof data?.revision !== 'number' || !Object.hasOwn(roleNames, data.role)) {
    throw new Error('Akses dashboard tidak dapat diperiksa.');
  }
  return data;
}

export async function saveDatabaseDashboard(revision: number, payload: PersistedState) {
  return dashboardRpc<number>('pgd_save_dashboard', {
    p_expected_revision: revision, p_payload: payload,
  });
}

export interface TrackingUploadAttempt {
  revision: number;
  batchId: string;
  parts: TrackingOrder[][];
  confirmed: number;
  upload: UploadHistoryItem;
}

export function prepareTrackingUpload(
  revision: number, orders: TrackingOrder[], upload: UploadHistoryItem,
): TrackingUploadAttempt {
  const encoder = new TextEncoder();
  const parts: TrackingOrder[][] = [];
  let part: TrackingOrder[] = [];
  let bytes = 2;
  for (const order of orders) {
    const orderBytes = encoder.encode(JSON.stringify(order)).length + 1;
    if (part.length && (part.length === 250 || bytes + orderBytes > 128 * 1024)) {
      parts.push(part);
      part = [];
      bytes = 2;
    }
    part.push(order);
    bytes += orderBytes;
  }
  if (part.length) parts.push(part);
  return { revision, batchId: crypto.randomUUID(), parts, confirmed: 0, upload };
}

const transientCodes = new Set(['57014', '55P03', '502', '503', '504', '520', '']);
async function retryTrackingRequest<T>(request: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await request();
    } catch (error) {
      const code = (error as { code?: string }).code ?? '';
      if (attempt >= 2 || !transientCodes.has(code)) throw error;
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
}

export async function finishTrackingUpload(attempt: TrackingUploadAttempt, next: PersistedState, initialize: boolean) {
  for (; attempt.confirmed < attempt.parts.length; attempt.confirmed++) {
    const partNumber = attempt.confirmed;
    await retryTrackingRequest(async () => {
      const ack = await dashboardRpc<number>('pgd_stage_tracking_part', {
        p_batch_id: attempt.batchId, p_part_no: partNumber, p_orders: attempt.parts[partNumber],
      });
      if (ack !== partNumber) throw new Error('Supabase belum mengonfirmasi bagian laporan.');
    });
  }
  const { orders, uploadHistory, printerGroups, adjustments, ...initial } = next;
  return retryTrackingRequest(() => dashboardRpc<number>('pgd_finish_tracking_import', {
    p_batch_id: attempt.batchId, p_expected_revision: attempt.revision,
    p_part_count: attempt.parts.length, p_order_count: orders.length,
    p_patch: { printerGroups, adjustments }, p_upload: attempt.upload,
    p_initial: initialize ? initial : null,
  }));
}
