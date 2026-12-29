import { isSupplierShoebox } from './printQueue';
import * as XLSX from 'xlsx';
import {
  DailyOutputRecord,
  LabelBreakdownItem,
  LabelCategoryKey,
  LabelComponentStatus,
  MaterialStock,
  OrderStatus,
  OrderUrgency,
  PicOperator,
  PrinterGroupId,
  PriorityDateBasis,
  PythonDashboardBundle,
  TrackingOrder,
  ValidationIssue,
} from '../types';
import {
  addWorkDays,
  countWorkingDaysDiff,
  getLocalTodayIso,
  isValidIsoDate,
} from './workCalendar';

export type ParityCode = 'N' | 'D' | 'P' | 'B' | 'A';
export type PriorityDateField = 'podd' | 'lpd' | 'cutting' | 'assembly';

export interface PendingByGroupCounts {
  P: Record<PrinterGroupId, number>;
  B: Record<PrinterGroupId, number>;
  A: Record<PrinterGroupId, number>;
}

export interface ParsedTrackingSummary {
  totalRows: number;
  lines: number;
  qtyTotal: number;
  distinctPo: number;
  cancelledExcluded: number;
  totalOrderQtyPrs: number;
  urgentCount: number;
  urgentPrs: number;
  csBlockedCount: number;
  csBlockedPrs: number;
  notReadyComponentCount: number;
  notReadyQtyPcs: number;
  onTimePoddPct: number;
  groupQueues: Record<PrinterGroupId, number>;
  pendingByGroup: PendingByGroupCounts;
  sheetName: string;
}

export interface ParsedTrackingResult {
  orders: TrackingOrder[];
  summary: ParsedTrackingSummary;
  validationIssues: ValidationIssue[];
}

export interface ParsedDailyOutputResult {
  dailyOutputs: DailyOutputRecord[];
  latestDateLabel: string;
  rowCount: number;
  validationIssues: ValidationIssue[];
  detectedPics?: PicOperator[];
}

export interface ParsedPrinterMaterialResult {
  spares?: import('./importPolicy').Spare[];
  materials: MaterialStock[];
  pics: PicOperator[];
  groupCapacities: Partial<Record<PrinterGroupId, { active: number; total: number; dailyCapacityPrs: number }>>;
  validationIssues: ValidationIssue[];
}

export interface TrackingParseOptions {
  priorityDateField?: PriorityDateField;
  referenceDateIso?: string;
}

export interface ScheduledQueueBatch {
  printerGroup: PrinterGroupId;
  category: LabelCategoryKey;
  itemCode: string;
  priorityDate: string;
  qtyPrs: number;
  remainingQtyPrs: number;
  mustFinishDate: string;
  finishDate: string | null;
  scheduleStatus: 'Lewat' | 'Terlambat' | 'Mepet' | 'Aman';
}

export const GROUP_DEFAULT_DAILY_CAPACITY: Record<PrinterGroupId, number> = {
  ADTP: 83000,
  'Snap 700': 67000,
  'Snap 500': 27500, // 55.000 pcs/hari = 27.500 prs/hari
  RFID: 69000,
};

function normalizeHeader(value: unknown): string {
  return String(value ?? '')
    .replace(/\r?\n/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function cleanCellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Store PO No / SO / IDs strictly as text without trailing `.0` or scientific notation.
 */
export function cleanIdText(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return '';
    if (Number.isInteger(value)) return Math.trunc(value).toString();
    return String(value).replace(/\.0$/, '');
  }
  const str = cleanCellText(value);
  return /^\d+\.0+$/.test(str) ? str.replace(/\.0+$/, '') : str;
}

/**
 * Ensure numeric PO numbers have 10 digits by left-padding with leading zeros
 * (e.g. 902868791 -> 0902868791).
 */
export function formatPoNumber10Digits(value: unknown): string {
  const cleaned = cleanIdText(value);
  if (!cleaned) return '';
  if (/^\d{1,9}$/.test(cleaned)) {
    return cleaned.padStart(10, '0');
  }
  return cleaned;
}

function parseNumber(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.round(value));
  }
  const str = String(value ?? '').replace(/,/g, '').trim();
  const match = str.match(/-?\d+(?:\.\d+)?/);
  const num = match ? Number(match[0]) : 0;
  return Number.isFinite(num) ? Math.max(0, Math.round(num)) : 0;
}

function parseOptionalNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  const str = String(value).replace(/,/g, '').trim();
  const match = str.match(/-?\d+(?:\.\d+)?/);
  if (!match) return null;
  const num = Number(match[0]);
  return Number.isFinite(num) ? num : null;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatShortDateId(isoDate: string): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agt', 'Sep', 'Okt', 'Nov', 'Des'];
  const [, mStr, dStr] = isoDate.split('-');
  const mIdx = Math.max(0, Number(mStr) - 1);
  return `${dStr} ${months[mIdx] ?? 'Des'}`;
}

/**
 * Section 6: Convert JS Date from Excel using UTC components shifted +12 hours
 * so timezone offsets never shift dates backwards by 1 day.
 */
export function formatExcelDateUtcShifted(date: Date): { iso: string; display: string } {
  const shifted = new Date(date.getTime() + 12 * 3600 * 1000);
  const y = shifted.getUTCFullYear();
  const m = shifted.getUTCMonth() + 1;
  const d = shifted.getUTCDate();
  return {
    iso: `${y}-${pad2(m)}-${pad2(d)}`,
    display: `${m}/${d}/${y}`,
  };
}

export function parseExcelOrStringDate(
  value: unknown,
  fallbackYear?: number
): { iso: string | null; display: string | null } {
  if (value === null || value === undefined || value === '') {
    return { iso: null, display: null };
  }

  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return formatExcelDateUtcShifted(value);
  }

  if (typeof value === 'number' && Number.isFinite(value) && value > 20000 && value < 90000) {
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(value * 86400 * 1000);
    return formatExcelDateUtcShifted(new Date(utcMs));
  }

  const raw = cleanCellText(value);
  if (!raw) return { iso: null, display: null };

  const lower = raw.toLowerCase();
  if (
    lower === 'not ready' ||
    lower === 'no need' ||
    lower === 'label supplier' ||
    lower === '-' ||
    lower === 'pending' ||
    lower === 'tbd'
  ) {
    return { iso: null, display: null };
  }

  const isoMatch = raw.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return { iso: `${y}-${pad2(m)}-${pad2(d)}`, display: `${m}/${d}/${y}` };
    }
  }

  // Strict full-string date match so strings like "11/24ok" are rejected (fallback to PODD per Section 6)
  const slashMatch = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (slashMatch) {
    const first = Number(slashMatch[1]);
    const second = Number(slashMatch[2]);
    let y = Number(slashMatch[3]);
    if (y < 100) y += 2000;

    let m = first;
    let d = second;
    if (first > 12 && second <= 12) {
      d = first;
      m = second;
    }
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return { iso: `${y}-${pad2(m)}-${pad2(d)}`, display: `${m}/${d}/${y}` };
    }
  }

  // Optional M/D short date (e.g. Cutting "11/13" or Assembly "12/17") when year context is provided
  if (fallbackYear !== undefined) {
    const shortMatch = raw.match(/^(\d{1,2})[/-](\d{1,2})$/);
    if (shortMatch) {
      const first = Number(shortMatch[1]);
      const second = Number(shortMatch[2]);
      let m = first;
      let d = second;
      if (first > 12 && second <= 12) {
        d = first;
        m = second;
      }
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
        return { iso: `${fallbackYear}-${pad2(m)}-${pad2(d)}`, display: `${m}/${d}/${fallbackYear}` };
      }
    }
  }

  return { iso: null, display: null };
}

function addDaysIso(isoDate: string, deltaDays: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

function diffIsoDays(targetIso: string, referenceIso: string): number {
  const [ty, tm, td] = targetIso.split('-').map(Number);
  const [ry, rm, rd] = referenceIso.split('-').map(Number);
  const tMs = Date.UTC(ty, tm - 1, td);
  const rMs = Date.UTC(ry, rm - 1, rd);
  return Math.round((tMs - rMs) / (1000 * 60 * 60 * 24));
}

function getTodayIsoUtc(): string {
  const now = new Date();
  return `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}`;
}

/**
 * Section 4: Map printer group strictly from label column origin (not item code).
 */
export function mapCategoryToPrinterGroup(category: LabelCategoryKey): PrinterGroupId {
  switch (category) {
    case 'Size label':
      return 'Snap 500';
    case 'Shoebox label':
      return 'ADTP';
    case 'Hangtag Standard':
      return 'Snap 700';
    case 'Hangtag RFID':
      return 'RFID';
    case 'Special label':
    case 'Shipping mark':
    default:
      return 'ADTP';
  }
}

/**
 * Fallback printer group inference for printer column names in Daily Output / Printer Inhouse.
 */
export function inferPrinterGroup(
  explicitGroup: string,
  sizeItem = '',
  rfidItem = '',
  rfidRemark = '',
  labelTypeText = ''
): PrinterGroupId {
  const combined = `${explicitGroup} ${sizeItem} ${rfidItem} ${rfidRemark} ${labelTypeText}`.toLowerCase();
  if (
    combined.includes('rfid') ||
    combined.includes('hsd2erf') ||
    combined.includes('ushsdrfid') ||
    combined.includes('cahsdrfid') ||
    combined.includes('epc')
  ) {
    return 'RFID';
  }
  if (combined.includes('snap 700') || combined.includes('snap700')) {
    return 'Snap 700';
  }
  if (combined.includes('snap 500') || combined.includes('snap500')) {
    return 'Snap 500';
  }
  if (combined.includes('satin')) return 'Snap 700';
  if (combined.includes('taffeta') || combined.includes('care')) return 'Snap 500';
  return 'ADTP';
}

function inferMaterialCode(group: PrinterGroupId, isRfid: boolean): string {
  if (isRfid || group === 'RFID') return 'MAT-RFD-U9';
  if (group === 'Snap 700') return 'MAT-SAT-32W';
  if (group === 'Snap 500') return 'MAT-TAF-25W';
  return 'MAT-RBN-110';
}

/**
 * Section 3: Exact 7-step classification order for print date cells.
 * 1. Item kosong atau NO NEED -> N
 * 2. Sel berisi tanggal (tipe tanggal Excel) -> D
 * 3. Teks mengandung 'pakai so lama' (case-insensitive) -> N
 * 4. Teks mengandung 'not ready' -> P
 * 5. Teks mengandung 'not yet order', 'wait', 'eta', atau 'unconfirmed' -> B
 * 6. Teks mengandung pola tanggal m/d (mis. 12/03) -> D
 * 7. Selain itu (termasuk kosong atau null dengan item terisi) -> P
 */
export function classifyLabelCellParity(
  itemRaw: unknown,
  cellRaw: unknown
): {
  code: 'N' | 'D' | 'P' | 'B';
  itemCode: string;
  dateDisplay?: string;
  rawText?: string;
} {
  const itemText = cleanCellText(itemRaw);
  const itemUpper = itemText.toUpperCase();
  const itemLower = itemText.toLowerCase();

  // Step 1
  if (
    !itemText ||
    itemUpper === 'NO NEED' ||
    itemUpper === 'BLANK HT' ||
    itemLower.startsWith('no special')
  ) {
    return { code: 'N', itemCode: itemText || 'NO NEED' };
  }

  // Step 2: Excel Date type (Date object or Excel numeric serial date 20000..90000)
  if (cellRaw instanceof Date && !Number.isNaN(cellRaw.getTime())) {
    const parsed = formatExcelDateUtcShifted(cellRaw);
    return { code: 'D', itemCode: itemText, dateDisplay: parsed.display };
  }
  if (typeof cellRaw === 'number' && Number.isFinite(cellRaw) && cellRaw > 20000 && cellRaw < 90000) {
    const utcMs = Date.UTC(1899, 11, 30) + Math.round(cellRaw * 86400 * 1000);
    const parsed = formatExcelDateUtcShifted(new Date(utcMs));
    return { code: 'D', itemCode: itemText, dateDisplay: parsed.display };
  }

  const text = cleanCellText(cellRaw);
  const lower = text.toLowerCase();

  // Step 3
  if (lower.includes('pakai so lama')) {
    return { code: 'N', itemCode: itemText, rawText: text };
  }

  // Step 4 (MUST precede step 6)
  if (lower.includes('not ready')) {
    return { code: 'P', itemCode: itemText, rawText: text };
  }

  // Step 5
  if (
    lower.includes('not yet order') ||
    lower.includes('wait') ||
    lower.includes('eta') ||
    lower.includes('unconfirmed')
  ) {
    return { code: 'B', itemCode: itemText, rawText: text };
  }

  // Step 6
  if (/\d{1,2}\/\d{1,2}/.test(text) || /^\d{4}-\d{1,2}-\d{1,2}$/.test(text)) {
    const parsed = parseExcelOrStringDate(text);
    return {
      code: 'D',
      itemCode: itemText,
      dateDisplay: parsed.display ?? text,
      rawText: text,
    };
  }

  // Step 7
  return { code: 'P', itemCode: itemText, rawText: text || undefined };
}

function parityToBreakdownItem(
  category: LabelCategoryKey,
  itemRaw: unknown,
  cellRaw: unknown,
  qtyPrs: number
): LabelBreakdownItem {
  const printerGroup = mapCategoryToPrinterGroup(category);
  const res = classifyLabelCellParity(itemRaw, cellRaw);

  let status: LabelComponentStatus = 'Not ready';
  let rawStatus = 'not_ready';
  if (res.code === 'N') {
    status = 'NO NEED';
    rawStatus = 'no_need';
  } else if (res.code === 'D') {
    status = 'Printed';
    rawStatus = 'printed';
  } else if (res.code === 'B') {
    status = 'Supplier';
    rawStatus = 'waiting';
  } else {
    status = 'Not ready';
    rawStatus = 'not_ready';
  }

  return {
    category,
    itemCode: res.itemCode,
    status,
    parityCode: res.code,
    printDate: res.dateDisplay ?? res.rawText,
    printerGroup,
    qtyPrs: res.code === 'N' ? 0 : qtyPrs,
    rawStatus,
  };
}

interface ColumnMap {
  poNo: number;
  soNo: number;
  line: number;
  modelName: number;
  gender: number;
  articleNo: number;
  buyerName: number;
  shipToName: number;
  gpsCustNo: number;
  siCode: number;
  qty: number;
  lpd: number;
  podd: number;
  psdd: number;
  planDate: number;
  crd: number;
  styleCode: number;
  cutting: number;
  assembly: number;
  csStatus: number;
  labelStatus: number;
  remark1: number;
  remark2: number;
  remarkRfid: number;
  sizeItem: number;
  sizeDate: number;
  shoeboxItem: number;
  shoeboxDate: number;
  hangtagStdItem: number;
  hangtagStdDate: number;
  hangtagRfidItem: number;
  hangtagRfidDate: number;
  shippingMarkItem: number;
  shippingMarkDate: number;
  specialInhouseItem: number;
  specialInhouseDate: number;
  specialSupplierItem: number;
  specialSupplierDate: number;
}

function findSheetName(sheetNames: string[], expectedNormalized: string): string | undefined {
  return sheetNames.find((name) => normalizeHeader(name) === expectedNormalized);
}

function readWorkbookFromBuffer(buffer: ArrayBuffer | Uint8Array): XLSX.WorkBook {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const isZip = bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b;
  const isOle = bytes.length >= 4 && bytes[0] === 0xd0 && bytes[1] === 0xcf && bytes[2] === 0x11 && bytes[3] === 0xe0;

  if (!isZip && !isOle && bytes.length > 0) {
    const sampleLen = Math.min(bytes.length, 512);
    let hasNullByte = false;
    for (let i = 0; i < sampleLen; i++) {
      if (bytes[i] === 0) {
        hasNullByte = true;
        break;
      }
    }
    if (!hasNullByte) {
      const text = new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
      const trimmedStart = text.trimStart().toLowerCase();
      if (!trimmedStart.startsWith('<?xml') && !trimmedStart.startsWith('<html') && !trimmedStart.startsWith('<!doctype')) {
        return XLSX.read(text, { type: 'string', raw: true });
      }
    }
  }

  return XLSX.read(bytes, { type: 'array', cellDates: true });
}

function sheetContainsTrackingHeaders(sheet: XLSX.WorkSheet): boolean {
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: true });
  for (let r = 0; r < Math.min(rows.length, 25); r++) {
    const normalizedCells = (rows[r] ?? []).map(normalizeHeader);
    const hasPo = normalizedCells.some((c) => c === 'po no' || c === 'po number' || c === 'no po');
    if (!hasPo) continue;
    const hasCoreSibling = normalizedCells.some(
      (c) =>
        c === 'order quantity' ||
        c === 'qty' ||
        c === 'qty (prs)' ||
        c === 'quantity' ||
        c === 'order qty' ||
        c === 'so' ||
        c === 'new so fvb' ||
        c === 'po delivery date' ||
        c === 'podd' ||
        c === 'lpd'
    );
    if (hasCoreSibling) return true;
  }
  return false;
}

function findTrackingSheetName(workbook: XLSX.WorkBook): string | undefined {
  const exact = findSheetName(workbook.SheetNames, 'lpd all');
  if (exact) return exact;

  const partialLpd = workbook.SheetNames.find((name) => {
    const n = normalizeHeader(name);
    return (n.includes('lpd all') || n.includes('tracking')) && !n.includes('cancel');
  });
  if (partialLpd && sheetContainsTrackingHeaders(workbook.Sheets[partialLpd])) {
    return partialLpd;
  }

  const prioritized = [
    ...workbook.SheetNames.filter((name) => {
      const n = normalizeHeader(name);
      return (
        !n.includes('cancel') &&
        !n.includes('summary output') &&
        !n.includes('material stock') &&
        !n.includes('printer inhouse')
      );
    }),
    ...workbook.SheetNames,
  ];
  const seen = new Set<string>();
  for (const name of prioritized) {
    if (seen.has(name)) continue;
    seen.add(name);
    const sheet = workbook.Sheets[name];
    if (sheet && sheetContainsTrackingHeaders(sheet)) {
      return name;
    }
  }

  return workbook.SheetNames.length === 1 ? workbook.SheetNames[0] : undefined;
}

function sheetContainsDailyMatrixHeaders(sheet: XLSX.WorkSheet): {
  headerRowIdx: number;
  nameCol: number;
  itemCol: number;
  qtyCol: number;
  dateCols: Array<{ colIdx: number; isoDate: string }>;
} | null {
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: true });
  const currentYear = new Date().getFullYear();

  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const row = rows[r] ?? [];
    const normCells = row.map(normalizeHeader);
    const nameCol = normCells.findIndex((c) => c === 'name' || c === 'pic' || c === 'operator');
    const itemCol = normCells.findIndex((c) => c === 'label item' || c === 'label');
    const qtyCol = normCells.findIndex((c) => c === 'qty' || c === 'metric' || c === 'remark');
    if (nameCol === -1 || itemCol === -1 || qtyCol === -1) continue;

    const dateCols: Array<{ colIdx: number; isoDate: string }> = [];
    for (let c = 0; c < row.length; c++) {
      if (c === nameCol || c === itemCol || c === qtyCol) continue;
      const parsed = parseExcelOrStringDate(row[c], currentYear);
      if (parsed.iso) {
        dateCols.push({ colIdx: c, isoDate: parsed.iso });
      }
    }
    if (dateCols.length >= 1) {
      return { headerRowIdx: r, nameCol, itemCol, qtyCol, dateCols };
    }
  }
  return null;
}

function detectWorkbookKind(workbook: XLSX.WorkBook): 'tracking' | 'daily' | 'printer' | null {
  const hasSummaryOutput = Boolean(
    findSheetName(workbook.SheetNames, 'summary output status') ??
      workbook.SheetNames.find((n) => normalizeHeader(n).includes('summary output status'))
  );
  if (hasSummaryOutput) return 'daily';

  const hasMaterialOrPrinter = Boolean(
    findSheetName(workbook.SheetNames, 'material stock') ??
      findSheetName(workbook.SheetNames, 'printer inhouse') ??
      workbook.SheetNames.find(
        (n) => normalizeHeader(n).includes('material stock') || normalizeHeader(n).includes('printer inhouse')
      )
  );
  if (hasMaterialOrPrinter) return 'printer';

  const hasDailyMatrix = workbook.SheetNames.some((n) =>
    Boolean(sheetContainsDailyMatrixHeaders(workbook.Sheets[n]))
  );
  if (hasDailyMatrix) return 'daily';

  if (
    findSheetName(workbook.SheetNames, 'lpd all') ||
    workbook.SheetNames.some((n) => sheetContainsTrackingHeaders(workbook.Sheets[n]))
  ) {
    return 'tracking';
  }
  return null;
}

export function detectExcelWorkbookKind(
  buffer: ArrayBuffer | Uint8Array
): 'tracking' | 'daily' | 'printer' | null {
  try {
    const workbook = readWorkbookFromBuffer(buffer);
    return detectWorkbookKind(workbook);
  } catch {
    return null;
  }
}

export function detectTableTextKind(text: string): 'tracking' | 'daily' | 'printer' | null {
  try {
    const cleaned = text.replace(/^\uFEFF/, '');
    const workbook = XLSX.read(cleaned, { type: 'string', raw: true });
    return detectWorkbookKind(workbook);
  } catch {
    return null;
  }
}

function buildColumnMap(rows: unknown[][]): { headerEndRow: number; cols: ColumnMap } {
  let mainHeaderIdx = -1;
  for (let r = 0; r < Math.min(rows.length, 20); r++) {
    const normalizedCells = (rows[r] ?? []).map(normalizeHeader);
    if (normalizedCells.some((c) => c === 'po no' || c === 'po number' || c === 'no po')) {
      mainHeaderIdx = r;
      break;
    }
  }

  if (mainHeaderIdx === -1) {
    throw new Error('Kolom wajib "PO No" tidak ditemukan di sheet LPD ALL.');
  }

  const row1 = (rows[mainHeaderIdx] ?? []).map(normalizeHeader);
  const nextRow = (rows[mainHeaderIdx + 1] ?? []).map(normalizeHeader);

  const findExactRow1 = (candidates: string[]): number => {
    for (const candidate of candidates) {
      const idx = row1.findIndex((h) => h === candidate);
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const findStartsWithRow1 = (prefixes: string[]): number => {
    for (const prefix of prefixes) {
      const idx = row1.findIndex((h) => h.startsWith(prefix));
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const poNo = findExactRow1(['po no', 'po number', 'po', 'no po']);
  const soNo = findExactRow1(['so', 'new so fvb', 'so no', 'so number']);
  const qty = findExactRow1(['order quantity', 'qty', 'qty (prs)', 'quantity', 'order qty']);
  const buyerName = findExactRow1(['customer name', 'buyer']);
  const podd = findExactRow1(['po delivery date', 'podd']);
  const lpd = findExactRow1(['lpd']);

  // Section 10: Missing required column produces an error naming the column
  const missingCols: string[] = [];
  if (poNo === -1) missingCols.push('PO No');
  if (soNo === -1) missingCols.push('SO');
  if (qty === -1) missingCols.push('Order Quantity');
  if (podd === -1 && lpd === -1) missingCols.push('PO Delivery Date');
  if (missingCols.length > 0) {
    throw new Error(
      `Kolom wajib tidak ditemukan pada sheet LPD ALL: ${missingCols.join(', ')}.`
    );
  }

  // Section 2: label group item in row 1, print date in column directly to the right (c + 1)
  const resolveLabelPair = (
    matchFn: () => number,
    displayName: string,
    required = false
  ): { item: number; date: number } => {
    const itemIdx = matchFn();
    if (itemIdx === -1) {
      if (required) {
        throw new Error(`Kolom kelompok label "${displayName}" tidak ditemukan pada sheet LPD ALL.`);
      }
      return { item: -1, date: -1 };
    }
    const maxLen = Math.max(row1.length, nextRow.length);
    const dateIdx = itemIdx + 1 < maxLen ? itemIdx + 1 : -1;
    if (dateIdx === -1) {
      throw new Error(
        `Kolom tanggal print di sebelah kanan "${displayName}" tidak ditemukan.`
      );
    }
    return { item: itemIdx, date: dateIdx };
  };

  const sizePair = resolveLabelPair(
    () => findExactRow1(['size label']),
    'Size label'
  );
  const shoeboxPair = resolveLabelPair(
    () => findExactRow1(['shoebox label']),
    'Shoebox label'
  );
  const hangtagStdPair = resolveLabelPair(
    () => findExactRow1(['hangtag standard']),
    'Hangtag Standard'
  );
  // Section 2: Hangtag RFID header starts with "Hangtag RFID" (may contain newline in merged cell)
  const hangtagRfidPair = resolveLabelPair(
    () => findStartsWithRow1(['hangtag rfid']),
    'Hangtag RFID'
  );
  const specialInhousePair = resolveLabelPair(
    () => {
      const exact = findExactRow1(['special label inhouse print', 'special label inhouse']);
      return exact !== -1 ? exact : findStartsWithRow1(['special label inhouse']);
    },
    'Special label inhouse print'
  );
  const specialSupplierPair = resolveLabelPair(
    () => findStartsWithRow1(['special label order to supplier']),
    'Special label order to supplier', false
  );

  const shippingMarkItem = findExactRow1(['shipping mark']);
  const shippingMarkDate =
    shippingMarkItem !== -1 && (nextRow[shippingMarkItem + 1] ?? '').includes('print')
      ? shippingMarkItem + 1
      : shippingMarkItem;

  // Section 2: CS is located in header row 2
  let csCol = nextRow.findIndex((s) => s === 'cs');
  if (csCol === -1) {
    csCol = findExactRow1(['cs', 'status cs', 'cs status']);
  }

  let gpsCustCol = row1.findIndex(
    (h) =>
      h.includes('gps cust') ||
      h.includes('sold to s4') ||
      h.includes('dedicated po') ||
      h.includes('plan code')
  );
  if (gpsCustCol === -1) {
    gpsCustCol = nextRow.findIndex(
      (h) =>
        h.includes('gps cust') ||
        h.includes('sold to s4') ||
        h.includes('dedicated po') ||
        h.includes('plan code')
    );
  }

  let siCol = findExactRow1(['si', 'si no', 'si code']);
  if (siCol === -1) {
    siCol = nextRow.findIndex((h) => h === 'si' || h === 'si no' || h === 'si code');
  }

  // Section 2: Data starts at row 3 (index mainHeaderIdx + 2, so headerEndRow = mainHeaderIdx + 1)
  return {
    headerEndRow: mainHeaderIdx + 1,
    cols: {
      poNo,
      soNo,
      line: findExactRow1(['line']),
      modelName: findExactRow1(['model name', 'model']),
      gender: findExactRow1(['gender']),
      articleNo: findExactRow1(['article no', 'article']),
      buyerName,
      shipToName: findExactRow1(['ship-to name', 'ship to name']),
      gpsCustNo: gpsCustCol,
      siCode: siCol,
      qty,
      lpd,
      podd,
      psdd: findExactRow1(['psdd']),
      planDate: findExactRow1(['plan date']),
      crd: findExactRow1(['crd']),
      styleCode: findExactRow1(['style code', 'style']),
      cutting: findExactRow1(['cutting']),
      assembly: findExactRow1(['assembly date', 'assembly']),
      csStatus: csCol,
      labelStatus: findExactRow1(['label status']),
      remark1: findExactRow1(['remark 1']),
      remark2: findExactRow1(['remark 2']),
      remarkRfid: findExactRow1(['remark rfid']),
      sizeItem: sizePair.item,
      sizeDate: sizePair.date,
      shoeboxItem: shoeboxPair.item,
      shoeboxDate: shoeboxPair.date,
      hangtagStdItem: hangtagStdPair.item,
      hangtagStdDate: hangtagStdPair.date,
      hangtagRfidItem: hangtagRfidPair.item,
      hangtagRfidDate: hangtagRfidPair.date,
      shippingMarkItem,
      shippingMarkDate,
      specialInhouseItem: specialInhousePair.item,
      specialInhouseDate: specialInhousePair.date,
      specialSupplierItem: specialSupplierPair.item,
      specialSupplierDate: specialSupplierPair.date,
    },
  };
}

function readCancelledSos(workbook: XLSX.WorkBook): Set<string> {
  const cancelSheetName = workbook.SheetNames.find(
    (name) => normalizeHeader(name).includes('cancel')
  );
  if (!cancelSheetName) return new Set();

  const sheet = workbook.Sheets[cancelSheetName];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: true });
  if (rows.length < 3) return new Set();

  let headerRowIdx = -1;
  let soCol = -1;
  for (let r = 0; r < Math.min(rows.length, 5); r++) {
    const idx = (rows[r] ?? []).findIndex((v) => {
      const h = normalizeHeader(v);
      return h === 'so' || h === 'new so fvb';
    });
    if (idx !== -1) {
      headerRowIdx = r;
      soCol = idx;
      break;
    }
  }
  if (soCol === -1) return new Set();

  const cancelSet = new Set<string>();
  for (let r = headerRowIdx + 1; r < rows.length; r++) {
    const so = cleanIdText(rows[r]?.[soCol]);
    if (so) cancelSet.add(so);
  }
  return cancelSet;
}

export function parseTrackingWorkbook(
  workbook: XLSX.WorkBook,
  options: TrackingParseOptions = {}
): ParsedTrackingResult {
  const sheetName = findTrackingSheetName(workbook);
  if (!sheetName) {
    throw new Error('Sheet "LPD ALL" atau tabel Tracking Report dengan kolom PO No tidak ditemukan.');
  }

  const sheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: true });
  if (rows.length < 3) {
    throw new Error('Sheet LPD ALL kosong atau tidak memiliki baris data (mulai baris ke-3).');
  }

  const cancelSos = readCancelledSos(workbook);
  const { headerEndRow, cols } = buildColumnMap(rows);

  const priorityField: PriorityDateField = options.priorityDateField ?? 'podd';
  const referenceIso = options.referenceDateIso ?? getTodayIsoUtc();

  const orders: TrackingOrder[] = [];
  const distinctPoSet = new Set<string>();
  const seenSo = new Set<string>();

  let totalOrderQtyPrs = 0;
  let urgentCount = 0;
  let urgentPrs = 0;
  let csBlockedCount = 0;
  let csBlockedPrs = 0;
  let notReadyComponentCount = 0;
  let notReadyQtyPcs = 0;
  let onTimeRows = 0;
  let cancelledExcluded = 0;
  let missingPoddCount = 0;
  let duplicateSoCount = 0;

  const pendingByGroup: PendingByGroupCounts = {
    P: { ADTP: 0, 'Snap 700': 0, 'Snap 500': 0, RFID: 0 },
    B: { ADTP: 0, 'Snap 700': 0, 'Snap 500': 0, RFID: 0 },
    A: { ADTP: 0, 'Snap 700': 0, 'Snap 500': 0, RFID: 0 },
  };

  for (let r = headerEndRow + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const poNumber = formatPoNumber10Digits(row[cols.poNo]);
    if (!poNumber) continue;

    const poLower = poNumber.toLowerCase();
    if (poLower === 'po no' || poLower === 'po number' || poLower === 'total') continue;

    const soNumber = cleanIdText(row[cols.soNo]) || '-';
    if (soNumber !== '-' && cancelSos.has(soNumber)) {
      cancelledExcluded += 1;
      continue;
    }

    distinctPoSet.add(poNumber);
    if (soNumber !== '-') {
      if (seenSo.has(soNumber)) duplicateSoCount += 1;
      seenSo.add(soNumber);
    }

    const line = cols.line !== -1 ? cleanIdText(row[cols.line]) || undefined : undefined;
    const rawModel = cols.modelName !== -1 ? cleanCellText(row[cols.modelName]) : '';
    const gender = cols.gender !== -1 ? cleanCellText(row[cols.gender]) : '';
    const modelName = rawModel ? (gender ? `${rawModel} (${gender})` : rawModel) : undefined;
    const articleNo = cols.articleNo !== -1 ? cleanIdText(row[cols.articleNo]) || undefined : undefined;

    // Section 1.4: Keep raw buyer in parser; UI layer handles formatting (e.g. ADIDAS AMERICA -> GPS/SI)
    const custName = cols.buyerName !== -1 ? cleanCellText(row[cols.buyerName]) : '';
    const shipTo = cols.shipToName !== -1 ? cleanCellText(row[cols.shipToName]) : '';
    const buyer = shipTo && custName ? `${shipTo} (${custName})` : custName || shipTo || 'Buyer Umum';
    const gpsCustNo = cols.gpsCustNo !== -1 ? cleanIdText(row[cols.gpsCustNo]) || undefined : undefined;
    const siCode = cols.siCode !== -1 ? cleanIdText(row[cols.siCode]) || undefined : undefined;

    const qtyPrs = parseNumber(row[cols.qty]);
    const styleCode = cols.styleCode !== -1 ? cleanIdText(row[cols.styleCode]) || articleNo || '-' : articleNo || '-';

    const poddParsed = cols.podd !== -1 ? parseExcelOrStringDate(row[cols.podd]) : { iso: null, display: null };
    if (!poddParsed.iso) missingPoddCount += 1;
    const lpdParsed = cols.lpd !== -1 ? parseExcelOrStringDate(row[cols.lpd]) : { iso: null, display: null };
    const psddParsed = cols.psdd !== -1 ? parseExcelOrStringDate(row[cols.psdd]) : { iso: null, display: null };
    const planParsed = cols.planDate !== -1 ? parseExcelOrStringDate(row[cols.planDate]) : { iso: null, display: null };

    const anchorIso = poddParsed.iso ?? lpdParsed.iso ?? psddParsed.iso ?? planParsed.iso;
    const anchorYear = anchorIso ? Number(anchorIso.slice(0, 4)) : undefined;
    const anchorMonth = anchorIso ? Number(anchorIso.slice(5, 7)) : undefined;

    const resolveShortDate = (cellVal: unknown): { iso: string | null; display: string | null } => {
      const full = parseExcelOrStringDate(cellVal);
      if (full.iso || anchorYear === undefined) return full;
      const candidate = parseExcelOrStringDate(cellVal, anchorYear);
      if (!candidate.iso || anchorMonth === undefined) return candidate;
      const candMonth = Number(candidate.iso.slice(5, 7));
      // Handle year crossover when PODD is in Jan/Feb and Cutting/Assembly is in Oct/Nov/Dec
      if (anchorMonth <= 3 && candMonth >= 10) {
        return parseExcelOrStringDate(cellVal, anchorYear - 1);
      }
      return candidate;
    };

    const cuttingParsed = cols.cutting !== -1 ? resolveShortDate(row[cols.cutting]) : { iso: null, display: null };
    const assemblyParsed = cols.assembly !== -1 ? resolveShortDate(row[cols.assembly]) : { iso: null, display: null };

    const basePoddDate = poddParsed.iso ?? lpdParsed.iso ?? psddParsed.iso ?? planParsed.iso ?? addDaysIso(referenceIso, 14);

    // Section 6: Priority date supports podd (default), lpd, cutting, assembly; invalid/empty falls back to PODD
    let priorityIso = basePoddDate;
    if (priorityField === 'lpd' && lpdParsed.iso) priorityIso = lpdParsed.iso;
    else if (priorityField === 'cutting' && cuttingParsed.iso) priorityIso = cuttingParsed.iso;
    else if (priorityField === 'assembly' && assemblyParsed.iso) priorityIso = assemblyParsed.iso;

    const deadlineLabelDate = lpdParsed.iso ?? addDaysIso(basePoddDate, -10);
    const daysDelta = diffIsoDays(priorityIso, referenceIso);

    const urgency: OrderUrgency =
      daysDelta < 0
        ? 'lewat-podd'
        : daysDelta <= 2
        ? 'kritis'
        : daysDelta <= 7
        ? 'mepet'
        : 'aman';

    const csRaw = cols.csStatus !== -1 ? cleanCellText(row[cols.csStatus]).toUpperCase() : '';
    const isCsN = csRaw === 'N' || csRaw === 'NO' || csRaw === 'PENDING' || csRaw === 'HOLD';

    const breakdown: LabelBreakdownItem[] = [];

    if (cols.sizeItem !== -1) {
      breakdown.push(
        parityToBreakdownItem('Size label', row[cols.sizeItem], row[cols.sizeDate], qtyPrs)
      );
    }
    if (cols.shoeboxItem !== -1) {
      const shoeboxCode = cleanCellText(row[cols.shoeboxItem]).toUpperCase();
      if (!isSupplierShoebox(shoeboxCode)) {
        breakdown.push(
          parityToBreakdownItem('Shoebox label', row[cols.shoeboxItem], row[cols.shoeboxDate], qtyPrs)
        );
      }
    }
    if (cols.hangtagStdItem !== -1) {
      breakdown.push(
        parityToBreakdownItem('Hangtag Standard', row[cols.hangtagStdItem], row[cols.hangtagStdDate], qtyPrs)
      );
    }
    if (cols.hangtagRfidItem !== -1) {
      breakdown.push(
        parityToBreakdownItem('Hangtag RFID', row[cols.hangtagRfidItem], row[cols.hangtagRfidDate], qtyPrs)
      );
    }
    if (cols.shippingMarkItem !== -1) {
      const smCell = row[cols.shippingMarkDate];
      const smIsBlank =
        !(smCell instanceof Date) &&
        (!cleanCellText(smCell) || cleanCellText(smCell).toUpperCase() === 'NO NEED');
      breakdown.push(
        parityToBreakdownItem(
          'Shipping mark',
          smIsBlank ? 'NO NEED' : 'SHIPPING MARK',
          smCell,
          qtyPrs
        )
      );
    }

    // Section 5: CS = N & status P on Special label -> held ('A'), does not apply to other groups
    if (cols.specialInhouseItem !== -1) {
      const specialComp = parityToBreakdownItem(
        'Special label',
        row[cols.specialInhouseItem],
        row[cols.specialInhouseDate],
        qtyPrs
      );
      if (isCsN && specialComp.parityCode === 'P') {
        specialComp.parityCode = 'A';
        specialComp.rawStatus = 'wait_cs_data';
      }
      breakdown.push(specialComp);
    }

    // Count P / B / A per printer group identically to golden vectors
    for (const comp of breakdown) {
      if (comp.parityCode === 'P') {
        pendingByGroup.P[comp.printerGroup] += comp.qtyPrs;
      } else if (comp.parityCode === 'B') {
        pendingByGroup.B[comp.printerGroup] += comp.qtyPrs;
      } else if (comp.parityCode === 'A') {
        pendingByGroup.A[comp.printerGroup] += comp.qtyPrs;
      }
    }

    const notReadyItems = breakdown.filter((b) => b.status === 'Not ready');
    const printedItems = breakdown.filter((b) => b.status === 'Printed');
    const waitingItems = breakdown.filter((b) => b.parityCode === 'B');
    const csHeldSpecial = breakdown.some((b) => b.parityCode === 'A');

    const hangtagRfidComp = breakdown.find((b) => b.category === 'Hangtag RFID');
    const remarkRfidText = cols.remarkRfid !== -1 ? cleanCellText(row[cols.remarkRfid]) : '';
    const isRfid =
      remarkRfidText.toLowerCase() === 'rfid' ||
      (hangtagRfidComp !== undefined && hangtagRfidComp.parityCode !== 'N');

    const specialComp = breakdown.find((b) => b.category === 'Special label');
    const isSpecialLabel =
      (specialComp !== undefined && specialComp.parityCode !== 'N') || isRfid;

    // Keep the source approval flag even when the order has no pending in-house item.
    const csReady: 'Y' | 'N' = isCsN ? 'N' : 'Y';

    const labelStatusRaw = cols.labelStatus !== -1 ? cleanCellText(row[cols.labelStatus]).toLowerCase() : '';
    const isCompleted = notReadyItems.length === 0 && waitingItems.length === 0 && labelStatusRaw !== 'not ready';

    const printerGroup: PrinterGroupId =
      notReadyItems[0]?.printerGroup ??
      waitingItems[0]?.printerGroup ??
      (isRfid ? 'RFID' : breakdown.find((b) => b.parityCode !== 'N')?.printerGroup ?? 'ADTP');

    const status: OrderStatus = isCompleted
      ? 'Selesai'
      : csHeldSpecial
      ? 'Hambatan CS'
      : printedItems.length > 0
      ? 'Proses Cetak'
      : 'Antre';

    const activeCompsCount = breakdown.filter((b) => b.parityCode !== 'N').length;
    const printedPrs = isCompleted
      ? qtyPrs
      : Math.round((printedItems.length / Math.max(1, activeCompsCount)) * qtyPrs);

    const notReadyNames = notReadyItems.map((b) => `${b.category} ${b.itemCode}`).slice(0, 3);
    const labelTypeSummary =
      notReadyNames.length > 0
        ? `Belum Print: ${notReadyNames.join(' · ')}`
        : waitingItems.length > 0
        ? `Menunggu: ${waitingItems.map((b) => b.itemCode).slice(0, 2).join(' · ')}`
        : 'Label Lengkap';

    const remark1 = cols.remark1 !== -1 ? cleanCellText(row[cols.remark1]) : '';
    const remark2 = cols.remark2 !== -1 ? cleanCellText(row[cols.remark2]) : '';
    const notesParts = [remark1, remark2, remarkRfidText].filter(Boolean);

    const order: TrackingOrder = {
      id: `imp-${r}-${poNumber}`,
      poNumber,
      soNumber,
      line,
      modelName,
      articleNo,
      buyer,
      gpsCustNo,
      siCode,
      styleCode,
      labelType: labelTypeSummary,
      printerGroup,
      qtyPrs,
      printedPrs,
      poddDate: priorityIso,
      rawPoddDate: basePoddDate,
      lpdDate: lpdParsed.iso ?? undefined,
      priorityDate: priorityIso,
      psddDate: psddParsed.iso ?? undefined,
      cuttingDate: cuttingParsed.iso ?? undefined,
      assemblyDate: assemblyParsed.iso ?? undefined,
      rfidType: isRfid ? 'RFID' : 'Non-RFID',
      deadlineLabelDate,
      daysDelta,
      referenceDateIso: referenceIso,
      urgency,
      csReady,
      sourceCsApproval: isCsN ? 'N' : csRaw === 'Y' || csRaw === 'YES' ? 'Y' : undefined,
      isSpecialLabel,
      materialCode: inferMaterialCode(printerGroup, isRfid),
      assignedPicId: null,
      status,
      notes: notesParts.length > 0 ? notesParts.join(' · ') : undefined,
      labelBreakdown: breakdown,
    };

    orders.push(order);

    totalOrderQtyPrs += qtyPrs;
    if (daysDelta >= 0 || isCompleted) {
      onTimeRows += 1;
    }

    if (!isCompleted) {
      if (urgency === 'lewat-podd' || urgency === 'kritis') {
        urgentCount += 1;
        urgentPrs += Math.max(0, qtyPrs - printedPrs);
      }
      if (csHeldSpecial) {
        csBlockedCount += 1;
        csBlockedPrs += Math.max(0, qtyPrs - printedPrs);
      }
      notReadyItems.forEach((comp) => {
        notReadyComponentCount += 1;
        notReadyQtyPcs += comp.qtyPrs;
      });
    }
  }

  if (orders.length === 0) {
    throw new Error(
      'Tidak ada baris PO valid pada sheet LPD ALL (pastikan kolom "PO No" terisi mulai baris ke-3).'
    );
  }

  const validationIssues: ValidationIssue[] = [];
  if (duplicateSoCount > 0) {
    validationIssues.push({ level: 'error', message: `${duplicateSoCount} SO duplikat di Tracking Report` });
  }
  if (missingPoddCount > 0) {
    validationIssues.push({ level: 'warning', message: `${missingPoddCount} baris tanpa tanggal PO Delivery Date (PODD)` });
  }
  if (cancelSos.size > 0) {
    validationIssues.push({
      level: 'info',
      message: `${cancelSos.size} SO di sheet CANCEL&RE-ROUTE (${cancelledExcluded} dikeluarkan dari daftar belum print)`,
    });
  }

  return {
    orders,
    summary: {
      totalRows: orders.length,
      lines: orders.length,
      qtyTotal: totalOrderQtyPrs,
      distinctPo: distinctPoSet.size,
      cancelledExcluded,
      totalOrderQtyPrs,
      urgentCount,
      urgentPrs,
      csBlockedCount,
      csBlockedPrs,
      notReadyComponentCount,
      notReadyQtyPcs,
      onTimePoddPct: Math.round((onTimeRows / orders.length) * 100),
      groupQueues: { ...pendingByGroup.P },
      pendingByGroup,
      sheetName,
    },
    validationIssues,
  };
}

export function parseTrackingBuffer(
  buffer: ArrayBuffer | Uint8Array,
  options: TrackingParseOptions = {}
): ParsedTrackingResult {
  const workbook = readWorkbookFromBuffer(buffer);
  return parseTrackingWorkbook(workbook, options);
}

export function parseTrackingText(
  text: string,
  options: TrackingParseOptions = {}
): ParsedTrackingResult {
  const cleaned = text.replace(/^\uFEFF/, '');
  const workbook = XLSX.read(cleaned, { type: 'string', raw: true });
  return parseTrackingWorkbook(workbook, options);
}

export async function parseTrackingFile(
  file: File,
  options: TrackingParseOptions = {}
): Promise<ParsedTrackingResult> {
  const buffer = await file.arrayBuffer();
  return parseTrackingBuffer(buffer, options);
}

// ======================================================= 2. DAILY OUTPUT (Summary Output Status)
function parseMinutesText(txt: unknown): number {
  const s = cleanCellText(txt).toLowerCase();
  if (!s) return 0;
  const h = s.match(/(\d+(?:\.\d+)?)\s*h/);
  const m = s.match(/(\d+)\s*min/);
  return Math.round((h ? Number(h[1]) * 60 : 0) + (m ? Number(m[1]) : 0));
}

function inferMatrixLabelItemGroup(labelItem: string, sectionHint: string): PrinterGroupId {
  const txt = `${labelItem}`.toLowerCase();
  if (
    txt.includes('rfid') ||
    txt.includes('hsd2erf') ||
    txt.includes('samhtprf') ||
    txt.includes('samhtsrf')
  ) {
    return 'RFID';
  }
  if (
    sectionHint === 'PAXAR' ||
    txt.includes('atll') ||
    txt.includes('atls') ||
    txt.includes('paxar') ||
    txt.includes('taffeta')
  ) {
    return 'Snap 500';
  }
  if (
    txt.includes('chandean') ||
    txt.includes('chlcfw') ||
    txt.includes('chlhsd2') ||
    txt.includes('chtisrael') ||
    txt.includes('chtkinft') ||
    txt.includes('cvpricet') ||
    /\bhsd2\b/.test(txt) ||
    txt.includes('hsd2e,') ||
    txt.includes('hsd2kr') ||
    txt.includes('satin')
  ) {
    return 'Snap 700';
  }
  return 'ADTP';
}

function parseDailyMatrixSheet(
  sheet: XLSX.WorkSheet,
  header: NonNullable<ReturnType<typeof sheetContainsDailyMatrixHeaders>>,
  pics: PicOperator[],
  referenceYear?: number
): ParsedDailyOutputResult {
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: '', raw: true });
  const headerRow = rows[header.headerRowIdx] ?? [];
  const resolvedYear = referenceYear ?? new Date().getFullYear();

  const dateColumns = header.dateCols.map((dc) => {
    const parsed = parseExcelOrStringDate(headerRow[dc.colIdx], resolvedYear);
    return { colIdx: dc.colIdx, isoDate: parsed.iso ?? dc.isoDate };
  });

  if (new Set(dateColumns.map(d=>d.isoDate)).size !== dateColumns.length)
    throw Error('Kolom tanggal output duplikat. Periksa header laporan.');
  const existingPicByName = new Map<string, PicOperator>();
  pics.forEach((p) => existingPicByName.set(p.name.toLowerCase(), p));

  const picOutputTotals = new Map<string, Partial<Record<PrinterGroupId, number>>>();
  const picDisplayNameBySlug = new Map<string, string>();
  const getPicId = (rawName: string): string => {
    const existing = existingPicByName.get(rawName.toLowerCase());
    if (existing) return existing.id;
    const slug = rawName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '');
    const id = `pic-matrix-${slug || 'op'}`;
    picDisplayNameBySlug.set(id, rawName);
    return id;
  };

  const dayMap = new Map<
    string,
    {
      output: number;
      byGroup: Record<PrinterGroupId, number>;
      byPic: Record<string, number>;
      notes: Set<string>;
      lossByGroup: Partial<Record<PrinterGroupId, string>>;
      lossByPic: Record<string, string>;
      hasActivity: boolean;
    }
  >();

  const ensureDay = (isoDate: string) => {
    let day = dayMap.get(isoDate);
    if (!day) {
      day = {
        output: 0,
        byGroup: { ADTP: 0, 'Snap 700': 0, 'Snap 500': 0, RFID: 0 },
        byPic: {},
        notes: new Set(),
        lossByGroup: {},
        lossByPic: {},
        hasActivity: false,
      };
      dayMap.set(isoDate, day);
    }
    return day;
  };

  let currentName = '';
  let currentLabelItem = '';
  let currentSection = '';
  let lastGroupByPic = new Map<string, PrinterGroupId>();
  let processedRows = 0;

  const rawUnitMap = new Map<string, { isoDate: string; grp: PrinterGroupId; picId: string; rawSum: number }>();

  for (let r = header.headerRowIdx + 1; r < rows.length; r++) {
    const row = rows[r] ?? [];
    const rawName = cleanCellText(row[header.nameCol]);
    const rawItem = cleanCellText(row[header.itemCol]);
    const rawQtyMetric = cleanCellText(row[header.qtyCol]);
    const itemLower = rawItem.toLowerCase();
    const nameLower = rawName.toLowerCase();
    const metricLower = rawQtyMetric.toLowerCase();

    // Stop at monthly summary table footer so totals are never double-counted
    if (itemLower.includes('monthly total qty') || nameLower.includes('monthly total qty')) {
      break;
    }

    // Section separators (e.g. "Shipping mark & Packing plan")
    if (nameLower.includes('shipping mark') && nameLower.includes('packing plan')) {
      currentName = '';
      currentLabelItem = '';
      continue;
    }

    if (rawName) {
      currentName = rawName;
      currentLabelItem = '';
    }
    if (rawItem) {
      currentLabelItem = rawItem;
      const upperItem = rawItem.toUpperCase();
      if (upperItem === 'PAXAR') currentSection = 'PAXAR';
      else if (upperItem === 'AVERYIPPS') currentSection = 'AVERYIPPS';
      else if (upperItem.includes('SHIPPING MARK')) currentSection = 'SHIPPING';
    }

    if (!currentName || !metricLower) continue;

    // Skip coordinator demand rows, totals, and PO-count packing plan rows
    if (
      metricLower.includes('ila send') ||
      metricLower.includes('total printing') ||
      metricLower.includes('released to production') ||
      metricLower.includes('stock qty') ||
      metricLower === 'po qty (po)' ||
      currentLabelItem.toLowerCase() === 'packing plan'
    ) {
      continue;
    }

    const isPrintedMetric = metricLower.startsWith('printed qty');
    const isReasonMetric = metricLower === 'reason' || metricLower.startsWith('reason');
    if (!isPrintedMetric && !isReasonMetric) continue;

    processedRows += 1;
    const picId = getPicId(currentName);
    const grp = isPrintedMetric
      ? inferMatrixLabelItemGroup(currentLabelItem, currentSection)
      : lastGroupByPic.get(picId) ?? inferMatrixLabelItemGroup(currentLabelItem, currentSection);
    if (isPrintedMetric) {
      lastGroupByPic.set(picId, grp);
    }

    for (const dc of dateColumns) {
      const cell = row[dc.colIdx];
      if (isPrintedMetric) {
        const rawNum = parseOptionalNumber(cell);
        if (rawNum === null || rawNum < 0) continue;
        const unitKey = `${dc.isoDate}|${grp}|${picId}`;
        const prev = rawUnitMap.get(unitKey);
        if (prev) {
          prev.rawSum += rawNum;
        } else {
          rawUnitMap.set(unitKey, { isoDate: dc.isoDate, grp, picId, rawSum: rawNum });
        }
      } else if (isReasonMetric) {
        const reasonText = cleanCellText(cell);
        if (!reasonText) continue;
        const day = ensureDay(dc.isoDate);
        day.notes.add(`${currentName}: ${reasonText}`);
        const prevPicReason = day.lossByPic[picId];
        day.lossByPic[picId] = prevPicReason ? `${prevPicReason}; ${reasonText}` : reasonText;
        if (!day.lossByGroup[grp]) {
          day.lossByGroup[grp] = `${currentName}: ${reasonText}`;
        }
      }
    }
  }

  for (const item of rawUnitMap.values()) {
    // Snap 500 (PAXAR / ATLL / ATLS) Printed Qty is reported in pcs -> divide by 2 once per (date, pic)
    const qtyPrs = item.grp === 'Snap 500' ? Math.round(item.rawSum / 2) : Math.round(item.rawSum);
    const day = ensureDay(item.isoDate);
    day.output += qtyPrs;
    day.byGroup[item.grp] += qtyPrs;
    day.byPic[item.picId] = (day.byPic[item.picId] ?? 0) + qtyPrs;
    day.hasActivity = true;

    const totals = picOutputTotals.get(item.picId) ?? {};
    totals[item.grp] = (totals[item.grp] ?? 0) + qtyPrs;
    picOutputTotals.set(item.picId, totals);
  }

  const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jakarta'}).format(new Date());
  const dailyOutputs: DailyOutputRecord[] = [...dayMap.entries()]
    .filter(([date,d]) => d.hasActivity && (d.output>0 || date<=today))
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([isoDate, d]) => ({
      isoDate,
      dateLabel: formatShortDateId(isoDate),
      outputPrs: d.output,
      targetPrs: 275000,
      downtimeMinutes: 0,
      note: [...d.notes].slice(0, 3).join(' · ') || 'Operasi normal',
      byGroup: d.byGroup,
      byPic: d.byPic,
      lossReasonsByGroup: d.lossByGroup,
      lossReasonsByPic: d.lossByPic,
    }));

  if (dailyOutputs.length === 0) {
    throw new Error('Tidak ada nilai "Printed Qty (pcs)" yang valid pada tabel Daily Output.');
  }

  const latestDay = dailyOutputs[dailyOutputs.length - 1];
  const detectedPics: PicOperator[] = [...picOutputTotals.entries()].map(([picId, totals]) => {
    const existing = pics.find((p) => p.id === picId);
    let primaryGroup: PrinterGroupId = existing?.primaryGroup ?? 'ADTP';
    let bestQty = -1;
    for (const [grp, qty] of Object.entries(totals) as Array<[PrinterGroupId, number]>) {
      if (qty > bestQty) {
        bestQty = qty;
        primaryGroup = grp;
      }
    }
    const defaultCap =
      primaryGroup === 'Snap 500'
        ? 27500
        : primaryGroup === 'Snap 700'
        ? 36000
        : primaryGroup === 'RFID'
        ? 34500
        : 35000;
    const todayOut = latestDay.byPic?.[picId] ?? 0;
    const dailyTargetPrs = existing?.dailyTargetPrs ?? defaultCap;

    return {
      id: picId,
      name: existing?.name ?? picDisplayNameBySlug.get(picId) ?? picId,
      shift: existing?.shift ?? 'Shift 1 (07:00–15:00)',
      primaryGroup,
      machineCode:
        existing?.machineCode ??
        (primaryGroup === 'Snap 500'
          ? 'PAXAR Snap 500'
          : primaryGroup === 'RFID'
          ? 'AVERYIPPS RFID'
          : primaryGroup === 'Snap 700'
          ? 'AVERYIPPS Snap 700'
          : 'AVERYIPPS ADTP'),
      dailyTargetPrs,
      todayOutputPrs: todayOut,
      efficiencyPct: Math.min(130, Math.round((todayOut / Math.max(1, dailyTargetPrs)) * 100)),
    };
  });

  return {
    dailyOutputs,
    latestDateLabel: latestDay.dateLabel,
    rowCount: processedRows,
    validationIssues: [
      {
        level: 'info',
        message: `Format Daily Output Matriks (${detectedPics.length} PIC, ${dailyOutputs.length} hari aktif, konversi Snap 500 pcs/2 ke prs).`,
      },
    ],
    detectedPics,
  };
}

// Summary uses one daily total per printer/operator, not separate print transactions.
// Repeated blocks with different totals are never summed. Correct the date only
// when an independent dated monthly matrix uniquely verifies each block.
function reconcileSummaryDates(
  workbook: XLSX.WorkBook,
  rows: Record<string, unknown>[],
  pics: PicOperator[],
  referenceYear?: number,
) {
  type Block = { date: string; rows: Record<string, unknown>[]; output?: Record<string, unknown> };
  const blocks: Block[] = [];
  let block: Block | undefined;
  const dateColumn = Object.keys(rows[0]).find(k => normalizeHeader(k) === 'date')!;
  const remarkColumn = Object.keys(rows[0]).find(k => normalizeHeader(k) === 'remark')!;
  const quantityCells = (row: Record<string, unknown>) => Object.entries(row).filter(([key]) =>
    /^(.+?)\s*\(([^)]+)\)\s*$/.test(key)).map(([key, value]) => {
      const match = key.match(/^(.+?)\s*\(([^)]+)\)\s*$/)!;
      const raw = parseOptionalNumber(value);
      return { key, name: match[2].trim().toLowerCase(), raw,
        prs: raw === null ? null : Math.round(raw / (inferPrinterGroup(match[1]) === 'Snap 500' ? 2 : 1)) };
    });
  for (const row of rows) {
    const date = parseExcelOrStringDate(row[dateColumn], referenceYear).iso;
    if (!date) continue;
    const remark = cleanCellText(row[remarkColumn]).toLowerCase();
    if (!block || block.date !== date || (block.output && (remark === 'wh' || remark === 'output'))) {
      block = {date, rows: []};
      blocks.push(block);
    }
    block.rows.push(row);
    if (remark === 'output') block.output = row;
  }
  const issues: ValidationIssue[] = [];
  const byDate = new Map<string, Block[]>();
  for (const b of blocks) if (b.output) byDate.set(b.date, [...(byDate.get(b.date) ?? []), b]);
  const occupied = new Set(byDate.keys());
  const referenceCache = new Map<string, { date: string; byName: Map<string, number>; sheet: string }[]>();
  const references = (month: string) => {
    if (referenceCache.has(month)) return referenceCache.get(month)!;
    const values: { date: string; byName: Map<string, number>; sheet: string }[] = [];
    for (const sheet of workbook.SheetNames) {
      const ws = workbook.Sheets[sheet];
      const header = ws && sheetContainsDailyMatrixHeaders(ws);
      if (!header) continue;
      try {
        const parsed = parseDailyMatrixSheet(ws, header, pics, Number(month.slice(0,4)));
        const names = new Map(parsed.detectedPics?.map(p => [p.id, p.name.trim().toLowerCase()]));
        for (const d of parsed.dailyOutputs) {
          if (!d.isoDate.startsWith(month)) continue;
          values.push({date: d.isoDate, sheet, byName: new Map(Object.entries(d.byPic ?? {})
            .filter(([id]) => names.has(id)).map(([id, value]) => [names.get(id)!, value]))});
        }
      } catch { /* A malformed matrix is not evidence for a correction. */ }
    }
    referenceCache.set(month, values);
    return values;
  };
  for (const [date, repeated] of byDate) {
    if (repeated.length < 2) continue;
    const seen = new Map<string, number>();
    let conflict = false;
    for (const b of repeated) for (const cell of quantityCells(b.output!)) {
      if (cell.raw === null) continue;
      if (seen.has(cell.key) && seen.get(cell.key) !== cell.raw) conflict = true;
      seen.set(cell.key, cell.raw);
    }
    if (!conflict) {
      issues.push({level:'info', message: 'Output identik atau kolom pelengkap pada '+date+' digabung tanpa menghitung dua kali.'});
      continue;
    }
    const candidates = references(date.slice(0,7)).filter(r =>
      (r.date === date || !occupied.has(r.date)) && Math.abs(Date.parse(r.date) - Date.parse(date)) <= 7*86400000);
    const matches = repeated.map(b => {
      const entries = quantityCells(b.output!).filter(c => c.prs !== null);
      const matches = candidates.filter(r => {
        const comparable = entries.filter(c => r.byName.has(c.name));
        return comparable.filter(c => c.prs! > 0).length >= 3 &&
          comparable.every(c => r.byName.get(c.name) === c.prs);
      });
      // Multiple copies of the very same dated evidence are harmless.
      return [...new Map(matches.map(r => [r.date,r])).values()];
    });
    if (matches.some(m => m.length !== 1) ||
        new Set(matches.map(m => m[0].date)).size !== repeated.length ||
        !matches.some(m => m[0].date === date)) {
      throw Error('Output berbeda pada tanggal '+date+'. Tanggal blok tidak dapat diverifikasi dari sheet bulanan. Periksa tanggal sumber; sistem tidak akan menjumlahkan atau menimpa data yang ambigu.');
    }
    repeated.forEach((b,i) => {
      const match = matches[i][0];
      if (match.date === date) return;
      b.date = match.date;
      b.rows = b.rows.map(row => ({...row, [dateColumn]:match.date}));
      occupied.add(match.date);
      issues.push({level:'warning', message:'Tanggal duplikat '+date+' dikoreksi menjadi '+match.date+' berdasarkan kecocokan output PIC pada sheet '+match.sheet+'.'});
    });
  }
  return {rows: blocks.flatMap(b => b.rows), issues};
}

export function parseDailyOutputWorkbook(
  workbook: XLSX.WorkBook,
  pics: PicOperator[],
  referenceYear?: number
): ParsedDailyOutputResult {
  const sheetName =
    findSheetName(workbook.SheetNames, 'summary output status') ??
    workbook.SheetNames.find((n) => normalizeHeader(n).includes('summary output status'));

  if (!sheetName) {
    for (const candidateName of workbook.SheetNames) {
      const sheet = workbook.Sheets[candidateName];
      const matrixHeader = sheet ? sheetContainsDailyMatrixHeaders(sheet) : null;
      if (matrixHeader) {
        return parseDailyMatrixSheet(sheet, matrixHeader, pics, referenceYear);
      }
    }
    throw new Error('Sheet "Summary Output Status" atau tabel Daily Output (Name, Label item, Qty, tanggal) tidak ditemukan.');
  }

  const sheet = workbook.Sheets[sheetName];
  const sourceRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '', raw: true });
  if (sourceRows.length === 0) {
    throw new Error('Data pada sheet "Summary Output Status" kosong.');
  }

  const firstKeys = Object.keys(sourceRows[0] ?? {}).map(normalizeHeader);
  if (!firstKeys.includes('date')) {
    throw new Error('Kolom wajib "Date" tidak ditemukan pada sheet "Summary Output Status".');
  }
  if (!firstKeys.includes('remark')) {
    throw new Error('Kolom wajib "Remark" tidak ditemukan pada sheet "Summary Output Status".');
  }

  const {rows, issues} = reconcileSummaryDates(workbook, sourceRows, pics, referenceYear);
  const picIdByName = new Map<string, string>();
  pics.forEach((p) => picIdByName.set(p.name.toLowerCase(), p.id));

  // Section 8: Unique per (date, pic) upsert + ignore empty output cells
  const uniqueEntries = new Map<
    string,
    {
      isoDate: string;
      grp: PrinterGroupId;
      picKey: string;
      output?: number;
      rawOutput?: number;
      target?: number;
      downtime?: number;
      reasonLoss?: string;
    }
  >();

  for (const row of rows) {
    const dateKey = Object.keys(row).find((k) => normalizeHeader(k) === 'date') ?? 'Date';
    const remarkKey = Object.keys(row).find((k) => normalizeHeader(k) === 'remark') ?? 'Remark';

    const dateVal = parseExcelOrStringDate(row[dateKey]);
    if (!dateVal.iso) continue;
    const remark = cleanCellText(row[remarkKey]).toLowerCase();
    if (!remark) continue;

    for (const [colKey, cellVal] of Object.entries(row)) {
      const colNorm = normalizeHeader(colKey);
      if (colNorm === 'date' || colNorm === 'remark' || colNorm.startsWith('__empty')) continue;

      const match = colKey.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
      const printerName = match ? match[1].trim() : colKey.trim();
      const picName = match ? match[2].trim() : printerName;
      const grp = inferPrinterGroup(printerName);
      const picKey = picIdByName.get(picName.toLowerCase()) ?? picName;
      const upsertKey = `${dateVal.iso}|${printerName.toLowerCase()}|${picName.toLowerCase()}`;

      let entry = uniqueEntries.get(upsertKey);
      if (!entry) {
        entry = { isoDate: dateVal.iso, grp, picKey };
        uniqueEntries.set(upsertKey, entry);
      }

      if (remark === 'output') {
        const rawNum = parseOptionalNumber(cellVal);
        if (rawNum === null) continue; // Section 8: Ignore empty output cells
        // Section 7: Snap 500 output is reported in pcs -> divide by 2 to prs
        if (entry.rawOutput !== undefined && entry.rawOutput !== rawNum) throw Error('Output berbeda tanggal '+dateVal.iso+' untuk '+colKey+'. Periksa laporan sumber.');
        if (rawNum < 0) throw Error('Output negatif tanggal '+dateVal.iso+' untuk '+colKey);
        entry.rawOutput = rawNum;
        entry.output = grp === 'Snap 500' ? Math.round(rawNum / 2) : Math.round(rawNum);
      } else if (remark === 'target') {
        const rawNum = parseOptionalNumber(cellVal);
        if (rawNum === null) continue;
        entry.target = grp === 'Snap 500' ? Math.round(rawNum / 2) : Math.round(rawNum);
      } else if (remark === 'reason loss') {
        const txt = cleanCellText(cellVal);
        if (txt && !entry.reasonLoss?.split('; ').includes(txt)) entry.reasonLoss = [entry.reasonLoss,txt].filter(Boolean).join('; ');
      } else if (remark === 'reason-hour') {
        if (cleanCellText(cellVal)) entry.downtime = parseMinutesText(cellVal);
      }
    }
  }

  const byIsoDate = new Map<
    string,
    {
      output: number;
      target: number;
      downtime: number;
      notes: Set<string>;
      byGroup: Record<PrinterGroupId, number>;
      byPic: Record<string, number>;
      lossByGroup: Partial<Record<PrinterGroupId, string>>;
      lossByPic: Record<string, string>;
    }
  >();

  for (const entry of uniqueEntries.values()) {
    if (entry.output === undefined && entry.target === undefined && !entry.reasonLoss && !entry.downtime) {
      continue;
    }
    let day = byIsoDate.get(entry.isoDate);
    if (!day) {
      day = {
        output: 0,
        target: 0,
        downtime: 0,
        notes: new Set(),
        byGroup: { ADTP: 0, 'Snap 700': 0, 'Snap 500': 0, RFID: 0 },
        byPic: {},
        lossByGroup: {},
        lossByPic: {},
      };
      byIsoDate.set(entry.isoDate, day);
    }

    if (entry.output !== undefined) {
      day.output += entry.output;
      day.byGroup[entry.grp] += entry.output;
      day.byPic[entry.picKey] = (day.byPic[entry.picKey] ?? 0) + entry.output;
    }
    if (entry.target !== undefined) {
      day.target += entry.target;
    }
    if (entry.downtime !== undefined) {
      day.downtime += entry.downtime;
    }
    if (entry.reasonLoss) {
      day.notes.add(entry.reasonLoss);
      if (!day.lossByGroup[entry.grp]) day.lossByGroup[entry.grp] = entry.reasonLoss;
      day.lossByPic[entry.picKey] = entry.reasonLoss;
    }
  }

  const reported = new Set([...uniqueEntries.values()].filter(x=>x.output!==undefined).map(x=>x.isoDate));
  const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Jakarta'}).format(new Date());
  const dailyOutputs: DailyOutputRecord[] = [...byIsoDate.entries()]
    .filter(([date,d]) => reported.has(date) && (d.output>0 || date<=today))
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([isoDate, d]) => ({
      isoDate,
      dateLabel: formatShortDateId(isoDate),
      outputPrs: d.output,
      targetPrs: d.target || 275000,
      downtimeMinutes: d.downtime,
      note: [...d.notes].join('; ') || 'Operasi normal',
      byGroup: d.byGroup,
      byPic: d.byPic,
      lossReasonsByGroup: d.lossByGroup,
      lossReasonsByPic: d.lossByPic,
    }));

  if (dailyOutputs.length === 0) {
    throw new Error('Tidak ada baris output valid pada sheet "Summary Output Status".');
  }

  return {
    dailyOutputs,
    latestDateLabel: dailyOutputs[dailyOutputs.length - 1].dateLabel,
    rowCount: sourceRows.length,
    validationIssues: issues,
  };
}

export function parseDailyOutputBuffer(
  buffer: ArrayBuffer | Uint8Array,
  pics: PicOperator[],
  referenceYear?: number
): ParsedDailyOutputResult {
  const workbook = readWorkbookFromBuffer(buffer);
  return parseDailyOutputWorkbook(workbook, pics, referenceYear);
}

export function parseDailyOutputText(
  text: string,
  pics: PicOperator[],
  referenceYear?: number
): ParsedDailyOutputResult {
  const cleaned = text.replace(/^\uFEFF/, '');
  const workbook = XLSX.read(cleaned, { type: 'string', raw: true });
  return parseDailyOutputWorkbook(workbook, pics, referenceYear);
}

export async function parseDailyOutputExcel(
  file: File,
  pics: PicOperator[]
): Promise<ParsedDailyOutputResult> {
  const buffer = await file.arrayBuffer();
  return parseDailyOutputBuffer(buffer, pics);
}

// ===================================================== 3. PRINTER & MATERIAL REPORT
export function parsePrinterMaterialBuffer(
  buffer: ArrayBuffer | Uint8Array,
  postReportOutputByGroup: Partial<Record<PrinterGroupId, number>> = {}
): ParsedPrinterMaterialResult {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  const issues: ValidationIssue[] = [];

  const materialSheetName =
    findSheetName(workbook.SheetNames, 'material stock') ??
    workbook.SheetNames.find((n) => normalizeHeader(n).includes('material stock'));
  const printerSheetName =
    findSheetName(workbook.SheetNames, 'printer inhouse') ??
    workbook.SheetNames.find((n) => normalizeHeader(n).includes('printer inhouse'));

  if (!materialSheetName && !printerSheetName) {
    throw new Error('Sheet "Material Stock" atau "Printer Inhouse" tidak ditemukan.');
  }

  const materials: MaterialStock[] = [];
  if (materialSheetName) {
    const msRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[materialSheetName], {
      defval: '',
      raw: true,
    });
    if (msRows.length > 0) {
      const colsNorm = Object.keys(msRows[0]).map(normalizeHeader);
      const missingMsCols: string[] = [];
      if (!colsNorm.includes('material stock')) missingMsCols.push('Material Stock');
      if (!colsNorm.includes('actual stock')) missingMsCols.push('Actual Stock');
      if (!colsNorm.includes('for printer')) missingMsCols.push('For Printer');
      if (missingMsCols.length > 0) {
        throw new Error(
          `Kolom wajib tidak ditemukan pada sheet "Material Stock": ${missingMsCols.join(', ')}.`
        );
      }
    }

    const pickCol = (row: Record<string, unknown>, target: string): unknown => {
      const key = Object.keys(row).find((k) => normalizeHeader(k) === target);
      return key ? row[key] : '';
    };

    let unmapped = 0;
    let kitMismatch = 0;
    const rawMats: Array<{
      code: string;
      name: string;
      grp: PrinterGroupId | 'Semua';
      stockQty: number;
      notPrinted: number;
    }> = [];

    for (const r of msRows) {
      const code = cleanIdText(pickCol(r, 'material stock'));
      if (!code) continue;
      const name = cleanCellText(pickCol(r, 'material name')) || code;
      const forPr = normalizeHeader(pickCol(r, 'for printer'));

      // Section 9 mapping: Snap 500, Snap 700, Snap 700 RFID -> RFID, ADTP 1 -> ADTP
      let grp: PrinterGroupId | 'Semua' = 'ADTP';
      if (forPr.includes('snap 700 rfid') || forPr.includes('rfid')) grp = 'RFID';
      else if (forPr.includes('snap 700')) grp = 'Snap 700';
      else if (forPr.includes('snap 500')) grp = 'Snap 500';
      else if (forPr.includes('adtp')) grp = 'ADTP';
      else {
        grp = 'Semua';
        unmapped += 1;
      }

      const kit = parseOptionalNumber(pickCol(r, 'kit')) ?? 0;
      const qtyPerKit = parseOptionalNumber(pickCol(r, 'qty (prs)/kit')) ?? 0;
      const stockQty = parseOptionalNumber(pickCol(r, 'actual stock'));
      if(stockQty===null||stockQty<0) throw Error('Actual Stock kosong atau tidak valid untuk '+code+'. Gunakan 0 untuk stok habis.');
      const notPrinted = parseNumber(pickCol(r, 'qty not printed (actual orders prs)'));
      if (kit > 0 && qtyPerKit > 0 && Math.abs(kit * qtyPerKit - stockQty) > 1) {
        kitMismatch += 1;
      }

      rawMats.push({ code, name, grp, stockQty, notPrinted });
    }

    // Section 9: current stock = report stock - post-report output split proportionally by Qty Not printed
    const groupNotPrintedTotal: Partial<Record<PrinterGroupId, number>> = {};
    for (const m of rawMats) {
      if (m.grp !== 'Semua') {
        groupNotPrintedTotal[m.grp] = (groupNotPrintedTotal[m.grp] ?? 0) + m.notPrinted;
      }
    }

    for (const m of rawMats) {
      let adjustedStock = m.stockQty;
      if (m.grp !== 'Semua') {
        const postOut = postReportOutputByGroup[m.grp] ?? 0;
        const grpTotalNotPrinted = groupNotPrintedTotal[m.grp] ?? 0;
        if (postOut > 0 && grpTotalNotPrinted > 0 && m.notPrinted > 0) {
          adjustedStock = Math.max(0, Math.round(m.stockQty - postOut * (m.notPrinted / grpTotalNotPrinted)));
        }
      }

      const dailyBurn = Math.max(1, Math.round(m.notPrinted / 14) || 1000);
      materials.push({
        code: m.code,
        name: m.name,
        category:
          m.grp === 'RFID'
            ? 'RFID Inlay'
            : m.grp === 'Snap 700' || m.grp === 'Snap 500'
            ? 'Woven & Satin'
            : 'Ribbon',
        printerGroup: m.grp,
        stockQty: adjustedStock,
        unit: 'prs',
        dailyBurn,
        daysRemaining: Number((adjustedStock / dailyBurn).toFixed(1)),
        restockRequested: false,
      });
    }

    if (unmapped > 0) issues.push({ level: 'warning', message: `${unmapped} material belum terpetakan ke grup printer` });
    if (kitMismatch > 0) issues.push({ level: 'warning', message: `${kitMismatch} baris Material Stock: Kit x Qty/Kit != Actual Stock` });
  }

  const pics: PicOperator[] = [];
  const groupCapacities: Partial<Record<PrinterGroupId, { active: number; total: number; dailyCapacityPrs: number }>> = {};

  if (printerSheetName) {
    const prRows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[printerSheetName], {
      header: 1,
      defval: '',
      raw: true,
    });
    const prHeader = (prRows[0] ?? []).map(normalizeHeader);
    const findPrCol = (candidates: string[], fallbackIdx: number): number => {
      for (const cand of candidates) {
        const idx = prHeader.findIndex((h) => h === cand || h.includes(cand));
        if (idx !== -1) return idx;
      }
      return fallbackIdx;
    };
    const colPrinter = findPrCol(['printer', 'nama printer', 'machine'], 0);
    const colPic = findPrCol(['pic', 'operator'], 1);
    const colCap = findPrCol(['capacity', 'kapasitas', 'target'], 3);
    const colUnit = findPrCol(['unit', 'satuan'], 4);

    for (let i = 1; i < prRows.length; i++) {
      const row = prRows[i] ?? [];
      const printer = cleanCellText(row[colPrinter]);
      if (!printer) continue;
      const pic = cleanCellText(row[colPic]) || `Operator ${i}`;
      const grp = inferPrinterGroup(printer);
      const rawCap = parseNumber(row[colCap]) || (grp === 'Snap 500' ? 55000 : 40000);
      const unitText = cleanCellText(row[colUnit]).toLowerCase();
      // Section 7: Snap 500 capacity is in pcs -> prs (/2)
      const capPrs =
        grp === 'Snap 500' && (unitText.includes('pcs') || rawCap >= 45000)
          ? Math.round(rawCap / 2)
          : rawCap;

      pics.push({
        id: `pic-${pics.length + 1}`,
        name: pic,
        shift: 'Shift 1 (07:00–15:00)',
        primaryGroup: grp,
        machineCode: printer,
        dailyTargetPrs: capPrs,
        todayOutputPrs: 0,
        efficiencyPct: 100,
      });

      const prev = groupCapacities[grp] ?? { active: 0, total: 0, dailyCapacityPrs: 0 };
      groupCapacities[grp] = {
        active: prev.active + 1,
        total: prev.total + 1,
        dailyCapacityPrs: prev.dailyCapacityPrs + capPrs,
      };
    }
  }

  const sheet=workbook.SheetNames.find(n=>normalizeHeader(n).replace(/\s/g,'').includes('sparepart'));
  let spares: ParsedPrinterMaterialResult['spares'];
  if(sheet){
    const rows=XLSX.utils.sheet_to_json<Record<string,unknown>>(workbook.Sheets[sheet],{defval:''});
    const key=(r:Record<string,unknown>,names:string[])=>r[Object.keys(r).find(k=>names.includes(normalizeHeader(k)))??''];
    const items=rows.flatMap(r=>{
      const name=cleanCellText(key(r,['spare part','spare parts','part name','name']));
      const code=cleanIdText(key(r,['item code','part code','code','material code']))||name;
      if(!code||/^total$/i.test(code))return [];
      const stockQty=parseOptionalNumber(key(r,['actual stock','stock qty','stock','qty','quantity']));
      if(stockQty===null||stockQty<0)throw Error('Periksa jumlah spare part '+code);
      return [{code,name:name||code,stockQty,unit:cleanCellText(key(r,['unit','uom','satuan']))||'pcs'}];
    });
    if(items.length) spares=items;
    else issues.push({level:'warning',message:'Spare Part tidak terbaca. Stok spare part sebelumnya dipertahankan.'});
  } else issues.push({level:'info',message:'Tanpa sheet Spare Part. Stok spare part sebelumnya dipertahankan.'});
  return { materials, spares, pics, groupCapacities, validationIssues: issues };
}

export async function parsePrinterMaterialExcel(
  file: File
): Promise<ParsedPrinterMaterialResult> {
  const buffer = await file.arrayBuffer();
  return parsePrinterMaterialBuffer(buffer);
}

// ===================================================== 4. FIFO SCHEDULING (Section 7)
function isWorkingDay(isoDate: string, holidays: Set<string>): boolean {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dow = dt.getUTCDay(); // 0=Sun, 6=Sat
  return dow >= 1 && dow <= 5 && !holidays.has(isoDate);
}

export function addWorkingDays(
  isoDate: string,
  workingDays: number,
  holidays: Set<string> = new Set()
): string {
  let curr = isoDate;
  let remaining = workingDays;
  const step = workingDays >= 0 ? 1 : -1;
  while (remaining !== 0) {
    curr = addDaysIso(curr, step);
    if (isWorkingDay(curr, holidays)) {
      remaining -= step;
    }
  }
  return curr;
}

export function schedulePendingQueue(
  orders: TrackingOrder[],
  trackingDateIso: string,
  dailyOutputs: DailyOutputRecord[],
  groupCapacities: Partial<Record<PrinterGroupId, number>> = {},
  options: { holidays?: Set<string>; bufferWorkingDays?: number; todayIso?: string } = {}
): ScheduledQueueBatch[] {
  const holidays = options.holidays ?? new Set<string>();
  const buffer = options.bufferWorkingDays ?? 2;
  const todayIso = options.todayIso ?? trackingDateIso;

  // Group P components by (printerGroup, category, itemCode, priorityDate)
  const batchMap = new Map<
    string,
    {
      printerGroup: PrinterGroupId;
      category: LabelCategoryKey;
      itemCode: string;
      priorityDate: string;
      qtyPrs: number;
    }
  >();

  for (const ord of orders) {
    if (ord.status === 'Selesai') continue;
    const effectiveDate = ord.priorityDate ?? ord.poddDate;
    for (const comp of ord.labelBreakdown ?? []) {
      const code = comp.parityCode ?? (comp.status === 'Not ready' ? 'P' : 'D');
      if (code !== 'P') continue;
      const key = `${comp.printerGroup}|${comp.category}|${comp.itemCode}|${effectiveDate}`;
      const existing = batchMap.get(key);
      if (existing) {
        existing.qtyPrs += comp.qtyPrs;
      } else {
        batchMap.set(key, {
          printerGroup: comp.printerGroup,
          category: comp.category,
          itemCode: comp.itemCode,
          priorityDate: effectiveDate,
          qtyPrs: comp.qtyPrs,
        });
      }
    }
  }

  // Output strictly after trackingDate reduces queue FIFO per group
  const postTrackingOutput: Record<PrinterGroupId, number> = {
    ADTP: 0,
    'Snap 700': 0,
    'Snap 500': 0,
    RFID: 0,
  };
  for (const day of dailyOutputs) {
    if (day.isoDate > trackingDateIso) {
      postTrackingOutput.ADTP += day.byGroup.ADTP ?? 0;
      postTrackingOutput['Snap 700'] += day.byGroup['Snap 700'] ?? 0;
      postTrackingOutput['Snap 500'] += day.byGroup['Snap 500'] ?? 0;
      postTrackingOutput.RFID += day.byGroup.RFID ?? 0;
    }
  }

  const allBatches = [...batchMap.values()].sort((a, b) => {
    const cmpDate = a.priorityDate.localeCompare(b.priorityDate);
    if (cmpDate !== 0) return cmpDate;
    return b.qtyPrs - a.qtyPrs;
  });

  const groupCredit: Record<PrinterGroupId, number> = { ...postTrackingOutput };
  const groupCursorDate: Record<PrinterGroupId, string> = {
    ADTP: addWorkingDays(trackingDateIso, 1, holidays),
    'Snap 700': addWorkingDays(trackingDateIso, 1, holidays),
    'Snap 500': addWorkingDays(trackingDateIso, 1, holidays),
    RFID: addWorkingDays(trackingDateIso, 1, holidays),
  };
  const groupCursorRemCap: Record<PrinterGroupId, number> = {
    ADTP: groupCapacities.ADTP ?? GROUP_DEFAULT_DAILY_CAPACITY.ADTP,
    'Snap 700': groupCapacities['Snap 700'] ?? GROUP_DEFAULT_DAILY_CAPACITY['Snap 700'],
    'Snap 500': groupCapacities['Snap 500'] ?? GROUP_DEFAULT_DAILY_CAPACITY['Snap 500'],
    RFID: groupCapacities.RFID ?? GROUP_DEFAULT_DAILY_CAPACITY.RFID,
  };

  return allBatches.map((b) => {
    const credit = groupCredit[b.printerGroup];
    const usedCredit = Math.min(credit, b.qtyPrs);
    groupCredit[b.printerGroup] = credit - usedCredit;
    const remainingQtyPrs = b.qtyPrs - usedCredit;

    const mustFinishDate = addWorkingDays(b.priorityDate, -buffer, holidays);
    let finishDate: string | null = null;

    if (remainingQtyPrs > 0) {
      const cap = Math.max(1, groupCapacities[b.printerGroup] ?? GROUP_DEFAULT_DAILY_CAPACITY[b.printerGroup]);
      let rem = remainingQtyPrs;
      while (rem > 0) {
        if (groupCursorRemCap[b.printerGroup] <= 0) {
          groupCursorDate[b.printerGroup] = addWorkingDays(groupCursorDate[b.printerGroup], 1, holidays);
          groupCursorRemCap[b.printerGroup] = cap;
        }
        const consume = Math.min(rem, groupCursorRemCap[b.printerGroup]);
        rem -= consume;
        groupCursorRemCap[b.printerGroup] -= consume;
        finishDate = groupCursorDate[b.printerGroup];
      }
    }

    const daysToPriority = diffIsoDays(b.priorityDate, todayIso);
    let scheduleStatus: ScheduledQueueBatch['scheduleStatus'] = 'Aman';
    if (b.priorityDate < todayIso) scheduleStatus = 'Lewat';
    else if (finishDate && finishDate > mustFinishDate) scheduleStatus = 'Terlambat';
    else if (daysToPriority <= 7) scheduleStatus = 'Mepet';

    return {
      ...b,
      remainingQtyPrs,
      mustFinishDate,
      finishDate,
      scheduleStatus,
    };
  });
}

// ===================================================== 4b. PRIORITY BASIS SWITCH (PODD <-> LPD)
export interface ProjectOrderOptions {
  workdayMode?: boolean;
  holidayIsoSet?: Set<string>;
  referenceIso?: string;
}

export function projectOrderForPriorityBasis(
  order: TrackingOrder,
  basis: PriorityDateBasis,
  options?: ProjectOrderOptions
): TrackingOrder {
  const basePodd = order.rawPoddDate ?? order.poddDate;
  const targetDate = basis === 'lpd' && order.lpdDate ? order.lpdDate : basePodd;

  let daysDelta: number;
  let workingDaysDelta = order.workingDaysDelta;
  let deadlineLabelDate = order.deadlineLabelDate;

  if (options?.workdayMode && isValidIsoDate(targetDate)) {
    const holidays = options.holidayIsoSet ?? new Set<string>();
    const refIso = options.referenceIso ?? order.referenceDateIso ?? getLocalTodayIso();
    workingDaysDelta = countWorkingDaysDiff(targetDate, refIso, holidays);
    daysDelta = workingDaysDelta;
    if (!order.lpdDate && isValidIsoDate(basePodd)) {
      deadlineLabelDate = addWorkDays(basePodd, -7, holidays);
    }
  } else {
    const shift =
      isValidIsoDate(targetDate) && isValidIsoDate(order.poddDate)
        ? diffIsoDays(targetDate, order.poddDate)
        : 0;
    daysDelta = order.daysDelta + shift;
  }

  const urgency: OrderUrgency =
    daysDelta < 0
      ? 'lewat-podd'
      : daysDelta <= 2
      ? 'kritis'
      : daysDelta <= 7
      ? 'mepet'
      : 'aman';

  return {
    ...order,
    poNumber: formatPoNumber10Digits(order.poNumber) || order.poNumber,
    poddDate: basePodd,
    rawPoddDate: basePodd,
    priorityDate: targetDate,
    deadlineLabelDate,
    daysDelta,
    workingDaysDelta,
    urgency,
  };
}

// ===================================================== 5. PYTHON JSON BUNDLE (dashboard_bundle.json)
export async function parsePythonBundleJson(file: File): Promise<PythonDashboardBundle> {
  const text = await file.text();
  const parsed = JSON.parse(text) as PythonDashboardBundle;
  if (!parsed || !Array.isArray(parsed.orders) || parsed.orders.length === 0) {
    throw new Error('File JSON tidak berisi data orders hasil output Python ETL (dashboard_bundle.json).');
  }
  return parsed;
}
