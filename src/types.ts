export type NavSectionId =
  | 'executive-dashboard'
  | 'radar-risiko'
  | 'evaluasi-performa'
  | 'mendesak'
  | 'deadline-label'
  | 'jadwal-target'
  | 'penugasan-pic'
  | 'special-label'
  | 'output-harian'
  | 'stok-material'
  | 'tracking'
  | 'data-update'
  | 'mode-pic';

export type PrinterGroupId = 'ADTP' | 'Snap 700' | 'Snap 500' | 'RFID';

export type OrderUrgency = 'lewat-podd' | 'kritis' | 'mepet' | 'aman';

export type OrderStatus = 'Antre' | 'Proses Cetak' | 'Hambatan CS' | 'Hambatan Material' | 'Selesai';

export type LabelCategoryKey =
  | 'Size label'
  | 'Shoebox label'
  | 'Hangtag Standard'
  | 'Hangtag RFID'
  | 'Shipping mark'
  | 'Special label';

export type LabelComponentStatus = 'Not ready' | 'Printed' | 'NO NEED' | 'Supplier';

export interface LabelBreakdownItem {
  category: LabelCategoryKey;
  itemCode: string;
  status: LabelComponentStatus;
  printDate?: string;
  printerGroup: PrinterGroupId;
  qtyPrs: number;
}

export interface TrackingOrder {
  id: string;
  poNumber: string;
  soNumber: string;
  line?: string;
  modelName?: string;
  articleNo?: string;
  buyer: string;
  styleCode: string;
  labelType: string;
  printerGroup: PrinterGroupId;
  qtyPrs: number;
  printedPrs: number;
  poddDate: string; // YYYY-MM-DD
  lpdDate?: string;
  psddDate?: string;
  cuttingDate?: string;
  assemblyDate?: string;
  rfidType?: 'RFID' | 'Non-RFID';
  deadlineLabelDate: string; // YYYY-MM-DD
  daysDelta: number; // negative = lewat PODD, 0..7 = mepet
  urgency: OrderUrgency;
  csReady: 'Y' | 'N';
  isSpecialLabel: boolean;
  materialCode: string;
  assignedPicId: string | null;
  status: OrderStatus;
  notes?: string;
  labelBreakdown: LabelBreakdownItem[];
}

export interface PrinterGroupSummary {
  id: PrinterGroupId;
  name: string;
  machinesActive: number;
  machinesTotal: number;
  dailyCapacityPrs: number;
  queuePrs: number;
  queueDays: number;
  colorClass: string;
  hexColor: string;
}

export interface DailyOutputRecord {
  dateLabel: string;
  isoDate: string;
  outputPrs: number;
  targetPrs: number;
  isPartial?: boolean;
  downtimeMinutes: number;
  note: string;
  byGroup: Record<PrinterGroupId, number>;
  byPic?: Record<string, number>;
  lossReasonsByGroup?: Partial<Record<PrinterGroupId, string>>;
  lossReasonsByPic?: Record<string, string>;
}

export interface MaterialStock {
  code: string;
  name: string;
  category: 'Ribbon' | 'Woven & Satin' | 'Sticker & Thermal' | 'RFID Inlay' | 'Hangtag';
  printerGroup: PrinterGroupId | 'Semua';
  stockQty: number;
  unit: 'roll' | 'lembar' | 'pcs';
  dailyBurn: number;
  daysRemaining: number;
  incomingPo?: string;
  incomingEta?: string;
  restockRequested: boolean;
}

export interface PicOperator {
  id: string;
  name: string;
  shift: 'Shift 1 (07:00–15:00)' | 'Shift 2 (15:00–23:00)' | 'Shift 3 (23:00–07:00)';
  primaryGroup: PrinterGroupId;
  machineCode: string;
  dailyTargetPrs: number;
  todayOutputPrs: number;
  efficiencyPct: number;
}

export interface UploadHistoryItem {
  id: string;
  filename: string;
  uploadedAt: string;
  reportDateLabel: string;
  rowsProcessed: number;
  uploadedBy: string;
  status: 'Sukses' | 'Perlu Verifikasi';
}

export interface DashboardBaselineAdjustments {
  resolvedUrgentCount: number;
  resolvedUrgentPrs: number;
  resolvedCsCount: number;
  resolvedCsPrs: number;
  addedTodayOutputPrs: number;
  trackingDateLabel: string;
  trackingDaysOld: number;
  isDataStale: boolean;
  onTimePoddPct: number;
  activeTrackingRows: number;
}
