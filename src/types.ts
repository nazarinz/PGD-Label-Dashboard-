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
  | 'mode-pic'
  | 'manajemen-pengguna'
  | 'riwayat-audit';

export type PrinterGroupId = 'ADTP' | 'Snap 700' | 'Snap 500' | 'RFID';

export type OrderUrgency = 'lewat-podd' | 'kritis' | 'mepet' | 'aman';

export type PriorityDateBasis = 'podd' | 'lpd';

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
  parityCode?: 'N' | 'D' | 'P' | 'B' | 'A';
  printDate?: string;
  printerGroup: PrinterGroupId;
  qtyPrs: number;
  rawStatus?: string;
  assignedPicId?: string | null;
}

export interface HolidayEntry {
  isoDate: string; // YYYY-MM-DD
  label: string;
  isCustom?: boolean;
}

export interface TrackingOrder {
  id: string;
  poNumber: string;
  soNumber: string;
  line?: string;
  modelName?: string;
  articleNo?: string;
  buyer: string;
  gpsCustNo?: string;
  siCode?: string;
  styleCode: string;
  labelType: string;
  printerGroup: PrinterGroupId;
  qtyPrs: number;
  printedPrs: number;
  poddDate: string; // YYYY-MM-DD
  rawPoddDate?: string; // Preserved base PODD YYYY-MM-DD when switching basis
  lpdDate?: string;
  priorityDate?: string; // Active target date (PODD or LPD) YYYY-MM-DD
  psddDate?: string;
  cuttingDate?: string;
  assemblyDate?: string;
  rfidType?: 'RFID' | 'Non-RFID';
  deadlineLabelDate: string; // YYYY-MM-DD
  daysDelta: number; // Working days (Sen-Jum, non-holiday) or calendar days depending on projection
  workingDaysDelta?: number; // Explicit 5-day workweek delta minus holidays
  referenceDateIso?: string; // Reference date YYYY-MM-DD used when parsing
  urgency: OrderUrgency;
  csReady: 'Y' | 'N';
  sourceCsApproval?: 'Y' | 'N';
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
  dashboardPrint?: { outputPrs: number; byPic: Record<string, number>; byGroup: Partial<Record<PrinterGroupId, number>> };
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
  unit: 'roll' | 'lembar' | 'pcs' | 'prs';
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
  kind?: import('./utils/importPolicy').Kind;
  reportDay?: string;
  reviewed?: boolean;
  dailyPrintCoverage?: boolean;
  dailyMergeVersion?: 2;
  summary?: import('./utils/importPolicy').Summary;
  id: string;
  filename: string;
  fileSha256?: string;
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
  hasUploadedLiveTracking?: boolean;
  priorityDateBasis?: PriorityDateBasis;
}

export interface ValidationIssue {
  level: 'error' | 'warning' | 'info';
  message: string;
}

export interface PythonDashboardBundle {
  generatedAt?: string;
  orders: TrackingOrder[];
  printerGroups?: PrinterGroupSummary[];
  dailyOutputs?: DailyOutputRecord[];
  materials?: MaterialStock[];
  pics?: PicOperator[];
  adjustments?: DashboardBaselineAdjustments;
  validationIssues?: ValidationIssue[];
}
