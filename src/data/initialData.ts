import {
  DailyOutputRecord,
  DashboardBaselineAdjustments,
  LabelCategoryKey,
  MaterialStock,
  PicOperator,
  PrinterGroupId,
  PrinterGroupSummary,
  TrackingOrder,
  UploadHistoryItem,
} from '../types';

function formatTodayLabel(): string {
  const days = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agt', 'Sep', 'Okt', 'Nov', 'Des'];
  const d = new Date();
  return `${days[d.getDay()]} ${String(d.getDate()).padStart(2, '0')} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

export const TODAY_LABEL = formatTodayLabel();
export const DAILY_CAPACITY_TARGET_PRS = 275000;
export const CAPACITY_LIMIT_DAYS = 20;

export const DEFAULT_PRINTER_GROUP_SPECS: Array<{
  id: PrinterGroupId;
  name: string;
  defaultDailyCapacityPrs: number;
  colorClass: string;
  hexColor: string;
}> = [
  { id: 'ADTP', name: 'ADTP', defaultDailyCapacityPrs: 83000, colorClass: 'bg-group-adtp', hexColor: '#1D4ED8' },
  { id: 'Snap 700', name: 'Snap 700', defaultDailyCapacityPrs: 67000, colorClass: 'bg-group-snap700', hexColor: '#D97706' },
  { id: 'Snap 500', name: 'Snap 500', defaultDailyCapacityPrs: 27500, colorClass: 'bg-group-snap500', hexColor: '#0B5D57' },
  { id: 'RFID', name: 'RFID', defaultDailyCapacityPrs: 69000, colorClass: 'bg-group-rfid', hexColor: '#BE185D' },
];

export const INITIAL_ADJUSTMENTS: DashboardBaselineAdjustments = {
  resolvedUrgentCount: 0,
  resolvedUrgentPrs: 0,
  resolvedCsCount: 0,
  resolvedCsPrs: 0,
  addedTodayOutputPrs: 0,
  trackingDateLabel: '-',
  trackingDaysOld: 0,
  isDataStale: false,
  onTimePoddPct: 0,
  activeTrackingRows: 0,
  hasUploadedLiveTracking: false,
};

export const INITIAL_PRINTER_GROUPS: PrinterGroupSummary[] = [];
export const INITIAL_DAILY_OUTPUTS: DailyOutputRecord[] = [];
export const INITIAL_MATERIALS: MaterialStock[] = [];
export const INITIAL_PICS: PicOperator[] = [];
export const INITIAL_ORDERS: TrackingOrder[] = [];
export const INITIAL_UPLOAD_HISTORY: UploadHistoryItem[] = [];

export const LABEL_CATEGORIES: LabelCategoryKey[] = [
  'Size label',
  'Shoebox label',
  'Hangtag RFID',
  'Special label',
  'Hangtag Standard',
  'Shipping mark',
];

export function formatIndonesianNumber(num: number): string {
  return num.toLocaleString('id-ID');
}

export function formatCompactJuta(num: number): string {
  if (num >= 1_000_000) {
    const jt = num / 1_000_000;
    return `${jt.toFixed(1).replace('.', ',')} jt`;
  }
  return formatIndonesianNumber(num);
}
