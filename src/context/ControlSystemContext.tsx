import type { PrintBatchItem, PrintBatchResult } from '../utils/printBatch';
import { reconcile, mergeDays, reconcilePics, matKey, wibDate, type Spare, type Summary } from '../utils/importPolicy';
type Review = {summary:Summary; reportDay:string; reviewed:true; dailyPrintCoverage?: boolean};
import { estimatePoddQueueRisk, excludeKnownSupplierLabels } from '../utils/printQueue';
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
import {
  canImportForRole, dashboardDatabase, dashboardRpc, finishTrackingUpload, loadDatabaseDashboard,
  prepareTrackingUpload, saveDatabaseDashboard, type DatabaseDashboard,
  type DatabaseRole, type TrackingUploadAttempt,
} from '../services/dashboardDatabase';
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
  spares?: Spare[];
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
  importBase: PersistedState;
  revision: number;
  restoreVersion: (target:number,expected:number)=>Promise<void>;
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
  saveCsCorrections: (corrections: Record<string, 'Y' | 'N'>) => Promise<void>;
  canManageOperations: boolean;
  poddQueueRisk: ReadonlyMap<PrinterGroupId, number>;
  databaseRole?: DatabaseRole;
  usesSupabase: boolean;
  syncStatus: 'connecting' | 'realtime' | 'polling' | 'offline';
  searchAdditionalPrint: (query: string) => Promise<PrintBatchItem[]>;
  submitPrintBatch: (items: PrintBatchItem[]) => Promise<PrintBatchResult>;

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
  importParsedTrackingReport: (filename: string, parsed: ParsedTrackingResult, fileSha256: string, review: Review) => Promise<void>;
  importDailyOutputReport: (filename: string, parsed: ParsedDailyOutputResult, fileSha256: string, review: Review) => Promise<void>;
  importPrinterMaterialReport: (filename: string, parsed: ParsedPrinterMaterialResult, fileSha256: string, review: Review) => Promise<void>;
  importPythonBundle: (filename: string, bundle: PythonDashboardBundle, fileSha256:string, review:Review) => Promise<void>;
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
  date = new Date(date.getTime()+(420+date.getTimezoneOffset())*60000);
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
        spares: parsed.spares,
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
  const databaseWritePending = useRef(false);
  const needsDatabaseRefresh = useRef(false);
  const syncRequest = useRef<() => void>(() => {});
  const localPreferenceEdits = useRef({ priority: false, holidays: false });
  const mergeSyncedPreferences = (payload: PersistedState): PersistedState => ({
    ...payload,
    ...(localPreferenceEdits.current.priority ? { priorityDateBasis: stateRef.current.priorityDateBasis } : {}),
    ...(localPreferenceEdits.current.holidays ? { holidays: stateRef.current.holidays } : {}),
  });
  const [syncStatus, setSyncStatus] = useState<'connecting' | 'realtime' | 'polling' | 'offline'>('connecting');
  const trackingAttempts = useRef(new Map<string, TrackingUploadAttempt>());
  const [activeSection, setActiveSection] = useState<NavSectionId>(database?.role === 'pic' ? 'mode-pic' : 'executive-dashboard');
  const [selectedPicId, setSelectedPicId] = useState<string>(() => database?.picId ?? state.pics[0]?.id ?? '');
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

  // Subscribe only to the small revision signal, then read the authorized snapshot.
  // Poll as fallback and after tab focus. Never overwrite a pending local save.
  useEffect(() => {
    if (!database || !dashboardDatabase) return;
    const client = dashboardDatabase;
    let disposed = false, reading = false, realtime = false;
    let lastDay = wibDate();
    let retry: ReturnType<typeof setTimeout> | undefined;
    const sync = async () => {
      if (disposed || reading || databaseWritePending.current) return;
      reading = true;
      try {
        const { data: signal, error } = await client.from('pgd_dashboard_revision').select('revision').eq('id', true).single();
        if (error || !signal) throw error ?? new Error('Sinyal sinkronisasi belum tersedia.');
        if (disposed || databaseWritePending.current) return;
        const currentDay = wibDate();
        if (signal.revision > databaseRevision.current || needsDatabaseRefresh.current || currentDay !== lastDay) {
          const latest = await loadDatabaseDashboard();
          if (disposed || databaseWritePending.current || latest.revision < databaseRevision.current) return;
          if (latest.role !== database.role || latest.picId !== database.picId || latest.printerGroup !== database.printerGroup) {
            window.location.reload();
            return;
          }
          if (latest.payload) {
            databaseRevision.current = latest.revision;
            needsDatabaseRefresh.current = false;
            const synced = mergeSyncedPreferences(latest.payload);
            stateRef.current = synced;
            setState(synced);
            lastDay = currentDay;
          }
        }
        if (!disposed) setSyncStatus(realtime ? 'realtime' : 'polling');
      } catch {
        if (!disposed) setSyncStatus('offline');
      } finally {
        reading = false;
      }
    };
    const request = () => {
      if (disposed) return;
      clearTimeout(retry);
      retry = setTimeout(() => { void sync(); }, 300);
    };
    syncRequest.current = request;
    const channel = client.channel('pgd-dashboard-revision')
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'pgd_dashboard_revision' }, request)
      .subscribe(status => {
        if (disposed) return;
        realtime = status === 'SUBSCRIBED';
        setSyncStatus(realtime ? 'realtime' : 'polling');
        request();
      });
    const timer = setInterval(() => { if (!document.hidden) request(); }, 15000);
    window.addEventListener('focus', request);
    document.addEventListener('visibilitychange', request);
    window.addEventListener('online', request);
    request();
    return () => {
      disposed = true;
      clearInterval(timer);
      clearTimeout(retry);
      window.removeEventListener('focus', request);
      document.removeEventListener('visibilitychange', request);
      window.removeEventListener('online', request);
      syncRequest.current = () => {};
      void client.removeChannel(channel);
    };
  }, [database]);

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
        projectOrderForPriorityBasis(excludeKnownSupplierLabels(o), state.priorityDateBasis, {
          workdayMode: true,
          holidayIsoSet,
          referenceIso: todayIso,
        })
      ),
    [state.orders, state.priorityDateBasis, holidayIsoSet, todayIso]
  );

  const poddQueueRisk = useMemo(
    () => estimatePoddQueueRisk(effectiveOrders, state.printerGroups, todayIso, holidayIsoSet),
    [effectiveOrders, state.printerGroups, todayIso, holidayIsoSet],
  );

  const addHoliday = (isoDate: string, label: string) => {
    const cleanDate = isoDate.trim();
    const cleanLabel = label.trim() || 'Hari Libur / Cuti Bersama';
    if (!isValidIsoDate(cleanDate)) {
      showToast('Format tanggal merah tidak valid. Gunakan format tanggal yang benar.', 'warning');
      return;
    }
    localPreferenceEdits.current.holidays = true;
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
    localPreferenceEdits.current.holidays = true;
    setState((prev) => ({
      ...prev,
      holidays: prev.holidays.filter((h) => h.isoDate !== isoDate),
    }));
    if (sheetConfig) setHasUnsyncedSheetChanges(true);
    showToast(`Tanggal merah ${isoDate} dihapus dari daftar hari libur.`, 'info');
  };

  const resetHolidaysToNational = () => {
    localPreferenceEdits.current.holidays = true;
    setState((prev) => ({
      ...prev,
      holidays: DEFAULT_INDONESIAN_HOLIDAYS,
    }));
    if (sheetConfig) setHasUnsyncedSheetChanges(true);
    showToast('Daftar tanggal merah dipulihkan ke Kalender Hari Libur Nasional Indonesia.', 'info');
  };

  const setPriorityDateBasis = (basis: PriorityDateBasis) => {
    if (state.priorityDateBasis === basis) return;
    localPreferenceEdits.current.priority = true;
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

  const runDatabaseWrite = async (write: () => Promise<void>) => {
    if (databaseWritePending.current) throw new Error('Tunggu sampai penyimpanan sebelumnya selesai.');
    databaseWritePending.current = true;
    try {
      await write();
    } finally {
      databaseWritePending.current = false;
      if (database) {
        needsDatabaseRefresh.current = true;
        syncRequest.current();
      }
    }
  };

  const searchAdditionalPrint = (query: string) => {
    if (database?.role !== 'pic') return Promise.reject(new Error('Hanya akun PIC yang dapat mencari Additional Print.'));
    return dashboardRpc<PrintBatchItem[]>('pgd_search_additional_print', { p_query: query });
  };

  const submitPrintBatch = async (items: PrintBatchItem[]): Promise<PrintBatchResult> => {
    if (database?.role !== 'pic') throw new Error('Hanya akun PIC yang dapat submit print.');
    let result: PrintBatchResult | undefined;
    await runDatabaseWrite(async () => {
      result = await dashboardRpc<PrintBatchResult>('pgd_submit_print_batch', {
        p_expected_revision: databaseRevision.current,
        p_items: items.map(({ id, remaining, additional }) => ({ id, remaining, additional })),
      });
      databaseRevision.current = result.revision;
      // Read the server's canonical quantities and today totals. A failed read is not a failed write.
      try {
        const latest = await loadDatabaseDashboard();
        if (latest.payload && latest.revision >= databaseRevision.current) {
          databaseRevision.current = latest.revision;
          const synced = mergeSyncedPreferences(latest.payload);
          stateRef.current = synced;
          setState(synced);
        }
      } catch { /* background revision sync will retry */ }
    });
    if (!result) throw new Error('Hasil penyimpanan belum diterima. Periksa dashboard sebelum submit ulang.');
    showToast(`${result.completed} order · ${result.outputPrs.toLocaleString('id-ID')} prs tersimpan.`, 'success');
    return result;
  };

  const commitOperation = async (
    action: string, entityId: string, collection: 'orders' | 'materials' | 'dailyOutputs',
    apply: (previous: PersistedState) => PersistedState,
  ) => {
    try {
      if (database) {
        await runDatabaseWrite(async () => {
          const next = apply(stateRef.current);
          const entity = collection === 'orders' ? next.orders.find((order) => order.id === entityId)
            : collection === 'materials' ? next.materials.find((item) => item.code === entityId)
            : next.dailyOutputs.find((day) => day.isoDate === entityId);
          const related = action === 'daily_output_recorded'
            ? { dailyOutputs: next.dailyOutputs, printerGroups: next.printerGroups,
                ...(databaseRevision.current === 0 ? { initial: next } : {}) }
            : action === 'cs_approved' ? { adjustments: next.adjustments }
            : ['print_progress', 'order_completed', 'label_printed'].includes(action)
              ? { printerGroups: next.printerGroups, dailyOutputs: next.dailyOutputs, pics: next.pics, adjustments: next.adjustments }
              : {};
          databaseRevision.current = await dashboardRpc<number>('pgd_apply_dashboard_action', {
            p_expected_revision: databaseRevision.current, p_entity_id: entityId,
            p_action: action, p_patch: { entity, ...related },
          });
          stateRef.current = next;
          setState(next);
          if (database.role === 'pic') {
            try {
              const latest = await loadDatabaseDashboard();
              if (latest.payload && latest.revision >= databaseRevision.current) {
                databaseRevision.current = latest.revision;
                const synced = mergeSyncedPreferences(latest.payload);
                stateRef.current = synced;
                setState(synced);
              }
            } catch { /* background revision sync will retry */ }
          }
        });
      } else {
        setState(apply);
      }
      if (sheetConfig) setHasUnsyncedSheetChanges(true);
      return true;
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'Perubahan belum tersimpan.', 'warning');
      return false;
    }
  };

  const assignPicToOrder = async (orderId: string, picId: string) => {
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

    if (!await commitOperation('pic_assigned', orderId, 'orders', (prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? updatedOrder : o)),
    }))) return;
    showToast(`Order dialokasikan ke ${pic.name} (${pic.primaryGroup}).`, 'success');
  };

  const assignPicToLabelComponent = async (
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

    if (!await commitOperation('label_pic_assigned', orderId, 'orders', (prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? updatedOrder : o)),
    }))) return;
    showToast(`${category} PO ${existing.poNumber} dialokasikan ke ${pic.name} (${pic.primaryGroup}).`, 'success');
  };

  const logOrderProgress = async (
    orderId: string, addedPrs: number, picId?: string,
    completedBreakdown?: TrackingOrder['labelBreakdown'],
  ) => {
    if (addedPrs < 0 || (addedPrs === 0 && !completedBreakdown)) return;
    const order = state.orders.find((o) => o.id === orderId);
    if (!order || order.status === 'Selesai' || order.csReady === 'N') return;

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
    const appliedPrs = Math.min(addedPrs, remainingBefore);
    const nextPrinted = Math.min(order.qtyPrs, order.printedPrs + appliedPrs);
    const completedNow = nextPrinted >= order.qtyPrs;

    if (!await commitOperation(completedBreakdown ? 'order_completed' : 'print_progress', orderId, 'orders', (prev) => {
      const updatedOrders = prev.orders.map((o) => {
        if (o.id !== orderId) return o;
        return {
          ...o,
          printedPrs: nextPrinted,
          ...(completedBreakdown ? { labelBreakdown: completedBreakdown } : {}),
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


      return {
        ...prev,
        orders: updatedOrders,
        printerGroups: updatedGroups,
        dailyOutputs: updatedOutputs,
        pics: updatedPics,
        adjustments: nextAdj,
      };
    })) return;

    showToast(
      `Output ${appliedPrs.toLocaleString('id-ID')} prs disimpan untuk ${order.poNumber}.`,
      'success'
    );
  };

  const markOrderCompleted = async (orderId: string, actingPicId?: string) => {
    const order = state.orders.find((item) => item.id === orderId);
    if (!order || order.status === 'Selesai' || order.csReady === 'N') return;
    const actor = actingPicId ? state.pics.find((pic) => pic.id === actingPicId) : undefined;
    const printDate = new Date().toLocaleDateString('en-US');
    const labelBreakdown = order.labelBreakdown.map((label) =>
      label.status === 'Not ready' && (!actor
        || (label.printerGroup === actor.primaryGroup
          && (!label.assignedPicId || label.assignedPicId === actor.id)))
        ? { ...label, status: 'Printed' as const, printDate } : label
    );
    if (labelBreakdown.some((label) => label.status === 'Not ready')) {
      if (labelBreakdown.every((label, i) => label === order.labelBreakdown[i])) return;
      if (!await commitOperation('order_completed', orderId, 'orders', (prev) => ({
        ...prev,
        orders: prev.orders.map((item) => item.id === orderId
          ? { ...item, labelBreakdown, status: 'Proses Cetak' } : item),
      }))) return;
      showToast('Label yang ditugaskan telah diselesaikan. Label lain masih menunggu PIC.', 'success');
      return;
    }
    await logOrderProgress(orderId, Math.max(0, order.qtyPrs - order.printedPrs), actingPicId, labelBreakdown);
  };

  const markLabelComponentPrinted = async (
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

    if (!await commitOperation('label_printed', orderId, 'orders', (prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? updatedOrder : o)),
    }))) return;

    showToast(
      `${category} (${comp.itemCode}) PO ${order.poNumber} ditandai Printed.`,
      'success'
    );
  };

  const escalateOrResolveCs = async (orderId: string, action: 'approve' | 'escalate') => {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) return;

    if (order.csReady !== 'N') return;
    if (action === 'escalate') {
      const updatedOrder: TrackingOrder = {
        ...order,
        notes: [order.notes, 'Dieskalasi ke CS Lead'].filter(Boolean).join(' · '),
      };
      if (!await commitOperation('cs_escalated', orderId, 'orders', (prev) => ({
        ...prev,
        orders: prev.orders.map((o) => (o.id === orderId ? updatedOrder : o)),
      }))) return;
      showToast(`Eskalasi CS dicatat untuk ${order.poNumber} (${order.buyer}).`, 'warning');
      return;
    }

    const updatedOrder: TrackingOrder = {
      ...order,
      csReady: 'Y',
      status: order.status === 'Hambatan CS' ? 'Antre' : order.status,
      notes: [order.notes, 'Artwork CS disetujui'].filter(Boolean).join(' · '),
    };

    if (!await commitOperation('cs_approved', orderId, 'orders', (prev) => {
      const nextAdj =
        order.csReady === 'N'
          ? {
              ...prev.adjustments,
              resolvedCsCount: prev.adjustments.resolvedCsCount + 1,
              resolvedCsPrs: prev.adjustments.resolvedCsPrs + order.qtyPrs,
            }
          : prev.adjustments;


      return {
        ...prev,
        orders: prev.orders.map((o) => (o.id === orderId ? updatedOrder : o)),
        adjustments: nextAdj,
      };
    })) return;
    showToast(`CS = Y disetujui untuk ${order.poNumber}. Order siap cetak.`, 'success');
  };

  const flagOrderHambatan = async (
    orderId: string,
    type: 'Hambatan CS' | 'Hambatan Material',
    note: string
  ) => {
    if (!await commitOperation('blocker_reported', orderId, 'orders', (prev) => {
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
        return { ...prev, orders: nextOrders };
    })) return;
    showToast(`Kendala (${type}) dilaporkan ke Planner.`, 'warning');
  };

  const requestMaterialRestock = async (materialCode: string) => {
    if (!await commitOperation('stock_requested', materialCode, 'materials', (prev) => {
      const nextMaterials = prev.materials.map((m) =>
        m.code === materialCode ? { ...m, restockRequested: true } : m
      );
        return { ...prev, materials: nextMaterials };
    })) return;
    showToast(`PR restock dibuat untuk ${materialCode}.`, 'info');
  };

  const receiveMaterialRestock = async (materialCode: string, addedQty: number) => {
    if (addedQty <= 0) return;
    if (!await commitOperation('stock_received', materialCode, 'materials', (prev) => {
      const nextMaterials = prev.materials.map((m) => {
        if (m.code !== materialCode) return m;
        const nextStock = m.stockQty + addedQty;
        return {
          ...m,
          stockQty: nextStock,
          daysRemaining: m.dailyBurn > 0 ? Number((nextStock / m.dailyBurn).toFixed(1)) : m.daysRemaining,
          restockRequested: false,
        };
      });
        return { ...prev, materials: nextMaterials };
    })) return;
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
        nextOutputs = [...prev.dailyOutputs, newDay];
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
    kind?: 'tracking' | 'daily' | 'weekly',
  ) => {
    const previousUpload = fileSha256
      ? stateRef.current.uploadHistory.find((entry) => entry.fileSha256 === fileSha256)
      : undefined;
    if (previousUpload) {
      throw new Error(`File Excel ini sudah diunggah sebagai “${previousUpload.filename}”.`);
    }
    const incoming = apply(stateRef.current).uploadHistory[0];
    const legacyDuplicate = stateRef.current.uploadHistory.find((entry) =>
      !entry.fileSha256 && entry.status === 'Sukses' && entry.filename === incoming.filename
        && entry.rowsProcessed === incoming.rowsProcessed,
    );
    if (legacyDuplicate && !fileSha256) {
      throw new Error(`Riwayat sudah mencatat “${legacyDuplicate.filename}” dengan jumlah baris yang sama.`);
    }
    if (!database) {
      setState(apply);
      return;
    }
    if (!canImportForRole(database.role)) throw new Error('Akun ini memiliki akses lihat saja.');
    await runDatabaseWrite(async () => {
      const next = apply(stateRef.current);
      const upload = next.uploadHistory[0];
      if (kind === 'tracking') {
        const key = [fileSha256??upload.filename,upload.reportDay,next.orders.length].join(':');
        let attempt = trackingAttempts.current.get(key);
        if (!attempt || attempt.revision !== databaseRevision.current || !fileSha256) {
          attempt = prepareTrackingUpload(databaseRevision.current, next.orders, upload);
          trackingAttempts.current.set(key, attempt);
        }
        next.uploadHistory[0] = attempt.upload;
        try {
          databaseRevision.current = await finishTrackingUpload(attempt, next, database.payload === null);
        } catch (error) {
          const latest = await loadDatabaseDashboard().catch(() => null);
          const committed = latest?.payload?.uploadHistory.some((entry) =>
            entry.id === attempt.upload.id || Boolean(fileSha256 && entry.fileSha256 === fileSha256),
          );
          if (!committed || !latest?.payload) {
            if (attempt.confirmed === attempt.parts.length && (error as {code?: string})?.code !== 'PT409') {
              throw new Error('Semua baris sudah diterima. Klik Lanjutkan Impor Tracking untuk menyelesaikan penyimpanan.');
            }
            throw error;
          }
          databaseRevision.current = latest.revision;
          Object.assign(next, latest.payload);
        }
        trackingAttempts.current.delete(key);
      } else if (kind==='weekly' && database.payload) {
        const {materials,pics,printerGroups,spares=[]}=next;
        databaseRevision.current=await dashboardRpc<number>('pgd_import_stock',{
          p_expected_revision:databaseRevision.current,p_patch:{materials,pics,printerGroups,spares},p_upload:upload
        });
      } else if (kind === 'daily' && database.payload) {
        const { dailyOutputs, pics, adjustments } = next;
        databaseRevision.current = await dashboardRpc<number>('pgd_import_daily_output', {
          p_expected_revision: databaseRevision.current, p_patch: { dailyOutputs, pics, adjustments }, p_upload: upload,
        });
      } else {
        databaseRevision.current = await saveDatabaseDashboard(databaseRevision.current, next);
      }
      stateRef.current = next;
      setState(next);
    });
  };

  const saveCsCorrections = async (corrections: Record<string, 'Y' | 'N'>) => {
    if (!database || !['super_user', 'manager'].includes(database.role)) {
      throw new Error('Akun ini tidak memiliki akses koreksi CS.');
    }
    await runDatabaseWrite(async () => {
      const result = await dashboardRpc<number>('pgd_save_tracking_cs_corrections', {
        p_expected_revision: databaseRevision.current, p_corrections: corrections,
      });
      databaseRevision.current = result;
      try {
        const dashboard = await loadDatabaseDashboard();
        if (dashboard.payload) {
          databaseRevision.current = dashboard.revision;
          stateRef.current = dashboard.payload;
          setState(dashboard.payload);
          return;
        }
      } catch {
        throw new Error('Koreksi tersimpan. Muat ulang dashboard untuk melihat hasilnya.');
      }
    });
  };

  const importParsedTrackingReport = async (filename: string, parsed: ParsedTrackingResult, fileSha256:string, review:Review) => {
    const now = new Date();
    const dateShort = formatShortDateId(new Date(review.reportDay+'T12:00:00'));
    const age=(Date.parse(wibDate())-Date.parse(review.reportDay))/86400000;
    const newEntry: UploadHistoryItem = {
      id: `upl-${Date.now()}`,
      ...review, kind:'tracking',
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

    const enrichedOrders = reconcile(state.orders,parsed.orders).map(o=>enrichOrderWithDefaultPics(o,state.pics));
    const nextPrinterGroups = baseGroups.map((g) => {
      const nextPrs=enrichedOrders.reduce((sum,o)=>sum+o.labelBreakdown.reduce((n,l)=>
        n+(l.printerGroup===g.id && l.parityCode==='P' && l.status==='Not ready'?l.qtyPrs:0),0),0);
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
      trackingDaysOld: age,
      isDataStale: age>0,
      onTimePoddPct: Math.round(1000*enrichedOrders.filter(o=>o.daysDelta>=0||o.status==='Selesai').length/enrichedOrders.length)/10,
      activeTrackingRows: parsed.summary.totalRows,
      hasUploadedLiveTracking: true,
    };



    await commitImport((prev) => ({
      ...prev,
      orders: enrichedOrders,
      printerGroups: nextPrinterGroups,
      uploadHistory: [newEntry, ...prev.uploadHistory],
      adjustments: nextAdjustments,
    }), fileSha256, 'tracking');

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

  const importDailyOutputReport = async (filename: string, parsed: ParsedDailyOutputResult, fileSha256:string, review:Review) => {
    const now = new Date();

    const newEntry: UploadHistoryItem = {
      id: `upl-daily-${Date.now()}`,
      ...review, kind:'daily', dailyMergeVersion:2,
      filename,
      fileSha256,
      uploadedAt: formatUploadTimestampId(now),
      reportDateLabel: parsed.latestDateLabel,
      rowsProcessed: parsed.rowCount,
      uploadedBy: 'Manajemen / PPIC',
      status: 'Sukses',
    };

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

    const mergedDays=mergeDays(state.dailyOutputs,parsed.dailyOutputs,{pics:basePics,dailyPrintCoverage:review.dailyPrintCoverage});
    const latestDay=mergedDays.at(-1);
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

      addedTodayOutputPrs: latestDay?.outputPrs ?? state.adjustments.addedTodayOutputPrs,
    };

    await commitImport((prev) => {
      if (prev.dailyOutputs !== state.dailyOutputs) throw Error('Output berubah sejak pratinjau. Periksa ulang laporan sebelum menyimpan.');
      return {
      ...prev,
      dailyOutputs: mergedDays,
      pics: nextPics,
      uploadHistory: [newEntry, ...prev.uploadHistory],
      adjustments: nextAdjustments,
    }; }, fileSha256, 'daily');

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
    fileSha256: string, review: Review
  ) => {
    const now = new Date();
    const newEntry: UploadHistoryItem = {
      id: `upl-mat-${Date.now()}`,
      ...review, kind:'weekly',
      filename,
      fileSha256,
      uploadedAt: formatUploadTimestampId(now),
      reportDateLabel: formatShortDateId(new Date(review.reportDay+'T12:00:00')),
      rowsProcessed: parsed.materials.length + parsed.pics.length + (parsed.spares?.length??0),
      uploadedBy: 'Manajemen / PPIC',
      status: 'Sukses',
    };

    const previous=new Map(state.materials.map(m=>[matKey(m),m]));
    const nextMaterials=parsed.materials.map(m=>({...m,restockRequested:previous.get(matKey(m))?.restockRequested??m.restockRequested}));
    const nextPics=reconcilePics(state.pics,parsed.pics);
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
      spares:parsed.spares??prev.spares??[],
      pics: nextPics,
      printerGroups: nextGroups,
      uploadHistory: [newEntry, ...prev.uploadHistory],
    }), fileSha256,'weekly');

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

  const importPythonBundle = async (filename: string, bundle: PythonDashboardBundle, fileSha256:string, review:Review) => {
    const now = new Date();
    const dateShort = formatShortDateId(now);
    const newEntry: UploadHistoryItem = {
      id: `upl-py-${Date.now()}`,
      ...review, kind:'bundle', fileSha256,
      filename,
      uploadedAt: formatUploadTimestampId(now),
      reportDateLabel: bundle.adjustments?.trackingDateLabel ?? dateShort,
      rowsProcessed: bundle.orders.length,
      uploadedBy: 'Python ETL Pipeline',
      status: 'Sukses',
    };

    const nextPrinterGroups = bundle.printerGroups?.length ? bundle.printerGroups : state.printerGroups;
    const nextDailyOutputs = mergeDays(state.dailyOutputs,bundle.dailyOutputs??[]);
    const nextMaterials = bundle.materials?.length ? bundle.materials : state.materials;
    const nextPics = reconcilePics(state.pics,bundle.pics??[]);
    const enrichedBundleOrders = reconcile(state.orders,bundle.orders).map((o) => enrichOrderWithDefaultPics(o, nextPics));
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
    }),fileSha256);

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

  // Full-access users already receive dailyOutputs. Derive the WIB current-day
  // counters here rather than making the database rewrite its large response.
  const viewPics = database && database.role !== 'pic' && database.role !== 'supervisor'
    ? state.pics.map(pic => ({ ...pic, todayOutputPrs:
        state.dailyOutputs.find(day => day.isoDate === wibDate())?.byPic?.[pic.id] ?? 0 }))
    : state.pics;
  const value: ControlSystemContextValue = {
    ...state,
    pics: viewPics,
    importBase: state,
    revision: databaseRevision.current,
    restoreVersion: async(target,expected) => {
      if(database?.role!=='super_user'||databaseRevision.current!==expected) throw Error('Muat ulang sebelum memulihkan.');
      await runDatabaseWrite(async()=>{
        await dashboardRpc('pgd_restore_version',{p_expected_revision:expected,p_target:target});
        window.location.reload();
      });
    },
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
    saveCsCorrections,
    canImport: !database || canImportForRole(database.role),
    canManageOperations: !database || database.role === 'supervisor' || canImportForRole(database.role),
    databaseRole: database?.role,
    poddQueueRisk,
    usesSupabase: Boolean(database),
    syncStatus,
    searchAdditionalPrint,
    submitPrintBatch,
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
