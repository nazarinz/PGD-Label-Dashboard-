import React from 'react';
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

function AppShell() {
  const { activeSection, toast, dismissToast } = useControlSystem();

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
        <ModePicView />
      ) : (
        <div className="min-h-screen flex flex-col lg:flex-row bg-light-surface text-light-on-surface">
          <Sidebar />
          <main className="flex-1 px-gutter-md sm:px-gutter-xl py-gutter-lg max-w-[1440px] mx-auto w-full flex flex-col gap-section">
            {renderView()}
          </main>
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
      {(database) => (
        <ControlSystemProvider database={database}>
          <AppShell />
        </ControlSystemProvider>
      )}
    </DatabaseAccess>
  );
}
