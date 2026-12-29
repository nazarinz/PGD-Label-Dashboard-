import React, { type ReactNode } from 'react';
import { PriorityBasisToggle } from './components/PriorityBasisToggle';
import { AuditTrailView } from './components/views/AuditTrailView';
import { UserManagementView } from './components/views/UserManagementView';
import { DatabaseAccess } from './components/DatabaseAccess';
import { Sidebar } from './components/Sidebar';
import { EvaluasiPerformaView } from './components/views/EvaluasiPerformaView';
import { ExecutiveDashboardView } from './components/views/ExecutiveDashboardView';
import {
  DataUpdateView,
  OutputHarianView,
  StokMaterialView,
  TrackingSearchView,
} from './components/views/ExecutionViews';
import { ModePicView } from './components/views/ModePicView';
import {
  DeadlineLabelView,
  JadwalTargetView,
  MendesakView,
  PenugasanPicView,
  SpecialLabelView,
} from './components/views/PlannerViews';
import { RadarRisikoView } from './components/views/RadarRisikoView';
import { GoogleSheetsSyncModal } from './components/GoogleSheetsSyncModal';
import { ControlSystemProvider, useControlSystem } from './context/ControlSystemContext';

function AppShell({ accountControls }: { accountControls?: ReactNode }) {
  const { activeSection, toast, dismissToast, usesSupabase, syncStatus } = useControlSystem();

  const renderView = () => {
    switch (activeSection) {
      case 'executive-dashboard':
        return <ExecutiveDashboardView />;
      case 'radar-risiko':
        return <RadarRisikoView />;
      case 'evaluasi-performa':
        return <EvaluasiPerformaView />;
      case 'riwayat-audit':
        return <AuditTrailView />;
      case 'manajemen-pengguna':
        return <UserManagementView />;
      case 'mendesak':
        return <MendesakView />;
      case 'deadline-label':
        return <DeadlineLabelView />;
      case 'jadwal-target':
        return <JadwalTargetView />;
      case 'penugasan-pic':
        return <PenugasanPicView />;
      case 'special-label':
        return <SpecialLabelView />;
      case 'output-harian':
        return <OutputHarianView />;
      case 'stok-material':
        return <StokMaterialView />;
      case 'tracking':
        return <TrackingSearchView />;
      case 'data-update':
        return <DataUpdateView />;
      case 'mode-pic':
        return <ModePicView />;
      default:
        return <ExecutiveDashboardView />;
    }
  };

  return (
    <>
      {activeSection === 'mode-pic' ? (
        <div className="pgd-page">
          {accountControls && <header className="border-b border-light-outline-variant bg-white px-4 py-3">{accountControls}</header>}
          <ModePicView />
        </div>
      ) : (
        <div className="pgd-page min-h-screen flex flex-col bg-light-surface text-light-on-surface lg:flex-row">
          <a href="#pgd-main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:rounded focus:bg-white focus:p-3">Langsung ke konten</a>
          <Sidebar />
          <div className="min-w-0 flex-1">
            <header className="flex min-h-14 flex-wrap items-center justify-between gap-3 border-b border-light-outline-variant bg-white px-4 py-2.5 sm:px-7">
              <PriorityBasisToggle compact label="Acuan tenggat" />
              {usesSupabase && <span className="text-xs text-light-on-surface-variant" role="status">
                {syncStatus === 'realtime' ? 'Realtime aktif' : syncStatus === 'polling' ? 'Sinkronisasi berkala' : syncStatus === 'offline' ? 'Sinkronisasi terputus' : 'Menghubungkan…'}
              </span>}
              {accountControls}
            </header>
            <main id="pgd-main" className="mx-auto flex w-full max-w-[1510px] min-w-0 flex-col gap-section px-4 py-6 sm:px-7 sm:py-8">
              {renderView()}
            </main>
          </div>
        </div>
      )}

      {/* Action Confirmation Toast */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 max-w-sm rounded-md px-4 py-3 border flex items-center justify-between gap-3 ${
            toast.tone === 'success'
              ? 'bg-status-safe-container border-status-safe text-on-status-safe-container'
              : toast.tone === 'warning'
              ? 'bg-status-warning-container border-status-warning text-on-status-warning-container'
              : 'bg-light-surface-container-lowest border-light-outline-variant text-light-on-surface'
          }`}
        >
          <span className="font-body text-body-sm font-semibold">{toast.text}</span>
          <button
            type="button"
            onClick={dismissToast}
            aria-label="Tutup notifikasi"
            className="text-current opacity-75 hover:opacity-100"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              close
            </span>
          </button>
        </div>
      )}
      {/* Google Sheets Confirmation Modal */}
      <GoogleSheetsSyncModal />
    </>
  );
}

export default function App() {
  return (
    <DatabaseAccess>
      {(database, accountControls) => (
        <ControlSystemProvider database={database}>
          <AppShell accountControls={accountControls} />
        </ControlSystemProvider>
      )}
    </DatabaseAccess>
  );
}
