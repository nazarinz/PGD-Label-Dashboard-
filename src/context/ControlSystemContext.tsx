import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  CAPACITY_LIMIT_DAYS,
  DAILY_CAPACITY_TARGET_PRS,
  DEFAULT_PRINTER_GROUP_SPECS,
  INITIAL_ADJUSTMENTS,
  INITIAL_DAILY_OUTPUTS,
  INITIAL_MATERIALS,
  INITIAL_ORDERS,
  INITIAL_PICS,
  INITIAL_PRINTER_GROUPS,
  INITIAL_UPLOAD_HISTORY,
} from '../data/initialData';
import { User } from 'firebase/auth';
import { saveDatabaseDashboard, type DatabaseDashboard } from '../services/dashboardDatabase';
import {
  getAccessToken,
  googleLogout,
  googleSignIn,
  initGoogleAuth,
  refreshGoogleAccessToken,
} from '../lib/googleAuth';
import {
  createLabelControlSpreadsheet,
  extractSpreadsheetId,
  fetchSpreadsheetMetadata,
  loadSavedSheetConfig,
  loadStateFromSpreadsheet,
  saveSheetConfig,
  saveStateToSpreadsheet,
  SheetConfig,
  SheetsApiError,
} from '../services/sheetsSync';
import {
  DailyOutputRecord,
  DashboardBaselineAdjustments,
  HolidayEntry,
  LabelCategoryKey,
  MaterialStock,
  NavSectionId,
  PicOperator,
  PrinterGroupId,
  PrinterGroupSummary,
  PriorityDateBasis,
  PythonDashboardBundle,
  TrackingOrder,
  UploadHistoryItem,
} from '../types';
import {
  ParsedDailyOutputResult,
  ParsedPrinterMaterialResult,
  ParsedTrackingResult,
  projectOrderForPriorityBasis,
} from '../utils/trackingParser';
import {
  DEFAULT_INDONESIAN_HOLIDAYS,
  describeCalendarDay,
  getLocalTodayIso,
  isValidIsoDate,
  WORKING_DAYS_PER_WEEK,
} from '../utils/workCalendar';

const STORAGE_KEY = 'label_print_control_state_v2';
const ORDERS_STORAGE_KEY = 'label_print_control_orders_v2';
const LEGACY_STORAGE_KEYS = ['label_print_control_state_v1', 'label_print_control_orders_v1'];

export interface PersistedState {
  orders: TrackingOrder[];
  printerGroups: PrinterGroupSummary[];
  dailyOutputs: DailyOutputRecord[];
  materials: MaterialStock[];
  pics: PicOperator[];
  uploadHistory: UploadHistoryItem[];
  adjustments: DashboardBaselineAdjustments;
  priorityDateBasis: PriorityDateBasis;
  holidays: HolidayEntry[];
}

interface ToastMessage {
  id: number;
  text: string;
  tone: 'success' | 'warning' | 'info';
}

export type PendingSheetAction =
  | { kind: 'create-sheet'; title: string }
  | { kind: 'save-sheet'; reason?: string }
  | { kind: 'load-sheet'; spreadsheetId: string; spreadsheetTitle: string };

interface ControlSystemContextValue extends PersistedState {
  activeSection: NavSectionId;
  setActiveSection: (section: NavSectionId) => void;
  selectedPicId: string;
  setSelectedPicId: (id: string) => void;
  labelCategoryFilter: 'Semua' | LabelCategoryKey;
  setLabelCategoryFilter: (cat: 'Semua' | LabelCategoryKey) => void;
  toast: ToastMessage | null;
  dismissToast: () => void;
  showToast: (text: string, tone?: 'success' | 'warning' | 'info') => void;
  canImport: boolean;
  usesSupabase: boolean;
  // Google Sheets sync state & actions
  googleUser: User | null;
  hasSheetsAccessToken: boolean;
  sheetConfig: SheetConfig | null;
  hasUnsyncedSheetChanges: boolean;
  isSheetsBusy: boolean;
  pendingSheetConfirmation: PendingSheetAction | null;
  signInWithGoogle: () => Promise<void>;
  signOutGoogle: () => Promise<void>;
  connectExistingSpreadsheet: (urlOrId: string) => Promise<boolean>;
  disconnectSpreadsheet: () => void;
  requestCreateSpreadsheet: (title?: string) => void;
  requestSaveToSpreadsheet: (reason?: string) => void;
  requestLoadFromSpreadsheet: () => Promise<void>;
  confirmPendingSheetAction: () => Promise<void>;
  cancelPendingSheetAction: () => void;
  // Derived executive metrics & work calendar (5-day workweek + tanggal merah)
  priorityBasisLabel: 'PODD' | 'LPD';
  setPriorityDateBasis: (basis: PriorityDateBasis) => void;
  workingDaysPerWeek: number;
  todayIso: string;
  todayCalendarStatus: ReturnType<typeof describeCalendarDay>;
  holidayIsoSet: Set<string>;
  addHoliday: (isoDate: string, label: string) => void;
  removeHoliday: (isoDate: string) => void;
  resetHolidaysToNational: () => void;
  effectiveOnTimePct: number;
  urgentItemCount: number;
  urgentTotalPrs: number;
  csBlockedCount: number;
  csBlockedPrs: number;
  materialRiskCount: number;
  totalBacklogPrs: number;
  maxClearanceGroup: PrinterGroupSummary;
  yesterdayRecord: DailyOutputRecord;
  yesterdayAchievementPct: number;
  // Actions
  assignPicToOrder: (orderId: string, picId: string) => void;
  assignPicToLabelComponent: (orderId: string, category: LabelCategoryKey, picId: string) => void;
  logOrderProgress: (orderId: string, addedPrs: number, picId?: string) => void;
  markOrderCompleted: (orderId: string, actingPicId?: string) => void;
  markLabelComponentPrinted: (orderId: string, category: LabelCategoryKey, actingPicId?: string) => void;
  escalateOrResolveCs: (orderId: string, action: 'approve' | 'escalate') => void;
  flagOrderHambatan: (orderId: string, type: 'Hambatan CS' | 'Hambatan Material', note: string) => void;
  requestMaterialRestock: (materialCode: string) => void;
  receiveMaterialRestock: (materialCode: string, addedQty: number) => void;
  reallocateGroupCapacity: (fromGroup: PrinterGroupId, toGroup: PrinterGroupId, amountPrs: number) => void;
  addDailyOutputEntry: (group: PrinterGroupId, addedPrs: number, downtimeMinutes: number, note: string) => void;
  updateDailyLossReason: (isoDate: string, targetType: 'pic' | 'group', targetId: string, reason: string) => void;
  importParsedTrackingReport: (filename: string, parsed: ParsedTrackingResult, fileSha256?: string) => Promise<void>;
  importDailyOutputReport: (filename: string, parsed: ParsedDailyOutputResult, fileSha256?: string) => Promise<void>;
  importPrinterMaterialReport: (filename: string, parsed: ParsedPrinterMaterialResult, fileSha256?: string) => Promise<void>;
  importPythonBundle: (filename: string, bundle: PythonDashboardBundle) => Promise<void>;
  uploadTrackingReport: (filename: string, rowCount: number) => void;
  resetAllData: () => void;
}

const ControlSystemContext = createContext<ControlSystemContextValue | null>(null);

function formatShortDateId(date: Date): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agt', 'Sep', 'Okt', 'Nov', 'Des'];
  const dd = String(date.getDate()).padStart(2, '0');
  const mmm = months[date.getMonth()] ?? 'Des';
  return `${dd} ${mmm}`;
}

function formatUploadTimestampId(date: Date): string {
  const short = formatShortDateId(date);
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${short} ${date.getFullYear()} · ${hh}:${min} WIB`;
}

function enrichOrderWithDefaultPics(o: TrackingOrder, picPool: PicOperator[]): TrackingOrder {
  const eligibleForOrder = picPool.filter((p) => p.primaryGroup === o.printerGroup);
  const defaultOrderPic =
    o.assignedPicId && eligibleForOrder.some((p) => p.id === o.assignedPicId)
      ? o.assignedPicId
      : eligibleForOrder.length === 1
      ? eligibleForOrder[0].id
      : null;
  return {
    ...o,
    assignedPicId: defaultOrderPic,
    labelBreakdown: (o.labelBreakdown ?? []).map((item) => {
      if (item.status === 'NO NEED') return { ...item, assignedPicId: null };
      const eligibleForComp = picPool.filter((p) => p.primaryGroup === item.printerGroup);
      const validExisting =
        item.assignedPicId && eligibleForComp.some((p) => p.id === item.assignedPicId)
          ? item.assignedPicId
          : eligibleForComp.length === 1
          ? eligibleForComp[0].id
          : null;
      return { ...item, assignedPicId: validExisting };
    }),
  };
}

function loadInitialState(): PersistedState {
  try {
    LEGACY_STORAGE_KEYS.forEach((k) => localStorage.removeItem(k));
    const raw = localStorage.getItem(STORAGE_KEY);
    const rawOrders = localStorage.getItem(ORDERS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedState>;
      let loadedOrders: TrackingOrder[] = parsed.orders ?? INITIAL_ORDERS;
      if (rawOrders) {
        try {
          const parsedOrders = JSON.parse(rawOrders) as TrackingOrder[];
          if (Array.isArray(parsedOrders)) {
            loadedOrders = parsedOrders;
          }
        } catch {
          // fallback to parsed.orders
        }
      }

      return {
        orders: loadedOrders,
        printerGroups: parsed.printerGroups ?? INITIAL_PRINTER_GROUPS,
        dailyOutputs: (parsed.dailyOutputs ?? INITIAL_DAILY_OUTPUTS).map((d) => ({
          ...d,
          byPic: d.byPic ?? {},
          lossReasonsByGroup: d.lossReasonsByGroup ?? {},
          lossReasonsByPic: d.lossReasonsByPic ?? {},
        })),
        materials: parsed.materials ?? INITIAL_MATERIALS,
        pics: parsed.pics ?? INITIAL_PICS,
        uploadHistory: parsed.uploadHistory ?? INITIAL_UPLOAD_HISTORY,
        adjustments: parsed.adjustments ?? INITIAL_ADJUSTMENTS,
        priorityDateBasis:
          parsed.priorityDateBasis === 'lpd' || parsed.adjustments?.priorityDateBasis === 'lpd'
            ? 'lpd'
            : 'podd',
        holidays:
          Array.isArray(parsed.holidays) && parsed.holidays.length > 0
            ? parsed.holidays
            : DEFAULT_INDONESIAN_HOLIDAYS,
      };
    }
  } catch {
    // Ignore invalid storage
  }
  return createInitialState();
}

function createInitialState(): PersistedState {
  return {
    orders: INITIAL_ORDERS,
    printerGroups: INITIAL_PRINTER_GROUPS,
    dailyOutputs: INITIAL_DAILY_OUTPUTS,
    materials: INITIAL_MATERIALS,
    pics: INITIAL_PICS,
    uploadHistory: INITIAL_UPLOAD_HISTORY,
    adjustments: INITIAL_ADJUSTMENTS,
    priorityDateBasis: 'podd',
    holidays: DEFAULT_INDONESIAN_HOLIDAYS,
  };
}

const EMPTY_PRINTER_GROUP: PrinterGroupSummary = {
  id: 'ADTP',
  name: '-',
  machinesActive: 0,
  machinesTotal: 0,
  dailyCapacityPrs: 0,
  queuePrs: 0,
  queueDays: 0,
  colorClass: 'bg-group-adtp',
  hexColor: '#1D4ED8',
};

const EMPTY_DAILY_OUTPUT: DailyOutputRecord = {
  dateLabel: '-',
  isoDate: '',
  outputPrs: 0,
  targetPrs: DAILY_CAPACITY_TARGET_PRS,
  downtimeMinutes: 0,
  note: '',
  byGroup: { ADTP: 0, 'Snap 700': 0, 'Snap 500': 0, RFID: 0 },
};

export function ControlSystemProvider({ children, database }: {
  children: React.ReactNode;
  database?: DatabaseDashboard;
}) {
  const [state, setState] = useState<PersistedState>(() =>
    database ? database.payload ?? createInitialState() : loadInitialState()
  );
  const databaseRevision = useRef(database?.revision ?? 0);
  const [activeSection, setActiveSection] = useState<NavSectionId>('executive-dashboard');
  const [selectedPicId, setSelectedPicId] = useState<string>(() => state.pics[0]?.id ?? '');
  const [labelCategoryFilter, setLabelCategoryFilter] = useState<'Semua' | LabelCategoryKey>('Semua');
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [googleUser, setGoogleUser] = useState<User | null>(null);
  const [hasSheetsAccessToken, setHasSheetsAccessToken] = useState<boolean>(false);
  const [sheetConfig, setSheetConfig] = useState<SheetConfig | null>(() => loadSavedSheetConfig());
  const [hasUnsyncedSheetChanges, setHasUnsyncedSheetChanges] = useState<boolean>(false);
  const [isSheetsBusy, setIsSheetsBusy] = useState<boolean>(false);
  const [pendingSheetConfirmation, setPendingSheetConfirmation] = useState<PendingSheetAction | null>(
    null
  );
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    if (state.pics.length > 0 && !state.pics.some((p) => p.id === selectedPicId)) {
      setSelectedPicId(state.pics[0].id);
    } else if (state.pics.length === 0 && selectedPicId !== '') {
      setSelectedPicId('');
    }
  }, [state.pics, selectedPicId]);

  // Persist operational settings separately from large tracking orders so quota limits never corrupt core settings
  useEffect(() => {
    if (database) return;
    try {
      const { orders: _orders, ...coreState } = state;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(coreState));
    } catch {
      // Ignore quota errors
    }
    try {
      localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(state.orders));
    } catch {
      // Ignore quota errors if Excel upload exceeds ~5MB browser localStorage cap (Google Sheets holds full rows)
    }
  }, [state, database]);

  useEffect(() => {
    const unsubscribe = initGoogleAuth((user) => {
      setGoogleUser(user);
      setHasSheetsAccessToken(Boolean(user && getAccessToken()));
    });
    return unsubscribe;
  }, []);

  const showToast = (text: string, tone: 'success' | 'warning' | 'info' = 'info') => {
    setToast({ id: Date.now(), text, tone });
  };

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const dismissToast = () => setToast(null);

  const todayIso = getLocalTodayIso();

  const holidayIsoSet = useMemo(
    () => new Set(state.holidays.map((h) => h.isoDate)),
    [state.holidays]
  );

  const todayCalendarStatus = useMemo(
    () => describeCalendarDay(todayIso, state.holidays),
    [todayIso, state.holidays]
  );

  const effectiveOrders = useMemo(
    () =>
      state.orders.map((o) =>
        projectOrderForPriorityBasis(o, state.priorityDateBasis, {
          workdayMode: true,
          holidayIsoSet,
          referenceIso: todayIso,
        })
      ),
    [state.orders, state.priorityDateBasis, holidayIsoSet, todayIso]
  );

  const addHoliday = (isoDate: string, label: string) => {
    const cleanDate = isoDate.trim();
    const cleanLabel = label.trim() || 'Hari Libur / Cuti Bersama';
    if (!isValidIsoDate(cleanDate)) {
      showToast('Format tanggal merah tidak valid. Gunakan format tanggal yang benar.', 'warning');
      return;
    }
    setState((prev) => {
      const filtered = prev.holidays.filter((h) => h.isoDate !== cleanDate);
      const nextHolidays = [...filtered, { isoDate: cleanDate, label: cleanLabel, isCustom: true }].sort(
        (a, b) => a.isoDate.localeCompare(b.isoDate)
      );
      return { ...prev, holidays: nextHolidays };
    });
    if (sheetConfig) setHasUnsyncedSheetChanges(true);
    showToast(`Tanggal merah ${cleanDate} (${cleanLabel}) ditambahkan.`, 'success');
  };

  const removeHoliday = (isoDate: string) => {
    setState((prev) => ({
      ...prev,
      holidays: prev.holidays.filter((h) => h.isoDate !== isoDate),
    }));
    if (sheetConfig) setHasUnsyncedSheetChanges(true);
    showToast(`Tanggal merah ${isoDate} dihapus dari daftar hari libur.`, 'info');
  };

  const resetHolidaysToNational = () => {
    setState((prev) => ({
      ...prev,
      holidays: DEFAULT_INDONESIAN_HOLIDAYS,
    }));
    if (sheetConfig) setHasUnsyncedSheetChanges(true);
    showToast('Daftar tanggal merah dipulihkan ke Kalender Hari Libur Nasional Indonesia.', 'info');
  };

  const setPriorityDateBasis = (basis: PriorityDateBasis) => {
    if (state.priorityDateBasis === basis) return;
    setState((prev) => ({
      ...prev,
      priorityDateBasis: basis,
      adjustments: {
        ...prev.adjustments,
        priorityDateBasis: basis,
      },
    }));
    if (sheetConfig) setHasUnsyncedSheetChanges(true);
    showToast(
      basis === 'lpd'
        ? 'Acuan tanggal diubah ke LPD (beralih ke PODD apabila LPD kosong).'
        : 'Acuan tanggal diubah ke PODD (PO Delivery Date).',
      'info'
    );
  };

  const applyRemoteStateToLocal = (
    remote: NonNullable<Awaited<ReturnType<typeof loadStateFromSpreadsheet>>['state']>
  ) => {
    setState((prev) => {
      const nextAdjustments = remote.adjustments ?? prev.adjustments;
      const nextBasis: PriorityDateBasis =
        remote.priorityDateBasis === 'lpd' || nextAdjustments.priorityDateBasis === 'lpd'
          ? 'lpd'
          : 'podd';
      return {
        ...prev,
        orders: remote.orders && remote.orders.length > 0 ? remote.orders : prev.orders,
        printerGroups: remote.printerGroups ?? prev.printerGroups,
        dailyOutputs: remote.dailyOutputs ?? prev.dailyOutputs,
        materials: remote.materials ?? prev.materials,
        pics: remote.pics ?? prev.pics,
        uploadHistory: remote.uploadHistory ?? prev.uploadHistory,
        adjustments: nextAdjustments,
        priorityDateBasis: nextBasis,
        holidays:
          remote.holidays && remote.holidays.length > 0 ? remote.holidays : prev.holidays,
      };
    });
    setHasUnsyncedSheetChanges(false);
  };

  const obtainSheetsToken = async (): Promise<string | null> => {
    const existing = getAccessToken();
    if (existing) return existing;
    const refreshed = await refreshGoogleAccessToken();
    setHasSheetsAccessToken(Boolean(refreshed));
    return refreshed;
  };

  const signInWithGoogle = async () => {
    setIsSheetsBusy(true);
    try {
      const { user, accessToken } = await googleSignIn();
      setGoogleUser(user);
      setHasSheetsAccessToken(Boolean(accessToken));
      if (!accessToken) {
        showToast('Login berhasil, namun akses Google Sheets belum diperoleh. Silakan coba lagi.', 'warning');
        return;
      }

      if (sheetConfig?.spreadsheetId) {
        const current = stateRef.current;
        const isLocalEmpty =
          current.orders.length === 0 &&
          current.uploadHistory.length === 0 &&
          current.dailyOutputs.length === 0;
        if (isLocalEmpty) {
          const loaded = await loadStateFromSpreadsheet(sheetConfig.spreadsheetId, accessToken);
          if (loaded.state) {
            applyRemoteStateToLocal(loaded.state);
            showToast(`Terhubung & memuat data dari "${loaded.metadata.title}".`, 'success');
            return;
          }
        }
      }
      showToast(`Masuk sebagai ${user.displayName || user.email || 'Akun Google'}.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal masuk dengan Google.';
      showToast(msg, 'warning');
    } finally {
      setIsSheetsBusy(false);
    }
  };

  const signOutGoogle = async () => {
    await googleLogout();
    setGoogleUser(null);
    setHasSheetsAccessToken(false);
    showToast('Akun Google keluar. Token akses dibersihkan.', 'info');
  };

  const connectExistingSpreadsheet = async (urlOrId: string): Promise<boolean> => {
    const extractedId = extractSpreadsheetId(urlOrId);
    if (!extractedId) {
      showToast('URL atau ID Google Sheets tidak valid.', 'warning');
      return false;
    }

    setIsSheetsBusy(true);
    try {
      const token = await obtainSheetsToken();
      if (!token) {
        showToast('Silakan masuk dengan Google terlebih dahulu.', 'warning');
        return false;
      }

      const metadata = await fetchSpreadsheetMetadata(extractedId, token);
      const nextConfig: SheetConfig = {
        spreadsheetId: metadata.spreadsheetId,
        spreadsheetTitle: metadata.title,
      };
      saveSheetConfig(nextConfig);
      setSheetConfig(nextConfig);

      const loaded = await loadStateFromSpreadsheet(metadata.spreadsheetId, token);
      const current = stateRef.current;
      const isLocalEmpty =
        current.orders.length === 0 &&
        current.uploadHistory.length === 0 &&
        current.dailyOutputs.length === 0;

      if (loaded.state && isLocalEmpty) {
        applyRemoteStateToLocal(loaded.state);
        showToast(`Spreadsheet "${metadata.title}" terhubung dan data berhasil dimuat.`, 'success');
      } else if (loaded.state) {
        setPendingSheetConfirmation({
          kind: 'load-sheet',
          spreadsheetId: metadata.spreadsheetId,
          spreadsheetTitle: metadata.title,
        });
        showToast(`Spreadsheet "${metadata.title}" terhubung.`, 'info');
      } else {
        setHasUnsyncedSheetChanges(current.orders.length > 0 || current.uploadHistory.length > 0);
        showToast(
          `Spreadsheet "${metadata.title}" terhubung. Klik "Simpan ke Google Sheets" untuk menulis data.`,
          'success'
        );
      }
      return true;
    } catch (err) {
      if (err instanceof SheetsApiError && (err.status === 401 || err.status === 403)) {
        setHasSheetsAccessToken(false);
        showToast('Akses Google Sheets kedaluwarsa atau tidak memiliki izin ke file ini.', 'warning');
      } else {
        showToast(err instanceof Error ? err.message : 'Gagal menghubungkan spreadsheet.', 'warning');
      }
      return false;
    } finally {
      setIsSheetsBusy(false);
    }
  };

  const disconnectSpreadsheet = () => {
    saveSheetConfig(null);
    setSheetConfig(null);
    setHasUnsyncedSheetChanges(false);
    showToast('Tautan Google Sheets diputuskan (file di Google Drive tetap aman).', 'info');
  };

  const requestCreateSpreadsheet = (title = 'Label Print Control - Data Produksi') => {
    setPendingSheetConfirmation({ kind: 'create-sheet', title });
  };

  const requestSaveToSpreadsheet = (reason?: string) => {
    if (!sheetConfig) {
      showToast('Hubungkan atau buat Google Sheets terlebih dahulu.', 'warning');
      return;
    }
    setPendingSheetConfirmation({ kind: 'save-sheet', reason });
  };

  const requestLoadFromSpreadsheet = async () => {
    if (!sheetConfig) {
      showToast('Belum ada Google Sheets yang terhubung.', 'warning');
      return;
    }
    const current = stateRef.current;
    const hasLocalData =
      current.orders.length > 0 ||
      current.uploadHistory.length > 0 ||
      current.dailyOutputs.length > 0;

    if (hasLocalData) {
      setPendingSheetConfirmation({
        kind: 'load-sheet',
        spreadsheetId: sheetConfig.spreadsheetId,
        spreadsheetTitle: sheetConfig.spreadsheetTitle,
      });
      return;
    }

    setIsSheetsBusy(true);
    try {
      const token = await obtainSheetsToken();
      if (!token) {
        showToast('Silakan masuk dengan Google terlebih dahulu.', 'warning');
        return;
      }
      const loaded = await loadStateFromSpreadsheet(sheetConfig.spreadsheetId, token);
      if (loaded.state) {
        applyRemoteStateToLocal(loaded.state);
        showToast(`Data berhasil dimuat dari "${loaded.metadata.title}".`, 'success');
      } else {
        showToast('Spreadsheet belum memiliki tab data Label Print Control.', 'info');
      }
    } catch (err) {
      if (err instanceof SheetsApiError && (err.status === 401 || err.status === 403)) {
        setHasSheetsAccessToken(false);
      }
      showToast(err instanceof Error ? err.message : 'Gagal memuat dari Google Sheets.', 'warning');
    } finally {
      setIsSheetsBusy(false);
    }
  };

  const cancelPendingSheetAction = () => {
    if (isSheetsBusy) return;
    setPendingSheetConfirmation(null);
  };

  const confirmPendingSheetAction = async () => {
    if (!pendingSheetConfirmation || isSheetsBusy) return;
    const action = pendingSheetConfirmation;
    setIsSheetsBusy(true);

    try {
      const token = await obtainSheetsToken();
      if (!token) {
        showToast('Silakan masuk dengan Google untuk melanjutkan.', 'warning');
        return;
      }

      const current = stateRef.current;

      if (action.kind === 'create-sheet') {
        const meta = await createLabelControlSpreadsheet(token, action.title);
        const res = await saveStateToSpreadsheet(
          meta.spreadsheetId,
          {
            orders: current.orders,
            printerGroups: current.printerGroups,
            dailyOutputs: current.dailyOutputs,
            materials: current.materials,
            pics: current.pics,
            uploadHistory: current.uploadHistory,
            adjustments: current.adjustments,
            priorityDateBasis: current.priorityDateBasis,
            holidays: current.holidays,
          },
          token
        );
        const nextConfig: SheetConfig = {
          spreadsheetId: res.metadata.spreadsheetId,
          spreadsheetTitle: res.metadata.title,
          lastSyncedAt: res.syncedAt,
        };
        saveSheetConfig(nextConfig);
        setSheetConfig(nextConfig);
        setHasUnsyncedSheetChanges(false);
        setPendingSheetConfirmation(null);
        showToast(`Spreadsheet "${res.metadata.title}" berhasil dibuat & disinkronkan.`, 'success');
      } else if (action.kind === 'save-sheet') {
        if (!sheetConfig) return;
        const res = await saveStateToSpreadsheet(
          sheetConfig.spreadsheetId,
          {
            orders: current.orders,
            printerGroups: current.printerGroups,
            dailyOutputs: current.dailyOutputs,
            materials: current.materials,
            pics: current.pics,
            uploadHistory: current.uploadHistory,
            adjustments: current.adjustments,
            priorityDateBasis: current.priorityDateBasis,
            holidays: current.holidays,
          },
          token
        );
        const nextConfig: SheetConfig = {
          spreadsheetId: res.metadata.spreadsheetId,
          spreadsheetTitle: res.metadata.title,
          lastSyncedAt: res.syncedAt,
        };
        saveSheetConfig(nextConfig);
        setSheetConfig(nextConfig);
        setHasUnsyncedSheetChanges(false);
        setPendingSheetConfirmation(null);
        showToast(`Data berhasil disimpan ke Google Sheets "${res.metadata.title}".`, 'success');
      } else if (action.kind === 'load-sheet') {
        const loaded = await loadStateFromSpreadsheet(action.spreadsheetId, token);
        setPendingSheetConfirmation(null);
        if (loaded.state) {
          applyRemoteStateToLocal(loaded.state);
          const nextConfig: SheetConfig = {
            spreadsheetId: loaded.metadata.spreadsheetId,
            spreadsheetTitle: loaded.metadata.title,
            lastSyncedAt: sheetConfig?.lastSyncedAt,
          };
          saveSheetConfig(nextConfig);
          setSheetConfig(nextConfig);
          showToast(`Data berhasil dimuat dari "${loaded.metadata.title}".`, 'success');
        } else {
          showToast('Spreadsheet tersebut belum memiliki data untuk dimuat.', 'info');
        }
      }
    } catch (err) {
      if (err instanceof SheetsApiError && (err.status === 401 || err.status === 403)) {
        setHasSheetsAccessToken(false);
        showToast('Sesi izin Google Sheets telah kedaluwarsa. Silakan masuk kembali dengan Google dan ulangi tindakan.', 'warning');
      } else {
        showToast(err instanceof Error ? err.message : 'Operasi Google Sheets gagal.', 'warning');
      }
    } finally {
      setIsSheetsBusy(false);
    }
  };

  const liveMetrics = useMemo(() => {
    let urgentCount = 0;
    let urgentPrs = 0;
    let csCount = 0;
    let csPrs = 0;
    let onTimeCount = 0;

    for (const o of effectiveOrders) {
      if (o.daysDelta >= 0 || o.status === 'Selesai') {
        onTimeCount += 1;
      }
      if (o.status === 'Selesai') continue;
      if (o.urgency === 'lewat-podd' || o.urgency === 'kritis') {
        urgentCount += 1;
        urgentPrs += Math.max(0, o.qtyPrs - o.printedPrs);
      }
      if (o.csReady === 'N') {
        csCount += 1;
        csPrs += Math.max(0, o.qtyPrs - o.printedPrs);
      }
    }

    return {
      urgentItemCount: urgentCount,
      urgentTotalPrs: urgentPrs,
      csBlockedCount: csCount,
      csBlockedPrs: csPrs,
      effectiveOnTimePct:
        effectiveOrders.length > 0
          ? Math.round((onTimeCount / effectiveOrders.length) * 100)
          : state.adjustments.onTimePoddPct,
    };
  }, [effectiveOrders, state.adjustments.onTimePoddPct]);

  const materialRiskCount = useMemo(
    () => state.materials.filter((m) => m.daysRemaining < 3).length,
    [state.materials]
  );

  const totalBacklogPrs = useMemo(
    () => state.printerGroups.reduce((acc, g) => acc + g.queuePrs, 0),
    [state.printerGroups]
  );

  const maxClearanceGroup = useMemo(() => {
    if (state.printerGroups.length === 0) return EMPTY_PRINTER_GROUP;
    return [...state.printerGroups].sort((a, b) => b.queueDays - a.queueDays)[0] ?? EMPTY_PRINTER_GROUP;
  }, [state.printerGroups]);

  const yesterdayRecord = useMemo(() => {
    if (state.dailyOutputs.length === 0) return EMPTY_DAILY_OUTPUT;
    const fullDays = state.dailyOutputs.filter((d) => !d.isPartial);
    return (
      fullDays[fullDays.length - 1] ??
      state.dailyOutputs[state.dailyOutputs.length - 1] ??
      EMPTY_DAILY_OUTPUT
    );
  }, [state.dailyOutputs]);

  const yesterdayAchievementPct =
    state.dailyOutputs.length > 0 && yesterdayRecord.targetPrs > 0
      ? Math.round((yesterdayRecord.outputPrs / yesterdayRecord.targetPrs) * 100)
      : 0;

  const assignPicToOrder = (orderId: string, picId: string) => {
    const pic = state.pics.find((p) => p.id === picId);
    const existing = state.orders.find((o) => o.id === orderId);
    if (!pic || !existing) return;

    if (pic.primaryGroup !== existing.printerGroup) {
      showToast(
        `Tidak bisa menugaskan ${pic.name} (${pic.primaryGroup}) ke order grup ${existing.printerGroup}.`,
        'warning'
      );
      return;
    }

    const updatedOrder: TrackingOrder = {
      ...existing,
      assignedPicId: picId,
      labelBreakdown: (existing.labelBreakdown ?? []).map((item) =>
        item.printerGroup === pic.primaryGroup && item.status !== 'NO NEED'
          ? { ...item, assignedPicId: picId }
          : item
      ),
    };

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? updatedOrder : o)),
    }));
    if (sheetConfig) setHasUnsyncedSheetChanges(true);
    showToast(`Order dialokasikan ke ${pic.name} (${pic.primaryGroup}).`, 'success');
  };

  const assignPicToLabelComponent = (
    orderId: string,
    category: LabelCategoryKey,
    picId: string
  ) => {
    const pic = state.pics.find((p) => p.id === picId);
    const existing = state.orders.find((o) => o.id === orderId);
    if (!pic || !existing) return;

    const targetComp = (existing.labelBreakdown ?? []).find((c) => c.category === category);
    if (!targetComp) return;

    if (pic.primaryGroup !== targetComp.printerGroup) {
      showToast(
        `Tidak bisa menugaskan ${pic.name} (${pic.primaryGroup}) ke ${category} (khusus printer ${targetComp.printerGroup}).`,
        'warning'
      );
      return;
    }

    const updatedOrder: TrackingOrder = {
      ...existing,
      labelBreakdown: existing.labelBreakdown.map((item) =>
        item.category === category ? { ...item, assignedPicId: picId } : item
      ),
    };

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? updatedOrder : o)),
    }));
    if (sheetConfig) setHasUnsyncedSheetChanges(true);
    showToast(`${category} PO ${existing.poNumber} dialokasikan ke ${pic.name} (${pic.primaryGroup}).`, 'success');
  };

  const logOrderProgress = (orderId: string, addedPrs: number, picId?: string) => {
    if (addedPrs <= 0) return;
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) return;

    if (picId) {
      const actingPic = state.pics.find((p) => p.id === picId);
      const hasMatchingComponent = (order.labelBreakdown ?? []).some(
        (b) => b.status === 'Not ready' && b.printerGroup === actingPic?.primaryGroup
      );
      if (actingPic && actingPic.primaryGroup !== order.printerGroup && !hasMatchingComponent) {
        showToast(
          `${actingPic.name} (${actingPic.primaryGroup}) tidak sesuai dengan grup printer ${order.printerGroup} pada PO ini.`,
          'warning'
        );
        return;
      }
    }

    const remainingBefore = Math.max(0, order.qtyPrs - order.printedPrs);
    const appliedPrs = Math.min(addedPrs, remainingBefore > 0 ? remainingBefore : addedPrs);
    const nextPrinted = Math.min(order.qtyPrs, order.printedPrs + appliedPrs);
    const completedNow = nextPrinted >= order.qtyPrs && order.status !== 'Selesai';

    setState((prev) => {
      const updatedOrders = prev.orders.map((o) => {
        if (o.id !== orderId) return o;
        return {
          ...o,
          printedPrs: nextPrinted,
          status: nextPrinted >= o.qtyPrs ? ('Selesai' as const) : ('Proses Cetak' as const),
        };
      });

      const updatedGroups = prev.printerGroups.map((g) => {
        if (g.id !== order.printerGroup) return g;
        const nextQueuePrs = Math.max(0, g.queuePrs - appliedPrs);
        return {
          ...g,
          queuePrs: nextQueuePrs,
          queueDays: nextQueuePrs === 0 ? 0 : Math.max(1, Math.round(nextQueuePrs / g.dailyCapacityPrs)),
        };
      });

      const targetPicId = picId ?? order.assignedPicId;
      const latestOutputIdx = prev.dailyOutputs.length - 1;
      const updatedOutputs = prev.dailyOutputs.map((d, idx) => {
        if (idx !== latestOutputIdx) return d;
        const prevPicMap = d.byPic ?? {};
        return {
          ...d,
          outputPrs: d.outputPrs + appliedPrs,
          byGroup: {
            ...d.byGroup,
            [order.printerGroup]: (d.byGroup[order.printerGroup] ?? 0) + appliedPrs,
          },
          byPic: targetPicId
            ? {
                ...prevPicMap,
                [targetPicId]: (prevPicMap[targetPicId] ?? 0) + appliedPrs,
              }
            : prevPicMap,
        };
      });

      const updatedPics = prev.pics.map((p) => {
        if (p.id !== (picId ?? order.assignedPicId)) return p;
        return {
          ...p,
          todayOutputPrs: p.todayOutputPrs + appliedPrs,
        };
      });

      const isUrgent = order.urgency === 'lewat-podd' || order.urgency === 'kritis';
      const nextAdj = completedNow && isUrgent
        ? {
            ...prev.adjustments,
            resolvedUrgentCount: prev.adjustments.resolvedUrgentCount + 1,
            resolvedUrgentPrs: prev.adjustments.resolvedUrgentPrs + order.qtyPrs,
            addedTodayOutputPrs: prev.adjustments.addedTodayOutputPrs + appliedPrs,
          }
        : {
            ...prev.adjustments,
            addedTodayOutputPrs: prev.adjustments.addedTodayOutputPrs + appliedPrs,
          };

      if (sheetConfig) setHasUnsyncedSheetChanges(true);

      return {
        ...prev,
        orders: updatedOrders,
        printerGroups: updatedGroups,
        dailyOutputs: updatedOutputs,
        pics: updatedPics,
        adjustments: nextAdj,
      };
    });

    showToast(
      `Output ${appliedPrs.toLocaleString('id-ID')} prs disimpan untuk ${order.poNumber}.`,
      'success'
    );
  };

  const markOrderCompleted = (orderId: string, actingPicId?: string) => {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order || order.status === 'Selesai') return;
    const actingPic = actingPicId ? state.pics.find((p) => p.id === actingPicId) : undefined;

    if (actingPic) {
      const ownNotReady = (order.labelBreakdown ?? []).filter(
        (item) => item.status === 'Not ready' && item.printerGroup === actingPic.primaryGroup
      );
      if (ownNotReady.length === 0 && order.printerGroup !== actingPic.primaryGroup) {
        showToast(
          `Tidak ada label grup ${actingPic.primaryGroup} yang belum selesai pada PO ${order.poNumber}.`,
          'warning'
        );
        return;
      }

      const printDateStr = new Date().toLocaleDateString('en-US');
      const updatedBreakdown = (order.labelBreakdown ?? []).map((item) =>
        item.status === 'Not ready' && item.printerGroup === actingPic.primaryGroup
          ? { ...item, status: 'Printed' as const, printDate: printDateStr }
          : item
      );
      const remainingNotReady = updatedBreakdown.filter((item) => item.status === 'Not ready').length;

      if (remainingNotReady > 0) {
        const partialOrder: TrackingOrder = {
          ...order,
          labelBreakdown: updatedBreakdown,
          status: 'Proses Cetak',
        };
        setState((prev) => ({
          ...prev,
          orders: prev.orders.map((o) => (o.id === orderId ? partialOrder : o)),
        }));
        if (sheetConfig) setHasUnsyncedSheetChanges(true);
        showToast(
          `Komponen grup ${actingPic.primaryGroup} PO ${order.poNumber} selesai; label grup lain masih menunggu PIC-nya.`,
          'success'
        );
        return;
      }

      setState((prev) => ({
        ...prev,
        orders: prev.orders.map((o) =>
          o.id === orderId ? { ...o, labelBreakdown: updatedBreakdown } : o
        ),
      }));
      const remaining = Math.max(0, order.qtyPrs - order.printedPrs);
      logOrderProgress(orderId, remaining > 0 ? remaining : order.qtyPrs, actingPicId);
      return;
    }

    const printDateStr = new Date().toLocaleDateString('en-US');
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              labelBreakdown: (o.labelBreakdown ?? []).map((item) =>
                item.status === 'Not ready'
                  ? { ...item, status: 'Printed' as const, printDate: printDateStr }
                  : item
              ),
            }
          : o
      ),
    }));
    const remaining = Math.max(0, order.qtyPrs - order.printedPrs);
    logOrderProgress(orderId, remaining > 0 ? remaining : order.qtyPrs);
  };

  const markLabelComponentPrinted = (
    orderId: string,
    category: LabelCategoryKey,
    actingPicId?: string
  ) => {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) return;
    const comp = order.labelBreakdown.find((c) => c.category === category);
    if (!comp || comp.status !== 'Not ready') return;

    if (actingPicId) {
      const actingPic = state.pics.find((p) => p.id === actingPicId);
      if (actingPic && actingPic.primaryGroup !== comp.printerGroup) {
        showToast(
          `${category} (${comp.itemCode}) khusus printer ${comp.printerGroup}, bukan ${actingPic.name} (${actingPic.primaryGroup}).`,
          'warning'
        );
        return;
      }
    }

    const printDateStr = new Date().toLocaleDateString('en-US');
    const updatedBreakdown = order.labelBreakdown.map((c) =>
      c.category === category ? { ...c, status: 'Printed' as const, printDate: printDateStr } : c
    );
    const remainingNotReady = updatedBreakdown.filter((c) => c.status === 'Not ready').length;
    const updatedOrder: TrackingOrder = {
      ...order,
      labelBreakdown: updatedBreakdown,
      status: remainingNotReady === 0 ? 'Selesai' : 'Proses Cetak',
      printedPrs: remainingNotReady === 0 ? order.qtyPrs : order.printedPrs,
    };

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? updatedOrder : o)),
    }));
    if (sheetConfig) setHasUnsyncedSheetChanges(true);

    showToast(
      `${category} (${comp.itemCode}) PO ${order.poNumber} ditandai Printed.`,
      'success'
    );
  };

  const escalateOrResolveCs = (orderId: string, action: 'approve' | 'escalate') => {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) return;

    if (action === 'escalate') {
      const updatedOrder: TrackingOrder = {
        ...order,
        notes: 'Dieskalasi ke CS Lead (Target respons < 2 jam)',
      };
      setState((prev) => ({
        ...prev,
        orders: prev.orders.map((o) => (o.id === orderId ? updatedOrder : o)),
      }));
      if (sheetConfig) setHasUnsyncedSheetChanges(true);
      showToast(`Eskalasi CS dikirim untuk ${order.poNumber} (${order.buyer}).`, 'warning');
      return;
    }

    const updatedOrder: TrackingOrder = {
      ...order,
      csReady: 'Y',
      status: 'Antre',
      notes: 'Artwork CS disetujui — siap cetak',
    };

    setState((prev) => {
      const nextAdj =
        order.csReady === 'N'
          ? {
              ...prev.adjustments,
              resolvedCsCount: prev.adjustments.resolvedCsCount + 1,
              resolvedCsPrs: prev.adjustments.resolvedCsPrs + order.qtyPrs,
            }
          : prev.adjustments;

      if (sheetConfig) setHasUnsyncedSheetChanges(true);

      return {
        ...prev,
        orders: prev.orders.map((o) => (o.id === orderId ? updatedOrder : o)),
        adjustments: nextAdj,
      };
    });
    showToast(`CS = Y disetujui untuk ${order.poNumber}. Order siap cetak.`, 'success');
  };

  const flagOrderHambatan = (
    orderId: string,
    type: 'Hambatan CS' | 'Hambatan Material',
    note: string
  ) => {
    setState((prev) => {
      const nextOrders = prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status: type,
              csReady: type === 'Hambatan CS' ? 'N' : o.csReady,
              notes: note || o.notes,
            }
          : o
      );
      if (sheetConfig) setHasUnsyncedSheetChanges(true);
      return { ...prev, orders: nextOrders };
    });
    showToast(`Kendala (${type}) dilaporkan ke Planner.`, 'warning');
  };

  const requestMaterialRestock = (materialCode: string) => {
    setState((prev) => {
      const nextMaterials = prev.materials.map((m) =>
        m.code === materialCode ? { ...m, restockRequested: true } : m
      );
      if (sheetConfig) setHasUnsyncedSheetChanges(true);
      return { ...prev, materials: nextMaterials };
    });
    showToast(`PR restock dibuat untuk ${materialCode}.`, 'info');
  };

  const receiveMaterialRestock = (materialCode: string, addedQty: number) => {
    if (addedQty <= 0) return;
    setState((prev) => {
      const nextMaterials = prev.materials.map((m) => {
        if (m.code !== materialCode) return m;
        const nextStock = m.stockQty + addedQty;
        return {
          ...m,
          stockQty: nextStock,
          daysRemaining: Number((nextStock / m.dailyBurn).toFixed(1)),
          restockRequested: false,
        };
      });
      if (sheetConfig) setHasUnsyncedSheetChanges(true);
      return { ...prev, materials: nextMaterials };
    });
    showToast(`Stok ${materialCode} bertambah +${addedQty.toLocaleString('id-ID')}.`, 'success');
  };

  const reallocateGroupCapacity = (
    fromGroup: PrinterGroupId,
    toGroup: PrinterGroupId,
    amountPrs: number
  ) => {
    if (fromGroup === toGroup || amountPrs <= 0) return;
    setState((prev) => {
      const nextGroups = prev.printerGroups.map((g) => {
        if (g.id === fromGroup) {
          const nextPrs = Math.max(0, g.queuePrs - amountPrs);
          return { ...g, queuePrs: nextPrs, queueDays: nextPrs === 0 ? 0 : Math.max(1, Math.round(nextPrs / g.dailyCapacityPrs)) };
        }
        if (g.id === toGroup) {
          const nextPrs = g.queuePrs + amountPrs;
          return { ...g, queuePrs: nextPrs, queueDays: nextPrs === 0 ? 0 : Math.max(1, Math.round(nextPrs / g.dailyCapacityPrs)) };
        }
        return g;
      });
      if (sheetConfig) setHasUnsyncedSheetChanges(true);
      return { ...prev, printerGroups: nextGroups };
    });
    showToast(
      `Beban ${amountPrs.toLocaleString('id-ID')} prs dialihkan dari ${fromGroup} ke ${toGroup}.`,
      'success'
    );
  };

  const addDailyOutputEntry = (
    group: PrinterGroupId,
    addedPrs: number,
    downtimeMinutes: number,
    note: string
  ) => {
    if (addedPrs <= 0) return;
    setState((prev) => {
      const now = new Date();
      const isoToday = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      const existingToday = prev.dailyOutputs.find((d) => d.isoDate === isoToday);
      let nextOutputs: DailyOutputRecord[];
      if (existingToday) {
        nextOutputs = prev.dailyOutputs.map((d) =>
          d.isoDate === isoToday
            ? {
                ...d,
                outputPrs: d.outputPrs + addedPrs,
                downtimeMinutes: d.downtimeMinutes + downtimeMinutes,
                note: note ? (d.note ? `${d.note}; ${note}` : note) : d.note,
                byGroup: {
                  ...d.byGroup,
                  [group]: (d.byGroup[group] ?? 0) + addedPrs,
                },
              }
            : d
        );
      } else {
        const newDay: DailyOutputRecord = {
          dateLabel: formatShortDateId(now),
          isoDate: isoToday,
          outputPrs: addedPrs,
          targetPrs: DAILY_CAPACITY_TARGET_PRS,
          isPartial: true,
          downtimeMinutes,
          note: note || 'Input manual produksi',
          byGroup: {
            ADTP: group === 'ADTP' ? addedPrs : 0,
            'Snap 700': group === 'Snap 700' ? addedPrs : 0,
            'Snap 500': group === 'Snap 500' ? addedPrs : 0,
            RFID: group === 'RFID' ? addedPrs : 0,
          },
          byPic: {},
          lossReasonsByGroup: {},
          lossReasonsByPic: {},
        };
        nextOutputs = [...prev.dailyOutputs.slice(-13), newDay];
      }
      const nextGroups = prev.printerGroups.map((g) => {
        if (g.id !== group) return g;
        const nextPrs = Math.max(0, g.queuePrs - addedPrs);
        return { ...g, queuePrs: nextPrs, queueDays: nextPrs === 0 ? 0 : Math.max(1, Math.round(nextPrs / Math.max(1, g.dailyCapacityPrs))) };
      });
      if (sheetConfig) setHasUnsyncedSheetChanges(true);
      return {
        ...prev,
        dailyOutputs: nextOutputs,
        printerGroups: nextGroups,
      };
    });
    showToast(`Output ${group} (+${addedPrs.toLocaleString('id-ID')} prs) berhasil disimpan.`, 'success');
  };

  const updateDailyLossReason = (
    isoDate: string,
    targetType: 'pic' | 'group',
    targetId: string,
    reason: string
  ) => {
    const trimmed = reason.trim();
    setState((prev) => {
      const nextOutputs = prev.dailyOutputs.map((d) => {
        if (d.isoDate !== isoDate) return d;
        if (targetType === 'pic') {
          const nextPicReasons = { ...(d.lossReasonsByPic ?? {}) };
          if (trimmed) {
            nextPicReasons[targetId] = trimmed;
          } else {
            delete nextPicReasons[targetId];
          }
          return { ...d, lossReasonsByPic: nextPicReasons };
        }
        const nextGroupReasons = { ...(d.lossReasonsByGroup ?? {}) };
        if (trimmed) {
          nextGroupReasons[targetId as PrinterGroupId] = trimmed;
        } else {
          delete nextGroupReasons[targetId as PrinterGroupId];
        }
        return { ...d, lossReasonsByGroup: nextGroupReasons };
      });
      if (sheetConfig) setHasUnsyncedSheetChanges(true);
      return { ...prev, dailyOutputs: nextOutputs };
    });
    showToast(trimmed ? `Catatan loss (${trimmed}) disimpan.` : 'Catatan loss dihapus.', 'info');
  };

  const commitImport = async (
    apply: (current: PersistedState) => PersistedState,
    fileSha256?: string,
  ) => {
    const previousUpload = fileSha256
      ? stateRef.current.uploadHistory.find((entry) => entry.fileSha256 === fileSha256)
      : undefined;
    if (previousUpload) {
      throw new Error(`File Excel ini sudah diunggah sebagai “${previousUpload.filename}”.`);
    }
    if (database) {
      if (database.role !== 'editor') throw new Error('Akun ini memiliki akses lihat saja.');
      databaseRevision.current = await saveDatabaseDashboard(
        databaseRevision.current,
        apply(stateRef.current)
      );
    }
    setState(apply);
  };

  const importParsedTrackingReport = async (filename: string, parsed: ParsedTrackingResult, fileSha256?: string) => {
    const now = new Date();
    const dateShort = formatShortDateId(now);
    const newEntry: UploadHistoryItem = {
      id: `upl-${Date.now()}`,
      filename,
      fileSha256,
      uploadedAt: formatUploadTimestampId(now),
      reportDateLabel: dateShort,
      rowsProcessed: parsed.summary.totalRows,
      uploadedBy: 'Manajemen / PPIC',
      status: 'Sukses',
    };

    const baseGroups: PrinterGroupSummary[] =
      state.printerGroups.length > 0
        ? state.printerGroups
        : DEFAULT_PRINTER_GROUP_SPECS.map((spec) => ({
            id: spec.id,
            name: spec.name,
            machinesActive: 1,
            machinesTotal: 1,
            dailyCapacityPrs: spec.defaultDailyCapacityPrs,
            queuePrs: 0,
            queueDays: 0,
            colorClass: spec.colorClass,
            hexColor: spec.hexColor,
          }));

    const nextPrinterGroups = baseGroups.map((g) => {
      const nextPrs = parsed.summary.groupQueues[g.id] ?? 0;
      const cap = Math.max(1, g.dailyCapacityPrs);
      return {
        ...g,
        queuePrs: nextPrs,
        queueDays: nextPrs === 0 ? 0 : Math.max(1, Math.round(nextPrs / cap)),
      };
    });

    const nextAdjustments: DashboardBaselineAdjustments = {
      resolvedUrgentCount: 0,
      resolvedUrgentPrs: 0,
      resolvedCsCount: 0,
      resolvedCsPrs: 0,
      addedTodayOutputPrs: state.adjustments.addedTodayOutputPrs,
      trackingDateLabel: dateShort,
      trackingDaysOld: 0,
      isDataStale: false,
      onTimePoddPct: parsed.summary.onTimePoddPct,
      activeTrackingRows: parsed.summary.totalRows,
      hasUploadedLiveTracking: true,
    };

    const enrichedOrders = parsed.orders.map((o) => enrichOrderWithDefaultPics(o, state.pics));

    await commitImport((prev) => ({
      ...prev,
      orders: enrichedOrders,
      printerGroups: nextPrinterGroups,
      uploadHistory: [newEntry, ...prev.uploadHistory],
      adjustments: nextAdjustments,
    }), fileSha256);

    if (sheetConfig) {
      setHasUnsyncedSheetChanges(true);
      setPendingSheetConfirmation({
        kind: 'save-sheet',
        reason: `File ${filename} berhasil dimuat ke dashboard. Apakah Anda ingin menyimpan perubahan ini ke Google Sheets sekarang?`,
      });
    }

    showToast(
      `File ${filename} berhasil dimuat (${parsed.summary.totalRows.toLocaleString('id-ID')} PO).`,
      'success'
    );
  };

  const importDailyOutputReport = async (filename: string, parsed: ParsedDailyOutputResult, fileSha256?: string) => {
    const now = new Date();
    const dateShort = formatShortDateId(now);
    const newEntry: UploadHistoryItem = {
      id: `upl-daily-${Date.now()}`,
      filename,
      fileSha256,
      uploadedAt: formatUploadTimestampId(now),
      reportDateLabel: parsed.latestDateLabel,
      rowsProcessed: parsed.rowCount,
      uploadedBy: 'Manajemen / PPIC',
      status: 'Sukses',
    };

    const latestDay = parsed.dailyOutputs[parsed.dailyOutputs.length - 1];
    const basePics = (() => {
      if (!parsed.detectedPics || parsed.detectedPics.length === 0) return state.pics;
      const byId = new Map<string, PicOperator>(state.pics.map((p) => [p.id, p]));
      const byName = new Map<string, PicOperator>(state.pics.map((p) => [p.name.toLowerCase(), p]));
      const merged = [...state.pics];
      for (const dp of parsed.detectedPics) {
        const match = byId.get(dp.id) ?? byName.get(dp.name.toLowerCase());
        if (!match) {
          merged.push(dp);
        }
      }
      return merged;
    })();

    const nextPics = latestDay?.byPic
      ? basePics.map((p) => {
          const outVal = latestDay.byPic?.[p.id];
          return typeof outVal === 'number'
            ? {
                ...p,
                todayOutputPrs: outVal,
                efficiencyPct: Math.min(130, Math.round((outVal / Math.max(1, p.dailyTargetPrs)) * 100)),
              }
            : p;
        })
      : basePics;

    const nextAdjustments: DashboardBaselineAdjustments = {
      ...state.adjustments,
      trackingDateLabel: dateShort,
      trackingDaysOld: 0,
      isDataStale: false,
      addedTodayOutputPrs: latestDay?.outputPrs ?? state.adjustments.addedTodayOutputPrs,
    };

    await commitImport((prev) => ({
      ...prev,
      dailyOutputs: parsed.dailyOutputs,
      pics: nextPics,
      uploadHistory: [newEntry, ...prev.uploadHistory],
      adjustments: nextAdjustments,
    }), fileSha256);

    if (sheetConfig) {
      setHasUnsyncedSheetChanges(true);
      setPendingSheetConfirmation({
        kind: 'save-sheet',
        reason: `Daily Output (${filename}) berhasil dimuat. Apakah Anda ingin menyimpan pembaruan ke Google Sheets sekarang?`,
      });
    }

    showToast(
      `Daily Output (${filename}) diperbarui (${parsed.dailyOutputs.length} hari kerja).`,
      'success'
    );
  };

  const importPrinterMaterialReport = async (
    filename: string,
    parsed: ParsedPrinterMaterialResult,
    fileSha256?: string
  ) => {
    const now = new Date();
    const newEntry: UploadHistoryItem = {
      id: `upl-mat-${Date.now()}`,
      filename,
      fileSha256,
      uploadedAt: formatUploadTimestampId(now),
      reportDateLabel: formatShortDateId(now),
      rowsProcessed: parsed.materials.length + parsed.pics.length,
      uploadedBy: 'Manajemen / PPIC',
      status: 'Sukses',
    };

    const nextMaterials = parsed.materials.length > 0 ? parsed.materials : state.materials;
    const nextPics = parsed.pics.length > 0 ? parsed.pics : state.pics;
    const baseGroupsForPrinter: PrinterGroupSummary[] =
      state.printerGroups.length > 0
        ? state.printerGroups
        : DEFAULT_PRINTER_GROUP_SPECS.map((spec) => ({
            id: spec.id,
            name: spec.name,
            machinesActive: 0,
            machinesTotal: 0,
            dailyCapacityPrs: spec.defaultDailyCapacityPrs,
            queuePrs: 0,
            queueDays: 0,
            colorClass: spec.colorClass,
            hexColor: spec.hexColor,
          }));

    const nextGroups = baseGroupsForPrinter.map((g) => {
      const capInfo = parsed.groupCapacities[g.id];
      if (!capInfo) return g;
      return {
        ...g,
        machinesActive: capInfo.active,
        machinesTotal: capInfo.total,
        dailyCapacityPrs: capInfo.dailyCapacityPrs,
        queueDays: g.queuePrs === 0 ? 0 : Math.max(1, Math.round(g.queuePrs / Math.max(1, capInfo.dailyCapacityPrs))),
      };
    });

    await commitImport((prev) => ({
      ...prev,
      materials: nextMaterials,
      pics: nextPics,
      printerGroups: nextGroups,
      uploadHistory: [newEntry, ...prev.uploadHistory],
    }), fileSha256);

    if (sheetConfig) {
      setHasUnsyncedSheetChanges(true);
      setPendingSheetConfirmation({
        kind: 'save-sheet',
        reason: `Stok Material & Master Printer (${filename}) berhasil dimuat. Apakah Anda ingin menyimpan ke Google Sheets sekarang?`,
      });
    }

    showToast(
      `Stok Material & Master Printer (${filename}) diperbarui (${nextMaterials.length} material, ${nextPics.length} PIC).`,
      'success'
    );
  };

  const importPythonBundle = async (filename: string, bundle: PythonDashboardBundle) => {
    const now = new Date();
    const dateShort = formatShortDateId(now);
    const newEntry: UploadHistoryItem = {
      id: `upl-py-${Date.now()}`,
      filename,
      uploadedAt: formatUploadTimestampId(now),
      reportDateLabel: bundle.adjustments?.trackingDateLabel ?? dateShort,
      rowsProcessed: bundle.orders.length,
      uploadedBy: 'Python ETL Pipeline',
      status: 'Sukses',
    };

    const nextPrinterGroups = bundle.printerGroups?.length ? bundle.printerGroups : state.printerGroups;
    const nextDailyOutputs = bundle.dailyOutputs?.length ? bundle.dailyOutputs : state.dailyOutputs;
    const nextMaterials = bundle.materials?.length ? bundle.materials : state.materials;
    const nextPics = bundle.pics?.length ? bundle.pics : state.pics;
    const enrichedBundleOrders = bundle.orders.map((o) => enrichOrderWithDefaultPics(o, nextPics));
    const nextAdjustments: DashboardBaselineAdjustments = bundle.adjustments ?? {
      ...state.adjustments,
      trackingDateLabel: dateShort,
      trackingDaysOld: 0,
      isDataStale: false,
      activeTrackingRows: enrichedBundleOrders.length,
      hasUploadedLiveTracking: true,
    };

    await commitImport((prev) => ({
      ...prev,
      orders: enrichedBundleOrders,
      printerGroups: nextPrinterGroups,
      dailyOutputs: nextDailyOutputs,
      materials: nextMaterials,
      pics: nextPics,
      uploadHistory: [newEntry, ...prev.uploadHistory],
      adjustments: nextAdjustments,
    }));

    if (sheetConfig) {
      setHasUnsyncedSheetChanges(true);
      setPendingSheetConfirmation({
        kind: 'save-sheet',
        reason: `Bundle Python ETL (${filename}) berhasil dimuat. Apakah Anda ingin menyimpan seluruh tab data ke Google Sheets sekarang?`,
      });
    }

    showToast(
      `Bundle Python ETL (${filename}) diterapkan (${bundle.orders.length.toLocaleString('id-ID')} order).`,
      'success'
    );
  };

  const uploadTrackingReport = (filename: string, rowCount: number) => {
    const now = new Date();
    const dateShort = formatShortDateId(now);
    const newEntry: UploadHistoryItem = {
      id: `upl-${Date.now()}`,
      filename,
      uploadedAt: formatUploadTimestampId(now),
      reportDateLabel: dateShort,
      rowsProcessed: rowCount,
      uploadedBy: 'Manajemen / PPIC',
      status: 'Sukses',
    };
    const nextAdjustments: DashboardBaselineAdjustments = {
      ...state.adjustments,
      trackingDateLabel: dateShort,
      trackingDaysOld: 0,
      isDataStale: false,
      activeTrackingRows: rowCount,
    };
    setState((prev) => ({
      ...prev,
      uploadHistory: [newEntry, ...prev.uploadHistory],
      adjustments: nextAdjustments,
    }));
    if (sheetConfig) setHasUnsyncedSheetChanges(true);
    showToast(`Tracking Report (${filename}) berhasil diperbarui.`, 'success');
  };

  const resetAllData = () => {
    const fresh: PersistedState = {
      orders: INITIAL_ORDERS,
      printerGroups: INITIAL_PRINTER_GROUPS,
      dailyOutputs: INITIAL_DAILY_OUTPUTS,
      materials: INITIAL_MATERIALS,
      pics: INITIAL_PICS,
      uploadHistory: INITIAL_UPLOAD_HISTORY,
      adjustments: INITIAL_ADJUSTMENTS,
      priorityDateBasis: 'podd',
      holidays: DEFAULT_INDONESIAN_HOLIDAYS,
    };
    setState(fresh);
    localStorage.removeItem(STORAGE_KEY);
    localStorage.removeItem(ORDERS_STORAGE_KEY);
    LEGACY_STORAGE_KEYS.forEach((k) => localStorage.removeItem(k));
    if (sheetConfig) setHasUnsyncedSheetChanges(true);
    showToast('Seluruh data lokal telah dibersihkan. Silakan unggah file baru atau muat data dari Google Sheets.', 'info');
  };

  const value: ControlSystemContextValue = {
    ...state,
    orders: effectiveOrders,
    priorityBasisLabel: state.priorityDateBasis === 'lpd' ? 'LPD' : 'PODD',
    setPriorityDateBasis,
    workingDaysPerWeek: WORKING_DAYS_PER_WEEK,
    todayIso,
    todayCalendarStatus,
    holidayIsoSet,
    addHoliday,
    removeHoliday,
    resetHolidaysToNational,
    effectiveOnTimePct: liveMetrics.effectiveOnTimePct,
    activeSection,
    setActiveSection,
    selectedPicId,
    setSelectedPicId,
    labelCategoryFilter,
    setLabelCategoryFilter,
    toast,
    dismissToast,
    canImport: !database || database.role === 'editor',
    usesSupabase: Boolean(database),
    showToast,
    googleUser,
    hasSheetsAccessToken,
    sheetConfig,
    hasUnsyncedSheetChanges,
    isSheetsBusy,
    pendingSheetConfirmation,
    signInWithGoogle,
    signOutGoogle,
    connectExistingSpreadsheet,
    disconnectSpreadsheet,
    requestCreateSpreadsheet,
    requestSaveToSpreadsheet,
    requestLoadFromSpreadsheet,
    confirmPendingSheetAction,
    cancelPendingSheetAction,
    urgentItemCount: liveMetrics.urgentItemCount,
    urgentTotalPrs: liveMetrics.urgentTotalPrs,
    csBlockedCount: liveMetrics.csBlockedCount,
    csBlockedPrs: liveMetrics.csBlockedPrs,
    materialRiskCount,
    totalBacklogPrs,
    maxClearanceGroup,
    yesterdayRecord,
    yesterdayAchievementPct,
    assignPicToOrder,
    assignPicToLabelComponent,
    logOrderProgress,
    markOrderCompleted,
    markLabelComponentPrinted,
    escalateOrResolveCs,
    flagOrderHambatan,
    requestMaterialRestock,
    receiveMaterialRestock,
    reallocateGroupCapacity,
    addDailyOutputEntry,
    updateDailyLossReason,
    importParsedTrackingReport,
    importDailyOutputReport,
    importPrinterMaterialReport,
    importPythonBundle,
    uploadTrackingReport,
    resetAllData,
  };

  return <ControlSystemContext.Provider value={value}>{children}</ControlSystemContext.Provider>;
}

export function useControlSystem() {
  const ctx = useContext(ControlSystemContext);
  if (!ctx) {
    throw new Error('useControlSystem must be used inside ControlSystemProvider');
  }
  return ctx;
}

export { CAPACITY_LIMIT_DAYS, DAILY_CAPACITY_TARGET_PRS };
