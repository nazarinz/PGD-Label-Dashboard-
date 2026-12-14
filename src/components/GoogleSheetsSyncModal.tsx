import React from 'react';
import { useControlSystem } from '../context/ControlSystemContext';
import { REQUIRED_SHEET_TABS } from '../services/sheetsSync';

function formatNumber(n: number): string {
  return n.toLocaleString('id-ID');
}

export function GoogleSheetsSyncModal() {
  const {
    pendingSheetConfirmation,
    confirmPendingSheetAction,
    cancelPendingSheetAction,
    isSheetsBusy,
    sheetConfig,
    orders,
    dailyOutputs,
    materials,
    pics,
    uploadHistory,
  } = useControlSystem();

  if (!pendingSheetConfirmation) return null;

  const isCreate = pendingSheetConfirmation.kind === 'create-sheet';
  const isSave = pendingSheetConfirmation.kind === 'save-sheet';
  const isLoad = pendingSheetConfirmation.kind === 'load-sheet';

  const title = isCreate
    ? 'Buat Spreadsheet Baru di Google Sheets?'
    : isSave
    ? 'Simpan Data ke Google Sheets?'
    : 'Muat Data dari Google Sheets?';

  const confirmLabel = isBusyLabel(isSheetsBusy, isCreate, isSave);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="sheets-confirm-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 px-4"
    >
      <div className="w-full max-w-lg rounded-lg border border-light-outline-variant bg-light-surface-container-lowest p-gutter-lg flex flex-col gap-gutter-md shadow-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="material-symbols-outlined text-[22px] text-brand-teal" aria-hidden="true">
              table_view
            </span>
            <h2 id="sheets-confirm-title" className="font-headline text-headline-md text-light-on-surface">
              {title}
            </h2>
          </div>
          <button
            type="button"
            disabled={isSheetsBusy}
            onClick={cancelPendingSheetAction}
            aria-label="Tutup dialog"
            className="text-light-on-surface-variant hover:text-light-on-surface disabled:opacity-40"
          >
            <span className="material-symbols-outlined text-[20px]" aria-hidden="true">
              close
            </span>
          </button>
        </div>

        {isCreate && (
          <div className="flex flex-col gap-2 font-body text-body-sm text-light-on-surface-variant">
            <p>
              Aplikasi akan membuat file Google Sheets baru di akun Google Anda dengan judul{' '}
              <strong className="text-light-on-surface">{pendingSheetConfirmation.title}</strong> dan menyiapkan{' '}
              {REQUIRED_SHEET_TABS.length} tab data ({REQUIRED_SHEET_TABS.join(', ')}).
            </p>
            {orders.length > 0 && (
              <p className="text-light-on-surface">
                Data saat ini ({formatNumber(orders.length)} order, {dailyOutputs.length} hari output,{' '}
                {materials.length} material, {pics.length} PIC) juga akan langsung disimpan ke spreadsheet baru tersebut.
              </p>
            )}
          </div>
        )}

        {isSave && (
          <div className="flex flex-col gap-2.5 font-body text-body-sm text-light-on-surface-variant">
            {pendingSheetConfirmation.reason && (
              <p className="text-light-on-surface font-semibold">{pendingSheetConfirmation.reason}</p>
            )}
            <p>
              Seluruh tab data pada spreadsheet{' '}
              <strong className="text-light-on-surface">
                {sheetConfig?.spreadsheetTitle ?? sheetConfig?.spreadsheetId}
              </strong>{' '}
              akan diperbarui dan menggantikan isi sebelumnya pada 7 tab berikut:
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded border border-light-outline-variant bg-light-surface p-3 text-xs">
              <div>
                <span className="block text-light-on-surface-variant">Orders</span>
                <strong className="font-mono-num text-light-on-surface">{formatNumber(orders.length)} baris</strong>
              </div>
              <div>
                <span className="block text-light-on-surface-variant">Daily Output</span>
                <strong className="font-mono-num text-light-on-surface">{dailyOutputs.length} hari</strong>
              </div>
              <div>
                <span className="block text-light-on-surface-variant">Material</span>
                <strong className="font-mono-num text-light-on-surface">{materials.length} item</strong>
              </div>
              <div>
                <span className="block text-light-on-surface-variant">Riwayat</span>
                <strong className="font-mono-num text-light-on-surface">{uploadHistory.length} log</strong>
              </div>
            </div>
          </div>
        )}

        {isLoad && (
          <div className="flex flex-col gap-2 font-body text-body-sm text-light-on-surface-variant">
            <p>
              Data dashboard lokal saat ini ({formatNumber(orders.length)} order, {uploadHistory.length} riwayat upload)
              akan diganti dengan data yang tersimpan di spreadsheet{' '}
              <strong className="text-light-on-surface">{pendingSheetConfirmation.spreadsheetTitle}</strong>.
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-light-outline-variant">
          <button
            type="button"
            disabled={isSheetsBusy}
            onClick={cancelPendingSheetAction}
            className="px-4 py-2 rounded border border-light-outline-variant bg-light-surface hover:bg-light-surface-container-low font-label text-label-sm text-light-on-surface disabled:opacity-40"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={isSheetsBusy}
            onClick={() => void confirmPendingSheetAction()}
            className="px-4 py-2 rounded bg-brand-teal text-on-brand-teal font-label text-label-lg hover:opacity-90 disabled:opacity-40 transition-opacity"
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

function isBusyLabel(busy: boolean, isCreate: boolean, isSave: boolean): string {
  if (busy) {
    if (isCreate) return 'Membuat Spreadsheet...';
    if (isSave) return 'Menyimpan ke Spreadsheet...';
    return 'Memuat dari Spreadsheet...';
  }
  if (isCreate) return 'Konfirmasi & Buat Spreadsheet';
  if (isSave) return 'Konfirmasi & Simpan';
  return 'Konfirmasi & Muat Data';
}
