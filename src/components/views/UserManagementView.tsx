import { useEffect, useState, type FormEvent } from 'react';
import { useControlSystem } from '../../context/ControlSystemContext';
import { dashboardRpc, roleNames, type DatabaseRole } from '../../services/dashboardDatabase';
import type { PrinterGroupId } from '../../types';

type ManagedRole = 'manager' | 'supervisor' | 'pic';
type Member = {
  email: string;
  role: DatabaseRole;
  printer_group: PrinterGroupId | null;
  pic_id: string | null;
  pic_name: string | null;
  status: 'active' | 'pending' | 'expired' | 'revoked';
};

const groups: PrinterGroupId[] = ['ADTP', 'Snap 700', 'Snap 500', 'RFID'];
const statuses: Record<Member['status'], string> = {
  active: 'Aktif', pending: 'Menunggu masuk', expired: 'Kedaluwarsa', revoked: 'Dinonaktifkan',
};
const formControl = 'rounded border border-light-outline-variant bg-light-surface px-3 py-2';

export function UserManagementView() {
  const { pics, databaseRole } = useControlSystem();
  const [members, setMembers] = useState<Member[]>([]);
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<ManagedRole>('manager');
  const [group, setGroup] = useState<PrinterGroupId>('ADTP');
  const [picId, setPicId] = useState('');
  const [busy, setBusy] = useState(true);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [pendingRevocation, setPendingRevocation] = useState('');

  useEffect(() => {
    if (databaseRole !== 'super_user') return;
    let mounted = true;
    dashboardRpc<Member[]>('pgd_list_dashboard_users')
      .then((result) => { if (mounted) setMembers(result); })
      .catch((err: Error) => { if (mounted) setError(err.message); })
      .finally(() => { if (mounted) setBusy(false); });
    return () => { mounted = false; };
  }, [databaseRole]);

  if (databaseRole !== 'super_user') return null;

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    setStatus('');
    setBusy(true);
    try {
      await dashboardRpc('pgd_manage_invitation', {
        p_email: email, p_role: role, p_printer_group: role === 'supervisor' ? group : null,
        p_pic_id: role === 'pic' ? picId : null,
      });
      setMembers(await dashboardRpc<Member[]>('pgd_list_dashboard_users'));
      setStatus(`Akses untuk ${email} disimpan.`);
      setEmail('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Akses belum tersimpan.');
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (address: string) => {
    setError('');
    setStatus('');
    setBusy(true);
    try {
      await dashboardRpc('pgd_revoke_dashboard_access', { p_email: address });
      setMembers(await dashboardRpc<Member[]>('pgd_list_dashboard_users'));
      setPendingRevocation('');
      setStatus(`Akses untuk ${address} dinonaktifkan.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Penonaktifan akses belum tersimpan.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="font-headline text-headline-lg">Manajemen Pengguna</h1>
        <p className="mt-1 text-sm text-light-on-surface-variant">
          Atur akses Manager, Supervisor, dan PIC. Pengguna baru dapat mengaktifkan akses lewat opsi Masuk lewat email.
        </p>
      </header>
      <form onSubmit={save} className="flex flex-wrap items-end gap-3 rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-4 text-sm">
        <label className="flex min-w-52 flex-1 flex-col gap-1">
          Email pengguna
          <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} required className={formControl} />
        </label>
        <label className="flex flex-col gap-1">
          Peran
          <select value={role} onChange={(event) => setRole(event.target.value as ManagedRole)} className={formControl}>
            <option value="manager">Manager</option>
            <option value="supervisor">Supervisor</option>
            <option value="pic">PIC</option>
          </select>
        </label>
        {role === 'supervisor' && (
          <label className="flex flex-col gap-1">Grup printer
            <select value={group} onChange={(event) => setGroup(event.target.value as PrinterGroupId)} className={formControl}>
              {groups.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
        )}
        {role === 'pic' && (
          <label className="flex flex-col gap-1">Profil PIC
            <select value={picId} onChange={(event) => setPicId(event.target.value)} required className={formControl}>
              <option value="">Pilih PIC</option>
              {pics.map((pic) => <option key={pic.id} value={pic.id}>{pic.name} · {pic.primaryGroup}</option>)}
            </select>
          </label>
        )}
        <button disabled={busy} className="rounded bg-brand-teal px-4 py-2 text-on-brand-teal disabled:opacity-50">Simpan akses</button>
      </form>
      {error && <p role="alert" className="text-status-critical">{error}</p>}
      {status && <p role="status" className="text-status-safe">{status}</p>}
      <section aria-label="Daftar pengguna" className="overflow-x-auto rounded-md border border-light-outline-variant bg-light-surface-container-lowest p-4">
        {busy && !members.length ? <p>Memuat pengguna…</p> : (
          <table className="w-full text-left text-sm">
            <thead><tr>{['Email', 'Peran', 'Grup / profil', 'Status', 'Aksi'].map((label) => <th scope="col" className="p-2" key={label}>{label}</th>)}</tr></thead>
            <tbody>
              {members.map((member) => (
                <tr key={member.email} className="border-t border-light-outline-variant">
                  <td className="p-2">{member.email}</td>
                  <td className="p-2">{roleNames[member.role]}</td>
                  <td className="p-2">{[member.printer_group, member.pic_name].filter(Boolean).join(' · ') || '—'}</td>
                  <td className="p-2">{statuses[member.status]}</td>
                  <td className="p-2">
                    {member.role !== 'super_user' && (
                      <div className="flex flex-wrap gap-3">
                        <button type="button" disabled={busy} className="text-brand-teal" onClick={() => {
                          setEmail(member.email);
                          setRole(member.role === 'pic' || member.role === 'supervisor' ? member.role : 'manager');
                          setGroup(member.printer_group ?? 'ADTP');
                          setPicId(member.pic_id ?? '');
                        }}>Ubah</button>
                        {member.status !== 'revoked' && (pendingRevocation === member.email ? (
                          <>
                            <button type="button" disabled={busy} className="text-status-critical" onClick={() => void revoke(member.email)}>Konfirmasi nonaktifkan</button>
                            <button type="button" onClick={() => setPendingRevocation('')}>Batal</button>
                          </>
                        ) : <button type="button" disabled={busy} onClick={() => setPendingRevocation(member.email)}>Nonaktifkan</button>)}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
