import { createClient } from '@supabase/supabase-js';
import type { PersistedState } from '../context/ControlSystemContext';

const url = import.meta.env.VITE_SUPABASE_URL?.trim();
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY?.trim();

export const dashboardDatabaseConfigured = Boolean(url || key);
export const dashboardDatabase = url && key ? createClient(url, key) : null;

export interface DatabaseDashboard {
  revision: number;
  payload: PersistedState | null;
  role: 'editor' | 'viewer';
}

export async function loadDatabaseDashboard(userId: string): Promise<DatabaseDashboard> {
  if (!dashboardDatabase) throw new Error('Konfigurasi Supabase belum lengkap.');
  const { data: member, error: memberError } = await dashboardDatabase
    .from('pgd_dashboard_members').select('role').eq('user_id', userId).maybeSingle();
  if (memberError) throw new Error(`Gagal memeriksa akses Supabase. ${memberError.message}`);
  if (!member) throw new Error('Akun ini belum diberi akses ke dashboard.');

  const { data, error } = await dashboardDatabase
    .from('pgd_dashboard_snapshot').select('revision,payload').eq('id', true).single();
  if (error) throw new Error(`Gagal memuat data Supabase. ${error.message}`);
  return { revision: data.revision, payload: data.payload, role: member.role };
}

export async function saveDatabaseDashboard(revision: number, payload: PersistedState): Promise<number> {
  if (!dashboardDatabase) throw new Error('Konfigurasi Supabase belum lengkap.');
  const { data, error } = await dashboardDatabase.rpc('pgd_save_dashboard', {
    p_expected_revision: revision,
    p_payload: payload,
  });
  if (error) throw new Error(`Gagal menyimpan ke Supabase. ${error.message}`);
  if (typeof data !== 'number') throw new Error('Supabase tidak mengembalikan versi data.');
  return data;
}
