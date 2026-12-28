import { NavIcon } from './NavIcon';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  dashboardDatabase,
  dashboardDatabaseConfigured,
  loadDatabaseDashboard,
  roleNames,
  type DatabaseDashboard,
} from '../services/dashboardDatabase';

type AccessState =
  | { status: 'loading' }
  | { status: 'ready'; database: DatabaseDashboard; userId: string }
  | { status: 'error'; message: string };

export function DatabaseAccess({ children }: {
  children: (database?: DatabaseDashboard, accountControls?: ReactNode) => ReactNode;
}) {
  const [userId, setUserId] = useState<string | null | undefined>(undefined);
  const [access, setAccess] = useState<AccessState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [emailLinkSent, setEmailLinkSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [email, setEmail] = useState('');
  const [isRequestingReset, setIsRequestingReset] = useState(false);
  const [resetRequested, setResetRequested] = useState(false);
  const [isRecoverySession, setIsRecoverySession] = useState(false);
  const [passwordStatus, setPasswordStatus] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  useEffect(() => {
    if (!dashboardDatabase) return;
    const { data: { subscription } } = dashboardDatabase.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') setIsRecoverySession(true);
      setUserId(session?.user.id ?? null);
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    setAccess({ status: 'loading' });
    loadDatabaseDashboard().then(
      (database) => { if (active) setAccess({ status: 'ready', database, userId }); },
      (error: Error) => { if (active) setAccess({ status: 'error', message: error.message }); },
    );
    return () => { active = false; };
  }, [userId, attempt]);

  if (!dashboardDatabaseConfigured) return children();

  const signIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!dashboardDatabase || busy) return;
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setAuthError('');
    try {
      const { error } = await dashboardDatabase.auth.signInWithPassword({
        email: email.trim(),
        password: String(form.get('password')),
      });
      if (error) throw error;
    } catch {
      setAuthError('Gagal masuk. Jika kata sandi dashboard belum pernah dibuat, pilih Atur ulang kata sandi.');
    } finally {
      setBusy(false);
    }
  };

  const requestPasswordReset = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!dashboardDatabase || busy) return;
    setBusy(true);
    setAuthError('');
    setResetRequested(false);
    try {
      const { error } = await dashboardDatabase.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: window.location.origin + '/',
      });
      if (error) throw error;
      setResetRequested(true);
    } catch {
      setAuthError('Permintaan belum berhasil. Tunggu sebentar, lalu coba lagi.');
    } finally {
      setBusy(false);
    }
  };

  const sendEmailLink = async () => {
    if (!dashboardDatabase || busy) return;
    setAuthError('');
    setEmailLinkSent(false);
    setBusy(true);
    try {
      const { error } = await dashboardDatabase.auth.signInWithOtp({
        email: email.trim(),
        options: { emailRedirectTo: window.location.origin + '/' },
      });
      if (error) throw error;
      setEmailLinkSent(true);
    } catch {
      setAuthError('Tautan masuk belum berhasil dikirim. Periksa alamat email dan coba lagi.');
    } finally {
      setBusy(false);
    }
  };

  const showResetForm = (show: boolean) => {
    setAuthError('');
    setIsRequestingReset(show);
    setResetRequested(false);
  };

  const signOut = async () => {
    setAuthError('');
    const { error } = await dashboardDatabase!.auth.signOut({ scope: 'local' });
    if (error) setAuthError('Gagal keluar. Coba lagi.');
    else {
      setPasswordStatus('');
      setIsRecoverySession(false);
      setAccess({ status: 'loading' });
    }
  };

  const updatePassword = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!dashboardDatabase || savingPassword) return;
    const form = event.currentTarget;
    const password = String(new FormData(form).get('newPassword'));
    setSavingPassword(true);
    setPasswordStatus('');
    try {
      const { error } = await dashboardDatabase.auth.updateUser({ password });
      if (error) throw error;
      form.reset();
      setPasswordStatus('Kata sandi disimpan.');
    } catch {
      setPasswordStatus('Gagal menyimpan kata sandi. Coba kata sandi yang lebih kuat.');
    } finally {
      setSavingPassword(false);
    }
  };

  if (userId && access.status === 'ready' && access.userId === userId) {
    const accountControls = (
        <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2 text-xs sm:text-sm">
          {authError && <span role="alert">{authError}</span>}
          <span className="inline-flex items-center gap-1.5 font-semibold"><NavIcon name="account_circle" />{roleNames[access.database.role]}</span>
          <details className="relative" key={String(isRecoverySession)} open={isRecoverySession || undefined}>
            <summary className="cursor-pointer font-semibold text-brand-teal">Atur kata sandi</summary>
            <form onSubmit={updatePassword} className="fixed inset-x-4 top-28 z-30 mt-3 grid sm:absolute sm:inset-x-auto sm:right-0 sm:top-full sm:w-72 gap-2 rounded-lg border border-light-outline-variant bg-white p-4 shadow-lg">
              <label className="flex flex-col gap-1">
                Kata sandi baru
                <input name="newPassword" type="password" autoComplete="new-password" minLength={8} required className="rounded border border-light-outline-variant p-2" />
              </label>
              <button type="submit" disabled={savingPassword} className="rounded bg-brand-teal p-2 text-on-brand-teal">Simpan</button>
              {passwordStatus && <span role="status">{passwordStatus}</span>}
            </form>
          </details>
          <button type="button" className="font-semibold text-brand-teal" onClick={signOut}>Keluar</button>
        </div>
    );
    return children(access.database, accountControls);
  }

  return (
    <main className="pgd-page grid min-h-dvh place-items-center bg-light-surface px-4 py-12 text-light-on-surface">
      <section className="pgd-summary-card flex w-full max-w-sm flex-col gap-5 p-7 shadow-sm sm:p-8">
        <header className="space-y-3">
          <span className="inline-grid h-10 w-10 place-items-center rounded-lg bg-light-primary-container text-brand-teal"><NavIcon name="print" /></span>
          <h1 className="font-headline text-2xl font-extrabold">PGD Label Dashboard</h1>
        </header>
        {!dashboardDatabase ? (
          <p role="alert">Konfigurasi Supabase belum lengkap.</p>
        ) : userId === undefined ? (
          <p role="status">Memeriksa sesi…</p>
        ) : userId ? (
          <>
            {access.status === 'error' ? (
              <>
                <p role="alert">{access.message}</p>
                <button type="button" className="text-brand-teal" onClick={() => setAttempt(attempt + 1)}>Coba lagi</button>
              </>
            ) : <p role="status">Memuat data dashboard…</p>}
            <button type="button" className="text-brand-teal" onClick={signOut}>Keluar</button>
          </>
        ) : (
          <form onSubmit={isRequestingReset ? requestPasswordReset : signIn} className="flex flex-col gap-3">
            <label className="flex flex-col gap-1">
              Email
              <input name="email" type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} className="rounded border border-light-outline-variant p-2" />
            </label>
            {!isRequestingReset && (
              <label className="flex flex-col gap-1">
                Kata sandi
                <input name="password" type="password" autoComplete="current-password" required className="rounded border border-light-outline-variant p-2" />
              </label>
            )}
            <button type="submit" disabled={busy} className="rounded bg-brand-teal p-2 font-semibold text-on-brand-teal">
              {isRequestingReset
                ? busy ? 'Sedang mengirim…' : 'Kirim tautan pemulihan'
                : busy ? 'Sedang masuk…' : 'Masuk'}
            </button>
            {!isRequestingReset && (
              <button type="button" onClick={sendEmailLink} disabled={busy || !email.trim()}
                className="rounded border border-light-outline-variant px-3 py-2 text-brand-teal disabled:opacity-50">
                Masuk lewat email
              </button>
            )}
            {emailLinkSent && <p role="status">Cek email untuk membuka tautan masuk.</p>}

            <button type="button" disabled={busy} onClick={() => showResetForm(!isRequestingReset)} className="self-start text-brand-teal">
              {isRequestingReset ? 'Kembali ke login' : 'Atur ulang kata sandi'}
            </button>
            {resetRequested && (
              <p role="status">Jika email terdaftar, tautan pemulihan akan dikirim. Periksa juga folder Spam.</p>
            )}
          </form>
        )}
        {authError && <p role="alert">{authError}</p>}
      </section>
    </main>
  );
}
