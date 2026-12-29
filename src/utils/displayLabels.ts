// Presentation-only labels. Persisted status codes and source-sheet headers remain unchanged.
const orderStatusLabels: Readonly<Record<string,string>> = {
  'Antre': 'Pending Print',
  'Proses Cetak': 'Printing',
  'Hambatan CS': 'CS Pending',
  'Hambatan Material': 'Material Issue',
  'Selesai': 'Completed',
};

export function displayOrderStatus(status: string | null | undefined): string {
  return status == null ? '—' : orderStatusLabels[status] ?? status;
}

export function displayLabelStatus(status: string): string {
  return status === 'Not ready' ? 'Not Ready' : status === 'NO NEED' ? 'Not Required' : status;
}

export function displayLabelType(label: string): string {
  if (label === 'Label Lengkap') return 'All Labels Ready';
  if (label.startsWith('Belum Print:')) return 'Pending Print:' + label.slice('Belum Print:'.length);
  return label;
}

export function displayUploadStatus(status: string): string {
  return status === 'Sukses' ? 'Success' : status === 'Perlu Verifikasi' ? 'Need Review' : status;
}
