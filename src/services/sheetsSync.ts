import {
  DailyOutputRecord,
  DashboardBaselineAdjustments,
  HolidayEntry,
  LabelBreakdownItem,
  MaterialStock,
  OrderStatus,
  OrderUrgency,
  PicOperator,
  PrinterGroupId,
  PrinterGroupSummary,
  PriorityDateBasis,
  TrackingOrder,
  UploadHistoryItem,
} from '../types';
import { formatPoNumber10Digits } from '../utils/trackingParser';

const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const SHEET_CONFIG_STORAGE_KEY = 'label_print_control_sheet_config_v1';

export const REQUIRED_SHEET_TABS = [
  'Orders',
  'PrinterGroups',
  'DailyOutputs',
  'MaterialStocks',
  'PicOperators',
  'UploadHistory',
  'Settings',
] as const;

export type RequiredSheetTab = (typeof REQUIRED_SHEET_TABS)[number];

export interface SheetConfig {
  spreadsheetId: string;
  spreadsheetTitle: string;
  lastSyncedAt?: string;
}

export interface SheetTabMeta {
  sheetId: number;
  title: string;
  rowCount: number;
  columnCount: number;
}

export interface SpreadsheetMetadata {
  spreadsheetId: string;
  title: string;
  sheetTitles: string[];
  sheets?: SheetTabMeta[];
}

export interface RemoteDashboardState {
  orders: TrackingOrder[];
  printerGroups: PrinterGroupSummary[];
  dailyOutputs: DailyOutputRecord[];
  materials: MaterialStock[];
  pics: PicOperator[];
  uploadHistory: UploadHistoryItem[];
  adjustments: DashboardBaselineAdjustments;
  priorityDateBasis?: PriorityDateBasis;
  holidays?: HolidayEntry[];
}

export class SheetsApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'SheetsApiError';
    this.status = status;
  }
}

export function extractSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch?.[1]) return urlMatch[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

export function loadSavedSheetConfig(): SheetConfig | null {
  try {
    const raw = localStorage.getItem(SHEET_CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SheetConfig>;
    if (!parsed.spreadsheetId) return null;
    return {
      spreadsheetId: String(parsed.spreadsheetId),
      spreadsheetTitle: String(parsed.spreadsheetTitle || 'Spreadsheet Label Print Control'),
      lastSyncedAt: parsed.lastSyncedAt ? String(parsed.lastSyncedAt) : undefined,
    };
  } catch {
    return null;
  }
}

export function saveSheetConfig(config: SheetConfig | null): void {
  try {
    if (!config) {
      localStorage.removeItem(SHEET_CONFIG_STORAGE_KEY);
      return;
    }
    localStorage.setItem(SHEET_CONFIG_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

async function sheetsFetch<T>(url: string, accessToken: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  if (!res.ok) {
    let message = `Google Sheets error (${res.status})`;
    try {
      const payload = (await res.json()) as { error?: { message?: string } };
      if (payload?.error?.message) {
        message = payload.error.message;
      }
    } catch {
      // Fallback to status message
    }
    throw new SheetsApiError(message, res.status);
  }

  return (await res.json()) as T;
}

export async function fetchSpreadsheetMetadata(
  spreadsheetId: string,
  accessToken: string
): Promise<SpreadsheetMetadata> {
  const url = `${SHEETS_API_BASE}/${encodeURIComponent(
    spreadsheetId
  )}?fields=spreadsheetId,properties.title,sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))`;

  const data = await sheetsFetch<{
    spreadsheetId: string;
    properties?: { title?: string };
    sheets?: Array<{
      properties?: {
        sheetId?: number;
        title?: string;
        gridProperties?: { rowCount?: number; columnCount?: number };
      };
    }>;
  }>(url, accessToken);

  const sheetsMeta: SheetTabMeta[] = (data.sheets ?? [])
    .filter((s) => Boolean(s.properties?.title))
    .map((s) => ({
      sheetId: s.properties?.sheetId ?? 0,
      title: String(s.properties?.title),
      rowCount: s.properties?.gridProperties?.rowCount ?? 1000,
      columnCount: s.properties?.gridProperties?.columnCount ?? 26,
    }));

  return {
    spreadsheetId: data.spreadsheetId,
    title: data.properties?.title || 'Google Sheets',
    sheetTitles: sheetsMeta.map((s) => s.title),
    sheets: sheetsMeta,
  };
}

export async function createLabelControlSpreadsheet(
  accessToken: string,
  title = 'Label Print Control - Data Produksi'
): Promise<SpreadsheetMetadata> {
  const data = await sheetsFetch<{
    spreadsheetId: string;
    properties?: { title?: string };
    sheets?: Array<{
      properties?: {
        sheetId?: number;
        title?: string;
        gridProperties?: { rowCount?: number; columnCount?: number };
      };
    }>;
  }>(SHEETS_API_BASE, accessToken, {
    method: 'POST',
    body: JSON.stringify({
      properties: { title },
      sheets: REQUIRED_SHEET_TABS.map((tabTitle) => ({
        properties: {
          title: tabTitle,
          gridProperties: { rowCount: 1000, columnCount: 32 },
        },
      })),
    }),
  });

  const sheetsMeta: SheetTabMeta[] = (data.sheets ?? [])
    .filter((s) => Boolean(s.properties?.title))
    .map((s) => ({
      sheetId: s.properties?.sheetId ?? 0,
      title: String(s.properties?.title),
      rowCount: s.properties?.gridProperties?.rowCount ?? 1000,
      columnCount: s.properties?.gridProperties?.columnCount ?? 32,
    }));

  return {
    spreadsheetId: data.spreadsheetId,
    title: data.properties?.title || title,
    sheetTitles: sheetsMeta.map((s) => s.title),
    sheets: sheetsMeta,
  };
}

async function ensureTabsAndGridCapacity(
  spreadsheetId: string,
  existingSheets: SheetTabMeta[],
  requiredRowsByTab: Partial<Record<RequiredSheetTab, number>>,
  accessToken: string
): Promise<void> {
  const byTitle = new Map(existingSheets.map((s) => [s.title, s]));
  const requests: Array<Record<string, unknown>> = [];
  const MIN_COLS = 32;

  for (const tab of REQUIRED_SHEET_TABS) {
    const minRows = Math.max(1000, requiredRowsByTab[tab] ?? 1000);
    const existing = byTitle.get(tab);
    if (!existing) {
      requests.push({
        addSheet: {
          properties: {
            title: tab,
            gridProperties: { rowCount: minRows, columnCount: MIN_COLS },
          },
        },
      });
    } else if (existing.rowCount < minRows || existing.columnCount < MIN_COLS) {
      requests.push({
        updateSheetProperties: {
          properties: {
            sheetId: existing.sheetId,
            gridProperties: {
              rowCount: Math.max(existing.rowCount, minRows),
              columnCount: Math.max(existing.columnCount, MIN_COLS),
            },
          },
          fields: 'gridProperties(rowCount,columnCount)',
        },
      });
    }
  }

  if (requests.length === 0) return;

  await sheetsFetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({ requests }),
    }
  );
}

const ORDER_HEADERS = [
  'id',
  'poNumber',
  'soNumber',
  'line',
  'modelName',
  'articleNo',
  'buyer',
  'styleCode',
  'labelType',
  'printerGroup',
  'qtyPrs',
  'printedPrs',
  'poddDate',
  'lpdDate',
  'psddDate',
  'cuttingDate',
  'assemblyDate',
  'rfidType',
  'deadlineLabelDate',
  'daysDelta',
  'urgency',
  'csReady',
  'isSpecialLabel',
  'materialCode',
  'assignedPicId',
  'status',
  'notes',
  'labelBreakdownJson',
  'gpsCustNo',
  'siCode',
  'rawPoddDate',
  'referenceDateIso',
] as const;

const PRINTER_GROUP_HEADERS = [
  'id',
  'name',
  'machinesActive',
  'machinesTotal',
  'dailyCapacityPrs',
  'queuePrs',
  'queueDays',
  'colorClass',
  'hexColor',
] as const;

const DAILY_OUTPUT_HEADERS = [
  'isoDate',
  'dateLabel',
  'outputPrs',
  'targetPrs',
  'isPartial',
  'downtimeMinutes',
  'note',
  'byGroupJson',
  'byPicJson',
  'lossReasonsByGroupJson',
  'lossReasonsByPicJson',
] as const;

const MATERIAL_HEADERS = [
  'code',
  'name',
  'category',
  'printerGroup',
  'stockQty',
  'unit',
  'dailyBurn',
  'daysRemaining',
  'incomingPo',
  'incomingEta',
  'restockRequested',
] as const;

const PIC_HEADERS = [
  'id',
  'name',
  'shift',
  'primaryGroup',
  'machineCode',
  'dailyTargetPrs',
  'todayOutputPrs',
  'efficiencyPct',
] as const;

const UPLOAD_HISTORY_HEADERS = [
  'id',
  'filename',
  'uploadedAt',
  'reportDateLabel',
  'rowsProcessed',
  'uploadedBy',
  'status',
  'fileSha256',
] as const;

const SETTINGS_HEADERS = ['key', 'value'] as const;

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function parseBool(raw: unknown): boolean {
  if (typeof raw === 'boolean') return raw;
  const normalized = String(raw ?? '').trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes';
}

function parseNum(raw: unknown, fallback = 0): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : fallback;
  const n = Number(String(raw ?? '').replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : fallback;
}

function rowsToObjects(values: unknown[][] | undefined): Array<Record<string, string>> {
  if (!values || values.length < 2) return [];
  const headers = values[0].map((h) => String(h ?? '').trim());
  return values.slice(1).map((row) => {
    const record: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) record[h] = row[idx] !== undefined && row[idx] !== null ? String(row[idx]) : '';
    });
    return record;
  });
}

function orderToRow(o: TrackingOrder): Array<string | number | boolean> {
  return [
    o.id,
    formatPoNumber10Digits(o.poNumber) || o.poNumber,
    o.soNumber,
    o.line ?? '',
    o.modelName ?? '',
    o.articleNo ?? '',
    o.buyer,
    o.styleCode,
    o.labelType,
    o.printerGroup,
    o.qtyPrs,
    o.printedPrs,
    o.poddDate,
    o.lpdDate ?? '',
    o.psddDate ?? '',
    o.cuttingDate ?? '',
    o.assemblyDate ?? '',
    o.rfidType ?? '',
    o.deadlineLabelDate,
    o.daysDelta,
    o.urgency,
    o.csReady,
    o.isSpecialLabel,
    o.materialCode,
    o.assignedPicId ?? '',
    o.status,
    o.notes ?? '',
    JSON.stringify(o.labelBreakdown ?? []),
    o.gpsCustNo ?? '',
    o.siCode ?? '',
    o.rawPoddDate ?? o.poddDate,
    o.referenceDateIso ?? '',
  ];
}

function rowToOrder(r: Record<string, string>): TrackingOrder | null {
  if (!r.id && !r.poNumber) return null;
  const breakdown = safeJsonParse<LabelBreakdownItem[]>(r.labelBreakdownJson, []);
  return {
    id: r.id,
    poNumber: formatPoNumber10Digits(r.poNumber) || r.poNumber,
    soNumber: r.soNumber,
    line: r.line || undefined,
    modelName: r.modelName || undefined,
    articleNo: r.articleNo || undefined,
    buyer: r.buyer,
    gpsCustNo: r.gpsCustNo || undefined,
    siCode: r.siCode || undefined,
    styleCode: r.styleCode,
    labelType: r.labelType,
    printerGroup: (r.printerGroup || 'ADTP') as PrinterGroupId,
    qtyPrs: parseNum(r.qtyPrs, 0),
    printedPrs: parseNum(r.printedPrs, 0),
    poddDate: r.poddDate,
    rawPoddDate: r.rawPoddDate || r.poddDate,
    referenceDateIso: r.referenceDateIso || undefined,
    lpdDate: r.lpdDate || undefined,
    psddDate: r.psddDate || undefined,
    cuttingDate: r.cuttingDate || undefined,
    assemblyDate: r.assemblyDate || undefined,
    rfidType: r.rfidType === 'RFID' || r.rfidType === 'Non-RFID' ? r.rfidType : undefined,
    deadlineLabelDate: r.deadlineLabelDate,
    daysDelta: parseNum(r.daysDelta, 0),
    urgency: (r.urgency || 'normal') as OrderUrgency,
    csReady: r.csReady === 'N' ? 'N' : 'Y',
    isSpecialLabel: parseBool(r.isSpecialLabel),
    materialCode: r.materialCode,
    assignedPicId: r.assignedPicId || null,
    status: (r.status || 'Antre') as OrderStatus,
    notes: r.notes || undefined,
    labelBreakdown: Array.isArray(breakdown) ? breakdown : [],
  };
}

export async function loadStateFromSpreadsheet(
  spreadsheetId: string,
  accessToken: string
): Promise<{
  metadata: SpreadsheetMetadata;
  state: Partial<RemoteDashboardState> | null;
}> {
  const metadata = await fetchSpreadsheetMetadata(spreadsheetId, accessToken);
  const existingSet = new Set(metadata.sheetTitles);
  const presentTabs = REQUIRED_SHEET_TABS.filter((tab) => existingSet.has(tab));

  if (presentTabs.length === 0) {
    return { metadata, state: null };
  }

  const rangesQuery = presentTabs
    .map((tab) => `ranges=${encodeURIComponent(`'${tab}'`)}`)
    .join('&');

  const batchRes = await sheetsFetch<{
    valueRanges?: Array<{ range?: string; values?: unknown[][] }>;
  }>(`${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchGet?${rangesQuery}`, accessToken);

  const byTab = new Map<string, unknown[][]>();
  (batchRes.valueRanges ?? []).forEach((vr, idx) => {
    const tabName = presentTabs[idx];
    if (tabName && vr.values) {
      byTab.set(tabName, vr.values);
    }
  });

  const result: Partial<RemoteDashboardState> = {};

  const orderRows = rowsToObjects(byTab.get('Orders'));
  if (orderRows.length > 0) {
    result.orders = orderRows.map(rowToOrder).filter((o): o is TrackingOrder => Boolean(o));
  }

  const groupRows = rowsToObjects(byTab.get('PrinterGroups'));
  if (groupRows.length > 0) {
    result.printerGroups = groupRows.map((r) => ({
      id: r.id as PrinterGroupId,
      name: r.name,
      machinesActive: parseNum(r.machinesActive, 0),
      machinesTotal: parseNum(r.machinesTotal, 0),
      dailyCapacityPrs: parseNum(r.dailyCapacityPrs, 0),
      queuePrs: parseNum(r.queuePrs, 0),
      queueDays: parseNum(r.queueDays, 0),
      colorClass: r.colorClass || 'bg-group-adtp',
      hexColor: r.hexColor || '#38BDF8',
    }));
  }

  const dailyRows = rowsToObjects(byTab.get('DailyOutputs'));
  if (dailyRows.length > 0) {
    result.dailyOutputs = dailyRows.map((r) => ({
      isoDate: r.isoDate,
      dateLabel: r.dateLabel,
      outputPrs: parseNum(r.outputPrs, 0),
      targetPrs: parseNum(r.targetPrs, 275000),
      isPartial: parseBool(r.isPartial),
      downtimeMinutes: parseNum(r.downtimeMinutes, 0),
      note: r.note ?? '',
      byGroup: safeJsonParse<Record<PrinterGroupId, number>>(r.byGroupJson, {
        ADTP: 0,
        'Snap 700': 0,
        'Snap 500': 0,
        RFID: 0,
      }),
      byPic: safeJsonParse<Record<string, number>>(r.byPicJson, {}),
      lossReasonsByGroup: safeJsonParse<Partial<Record<PrinterGroupId, string>>>(
        r.lossReasonsByGroupJson,
        {}
      ),
      lossReasonsByPic: safeJsonParse<Record<string, string>>(r.lossReasonsByPicJson, {}),
    }));
  }

  const matRows = rowsToObjects(byTab.get('MaterialStocks'));
  if (matRows.length > 0) {
    result.materials = matRows.map((r) => ({
      code: r.code,
      name: r.name,
      category: r.category as MaterialStock['category'],
      printerGroup: r.printerGroup as MaterialStock['printerGroup'],
      stockQty: parseNum(r.stockQty, 0),
      unit: r.unit as MaterialStock['unit'],
      dailyBurn: parseNum(r.dailyBurn, 1),
      daysRemaining: parseNum(r.daysRemaining, 0),
      incomingPo: r.incomingPo || undefined,
      incomingEta: r.incomingEta || undefined,
      restockRequested: parseBool(r.restockRequested),
    }));
  }

  const picRows = rowsToObjects(byTab.get('PicOperators'));
  if (picRows.length > 0) {
    result.pics = picRows.map((r) => ({
      id: r.id,
      name: r.name,
      shift: r.shift as PicOperator['shift'],
      primaryGroup: r.primaryGroup as PrinterGroupId,
      machineCode: r.machineCode,
      dailyTargetPrs: parseNum(r.dailyTargetPrs, 0),
      todayOutputPrs: parseNum(r.todayOutputPrs, 0),
      efficiencyPct: parseNum(r.efficiencyPct, 100),
    }));
  }

  const historyRows = rowsToObjects(byTab.get('UploadHistory'));
  if (historyRows.length > 0) {
    result.uploadHistory = historyRows.map((r) => ({
      id: r.id,
      filename: r.filename,
      uploadedAt: r.uploadedAt,
      reportDateLabel: r.reportDateLabel,
      rowsProcessed: parseNum(r.rowsProcessed, 0),
      uploadedBy: r.uploadedBy,
      status: r.status === 'Perlu Verifikasi' ? 'Perlu Verifikasi' : 'Sukses',
      fileSha256: r.fileSha256 || undefined,
    }));
  }

  const settingRows = rowsToObjects(byTab.get('Settings'));
  if (settingRows.length > 0) {
    const kv = new Map(settingRows.map((r) => [r.key, r.value]));
    const adjRaw = kv.get('adjustments');
    if (adjRaw) {
      const parsedAdj = safeJsonParse<DashboardBaselineAdjustments | null>(adjRaw, null);
      if (parsedAdj) result.adjustments = parsedAdj;
    }
    const basisRaw = kv.get('priorityDateBasis');
    if (basisRaw === 'lpd' || basisRaw === 'podd') {
      result.priorityDateBasis = basisRaw;
    }
    const holidaysRaw = kv.get('holidaysJson');
    if (holidaysRaw) {
      const parsedHolidays = safeJsonParse<HolidayEntry[] | null>(holidaysRaw, null);
      if (Array.isArray(parsedHolidays)) {
        result.holidays = parsedHolidays;
      }
    }
  }

  return {
    metadata,
    state: Object.keys(result).length > 0 ? result : null,
  };
}

export async function saveStateToSpreadsheet(
  spreadsheetId: string,
  state: RemoteDashboardState,
  accessToken: string
): Promise<{ metadata: SpreadsheetMetadata; syncedAt: string }> {
  const metadata = await fetchSpreadsheetMetadata(spreadsheetId, accessToken);
  const orderRows = state.orders.map(orderToRow);

  await ensureTabsAndGridCapacity(
    spreadsheetId,
    metadata.sheets ?? [],
    {
      Orders: orderRows.length + 50,
      PrinterGroups: state.printerGroups.length + 20,
      DailyOutputs: state.dailyOutputs.length + 20,
      MaterialStocks: state.materials.length + 20,
      PicOperators: state.pics.length + 20,
      UploadHistory: state.uploadHistory.length + 50,
      Settings: 50,
    },
    accessToken
  );

  // Clear all 7 managed tabs so stale rows are completely removed
  await sheetsFetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchClear`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        ranges: REQUIRED_SHEET_TABS.map((tab) => `'${tab}'`),
      }),
    }
  );

  const syncedAt = new Date().toISOString();
  const CHUNK_SIZE = 2000;
  const firstOrderChunk = orderRows.slice(0, CHUNK_SIZE);

  const coreData = [
    {
      range: `'Orders'!A1`,
      values: [[...ORDER_HEADERS], ...firstOrderChunk],
    },
    {
      range: `'PrinterGroups'!A1`,
      values: [
        [...PRINTER_GROUP_HEADERS],
        ...state.printerGroups.map((g) => [
          g.id,
          g.name,
          g.machinesActive,
          g.machinesTotal,
          g.dailyCapacityPrs,
          g.queuePrs,
          g.queueDays,
          g.colorClass,
          g.hexColor,
        ]),
      ],
    },
    {
      range: `'DailyOutputs'!A1`,
      values: [
        [...DAILY_OUTPUT_HEADERS],
        ...state.dailyOutputs.map((d) => [
          d.isoDate,
          d.dateLabel,
          d.outputPrs,
          d.targetPrs,
          Boolean(d.isPartial),
          d.downtimeMinutes,
          d.note,
          JSON.stringify(d.byGroup ?? {}),
          JSON.stringify(d.byPic ?? {}),
          JSON.stringify(d.lossReasonsByGroup ?? {}),
          JSON.stringify(d.lossReasonsByPic ?? {}),
        ]),
      ],
    },
    {
      range: `'MaterialStocks'!A1`,
      values: [
        [...MATERIAL_HEADERS],
        ...state.materials.map((m) => [
          m.code,
          m.name,
          m.category,
          m.printerGroup,
          m.stockQty,
          m.unit,
          m.dailyBurn,
          m.daysRemaining,
          m.incomingPo ?? '',
          m.incomingEta ?? '',
          m.restockRequested,
        ]),
      ],
    },
    {
      range: `'PicOperators'!A1`,
      values: [
        [...PIC_HEADERS],
        ...state.pics.map((p) => [
          p.id,
          p.name,
          p.shift,
          p.primaryGroup,
          p.machineCode,
          p.dailyTargetPrs,
          p.todayOutputPrs,
          p.efficiencyPct,
        ]),
      ],
    },
    {
      range: `'UploadHistory'!A1`,
      values: [
        [...UPLOAD_HISTORY_HEADERS],
        ...state.uploadHistory.map((u) => [
          u.id,
          u.filename,
          u.uploadedAt,
          u.reportDateLabel,
          u.rowsProcessed,
          u.uploadedBy,
          u.status,
          u.fileSha256 ?? '',
        ]),
      ],
    },
    {
      range: `'Settings'!A1`,
      values: [
        [...SETTINGS_HEADERS],
        ['adjustments', JSON.stringify(state.adjustments)],
        ['priorityDateBasis', state.priorityDateBasis ?? state.adjustments.priorityDateBasis ?? 'podd'],
        ['holidaysJson', JSON.stringify(state.holidays ?? [])],
        ['workingDaysPerWeek', 5],
        ['updatedAt', syncedAt],
      ],
    },
  ];

  await sheetsFetch(
    `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'RAW',
        data: coreData,
      }),
    }
  );

  // Append remaining Order rows in chunks of 2000 so large Excel datasets never exceed HTTP limits
  for (let offset = CHUNK_SIZE; offset < orderRows.length; offset += CHUNK_SIZE) {
    const chunk = orderRows.slice(offset, offset + CHUNK_SIZE);
    const startRow = offset + 2; // +1 for header, +1 for 1-based Sheets row indexing
    await sheetsFetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          valueInputOption: 'RAW',
          data: [
            {
              range: `'Orders'!A${startRow}`,
              values: chunk,
            },
          ],
        }),
      }
    );
  }

  const refreshedMeta: SpreadsheetMetadata = {
    ...metadata,
    sheetTitles: Array.from(new Set([...metadata.sheetTitles, ...REQUIRED_SHEET_TABS])),
  };

  return { metadata: refreshedMeta, syncedAt };
}
