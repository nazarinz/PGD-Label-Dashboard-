import { useState } from 'react';
import { useControlSystem } from '../context/ControlSystemContext';
import type { NavSectionId } from '../types';

import { NavIcon, type NavIconName } from './NavIcon';

type NavItem = { id: NavSectionId; label: string; icon: NavIconName; count?: number };

export function Sidebar() {
  const {
    databaseRole, activeSection, setActiveSection, urgentItemCount, sheetConfig,
    hasUnsyncedSheetChanges, hasSheetsAccessToken, requestSaveToSpreadsheet,
  } = useControlSystem();
  const [open, setOpen] = useState(false);

  const sections: { label: string; items: NavItem[] }[] = [
    { label: 'Overview', items: [
      { id: 'executive-dashboard', label: 'Production Dashboard', icon: 'space_dashboard' },
      { id: 'radar-risiko', label: 'Risk Monitoring', icon: 'radar' },
      { id: 'evaluasi-performa', label: 'Performance Analysis', icon: 'monitoring' },
    ] },
    { label: 'Planning', items: [
      { id: 'mendesak', label: 'Urgent Orders', icon: 'priority_high', count: urgentItemCount },
      { id: 'deadline-label', label: 'Label Deadline', icon: 'event' },
      { id: 'jadwal-target', label: 'Capacity Planning', icon: 'calendar_month' },
      { id: 'penugasan-pic', label: 'PIC Assignment', icon: 'assignment_ind' },
      { id: 'special-label', label: 'Special Label (CS)', icon: 'task_alt' },
    ] },
    { label: 'Production & Data', items: [
      { id: 'output-harian', label: 'Daily Output', icon: 'print' },
      { id: 'stok-material', label: 'Material Stock', icon: 'inventory_2' },
      { id: 'tracking', label: 'Tracking PO / SO', icon: 'search' },
      { id: 'data-update', label: 'Update Data', icon: 'upload_file' },
    ] },
  ];
  if (databaseRole === 'super_user' || databaseRole === 'manager') {
    const administration: NavItem[] = [{ id: 'riwayat-audit', label: 'Audit Trail', icon: 'history' }];
    if (databaseRole === 'super_user') {
      administration.unshift({ id: 'manajemen-pengguna', label: 'User Management', icon: 'group' });
    }
    sections.push({ label: 'Administration', items: administration });
  }

  const select = (section: NavSectionId) => {
    setActiveSection(section);
    setOpen(false);
  };

  return (
    <aside className="pgd-navigation w-full shrink-0 border-b px-4 py-4 lg:sticky lg:top-0 lg:h-dvh lg:w-[236px] lg:overflow-y-auto lg:border-r lg:border-b-0 lg:px-3.5">
      <div className="flex items-center justify-between gap-3 lg:mb-5">
        <button type="button" onClick={() => select('executive-dashboard')} className="flex items-center gap-3 rounded-md px-1 py-1 text-left">
          <span className="grid h-9 w-9 place-items-center rounded-md bg-[#24534f] text-[#a3efda]"><NavIcon name="print" /></span>
          <span><strong className="block font-headline text-base text-white">PGD Label</strong><span className="block text-xs text-[#adbfcc]">Production Management</span></span>
        </button>
        <button type="button" aria-expanded={open} aria-controls="pgd-nav" aria-label={open ? 'Tutup menu' : 'Buka menu'}
          className="grid h-10 w-10 place-items-center rounded-md border border-[#496272] lg:hidden" onClick={() => setOpen(!open)}>
          <NavIcon name={open ? 'close' : 'menu'} />
        </button>
      </div>

      <div id="pgd-nav" className={`${open ? 'block' : 'hidden'} pt-4 lg:block lg:pt-0`}>
        <nav aria-label="Navigasi utama" className="space-y-4">
          {sections.map(({label, items}) => (
            <div key={label}>
              <p className="px-2 pb-1.5 text-[10px] font-bold uppercase tracking-[0.13em] text-[#a3bac9]">{label}</p>
              <ul className="space-y-0.5">
                {items.map(({id, label: itemLabel, icon, count}) => (
                  <li key={id}>
                    <button type="button" aria-current={activeSection === id ? 'page' : undefined}
                      onClick={() => select(id)} className="pgd-nav-link flex min-h-9 w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-[13px]">
                      <NavIcon name={icon} /><span className="min-w-0 flex-1">{itemLabel}</span>
                      {!!count && <span className="pgd-nav-count rounded px-1.5 py-0.5 text-xs tabular-nums">{count.toLocaleString('id-ID')}</span>}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className="mt-4 flex flex-col gap-2 border-t border-[#365365] pt-3">
          <button type="button" onClick={() => select('mode-pic')} className="pgd-nav-link flex items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-[13px] font-semibold">
            <NavIcon name="badge" />PIC Mode
          </button>
          {sheetConfig && (
            <div className="flex min-w-0 items-center gap-2 px-2.5 text-xs text-[#bdd0dc]">
              <button type="button" onClick={() => select('data-update')} className="min-w-0 flex-1 truncate text-left" title={sheetConfig.spreadsheetTitle}>
                {hasUnsyncedSheetChanges ? 'Google Sheets · perlu disimpan' : sheetConfig.spreadsheetTitle}
              </button>
              {hasSheetsAccessToken && <button type="button" className="text-[#a3efda] hover:underline"
                onClick={() => requestSaveToSpreadsheet('Simpan data dashboard saat ini ke Google Sheets?')}>Simpan</button>}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
}
