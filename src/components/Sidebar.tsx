import React, { useState } from 'react';
import { useControlSystem } from '../context/ControlSystemContext';
import { NavSectionId } from '../types';
import { PriorityBasisToggle } from './PriorityBasisToggle';

interface NavItem {
  id: NavSectionId;
  label: string;
  badgeCount?: number;
}

export function Sidebar() {
  const {
    databaseRole,
    activeSection,
    setActiveSection,
    urgentItemCount,
    sheetConfig,
    hasUnsyncedSheetChanges,
    hasSheetsAccessToken,
    requestSaveToSpreadsheet,
  } = useControlSystem();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const manajemenItems: NavItem[] = [
    { id: 'executive-dashboard', label: 'Executive Dashboard' },
    { id: 'radar-risiko', label: 'Risk Monitoring' },
    { id: 'evaluasi-performa', label: 'Evaluasi Performa' },
  ];

  if (databaseRole === 'super_user') {
    manajemenItems.push({ id: 'manajemen-pengguna', label: 'Manajemen Pengguna' });
  }

  if (databaseRole === 'super_user' || databaseRole === 'manager') {
    manajemenItems.push({ id: 'riwayat-audit', label: 'Riwayat Audit' });
  }

  const plannerItems: NavItem[] = [
    { id: 'mendesak', label: 'Mendesak', badgeCount: urgentItemCount },
    { id: 'deadline-label', label: 'Deadline Label' },
    { id: 'jadwal-target', label: 'Jadwal & Target' },
    { id: 'penugasan-pic', label: 'Penugasan PIC' },
    { id: 'special-label', label: 'Special Label (CS)' },
  ];

  const eksekusiItems: NavItem[] = [
    { id: 'output-harian', label: 'Output Harian' },
    { id: 'stok-material', label: 'Stok Material' },
    { id: 'tracking', label: 'Tracking PO / SO' },
    { id: 'data-update', label: 'Update Data' },
  ];

  const handleSelect = (id: NavSectionId) => {
    setActiveSection(id);
    setMobileMenuOpen(false);
  };

  const renderNavList = (items: NavItem[]) => (
    <ul className="flex flex-col gap-0.5">
      {items.map((item) => {
        const isActive = activeSection === item.id;
        return (
          <li key={item.id}>
            <button
              type="button"
              onClick={() => handleSelect(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-md text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-teal ${
                isActive
                  ? 'bg-light-surface-container-low text-brand-teal font-semibold'
                  : 'text-light-on-surface-variant hover:text-light-on-surface hover:bg-light-surface-container-low/40'
              }`}
            >
              <span className="font-body text-[13px] truncate whitespace-nowrap">
                {item.label}
              </span>
              {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                <span className="font-mono-num text-[11px] font-semibold text-status-critical tabular-nums shrink-0">
                  {item.badgeCount}
                </span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );

  return (
    <aside className="w-full lg:w-[244px] shrink-0 bg-light-surface-container-lowest border-b lg:border-b-0 lg:border-r border-light-outline-variant flex flex-col justify-between px-4 py-5 min-h-0 lg:min-h-screen">
      <div className="flex flex-col gap-5">
        {/* Brand Header */}
        <div className="flex items-center justify-between gap-2 pb-4 border-b border-light-outline-variant">
          <button
            type="button"
            onClick={() => handleSelect('executive-dashboard')}
            className="text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-teal rounded"
          >
            <span className="font-title font-extrabold text-[17px] tracking-tight text-light-on-surface leading-tight whitespace-nowrap block">
              Label Print Control
            </span>
          </button>

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-expanded={mobileMenuOpen}
            aria-label="Buka atau tutup menu"
            className="lg:hidden inline-flex items-center justify-center w-10 h-10 rounded-md border border-light-outline-variant text-light-on-surface hover:border-brand-teal/60"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              {mobileMenuOpen ? 'close' : 'menu'}
            </span>
          </button>
        </div>

        {/* Acuan Tanggal Prioritas Switcher (PODD / LPD) */}
        <div className={`${mobileMenuOpen ? 'block' : 'hidden'} lg:block pb-3 border-b border-light-outline-variant`}>
          <PriorityBasisToggle fullWidth compact label="Acuan" />
        </div>

        {/* Navigation Groups */}
        <nav
          aria-label="Navigasi utama"
          className={`${mobileMenuOpen ? 'flex' : 'hidden'} lg:flex flex-col gap-5`}
        >
          <div>
            <p className="font-label text-[11px] font-semibold text-light-on-surface-variant/70 px-2.5 mb-1.5">
              Manajemen
            </p>
            {renderNavList(manajemenItems)}
          </div>

          <div>
            <p className="font-label text-[11px] font-semibold text-light-on-surface-variant/70 px-2.5 mb-1.5">
              Planner
            </p>
            {renderNavList(plannerItems)}
          </div>

          <div>
            <p className="font-label text-[11px] font-semibold text-light-on-surface-variant/70 px-2.5 mb-1.5">
              Eksekusi &amp; Data
            </p>
            {renderNavList(eksekusiItems)}
          </div>
        </nav>
      </div>

      {/* Google Sheets Quick Status + Mode Switcher to PIC */}
      <div className={`${mobileMenuOpen ? 'flex' : 'hidden'} lg:flex flex-col gap-2.5 pt-4 border-t border-light-outline-variant mt-4 lg:mt-0`}>
        <div className="rounded-md border border-light-outline-variant bg-light-surface px-2.5 py-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => handleSelect('data-update')}
            className="min-w-0 flex-1 text-left"
          >
            <span className="font-label text-[10px] uppercase tracking-wide text-light-on-surface-variant block">
              Google Sheets
            </span>
            <span
              className={`font-body text-[12px] font-semibold truncate block ${
                sheetConfig
                  ? hasUnsyncedSheetChanges
                    ? 'text-status-warning'
                    : 'text-status-safe'
                  : 'text-light-on-surface-variant'
              }`}
            >
              {sheetConfig
                ? hasUnsyncedSheetChanges
                  ? 'Perlu disimpan ke Sheets'
                  : sheetConfig.spreadsheetTitle
                : 'Belum terhubung'}
            </span>
          </button>
          {sheetConfig && hasSheetsAccessToken ? (
            <button
              type="button"
              onClick={() => requestSaveToSpreadsheet('Apakah Anda ingin menyimpan data dashboard saat ini ke Google Sheets?')}
              className="px-2 py-1 rounded bg-light-surface-container-low hover:bg-light-surface-container text-brand-teal font-label text-[11px] font-semibold shrink-0"
            >
              Simpan
            </button>
          ) : (
            <button
              type="button"
              onClick={() => handleSelect('data-update')}
              className="px-2 py-1 rounded bg-light-surface-container-low hover:bg-light-surface-container text-light-on-surface font-label text-[11px] font-semibold shrink-0"
            >
              Kelola
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => handleSelect('mode-pic')}
          className="w-full flex items-center justify-between px-3 py-2.5 rounded-md bg-brand-teal text-on-brand-teal hover:opacity-90 transition-opacity focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-teal"
        >
          <span className="font-label text-[12.5px] font-semibold whitespace-nowrap">Mode PIC</span>
          <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
            open_in_new
          </span>
        </button>
      </div>
    </aside>
  );
}
