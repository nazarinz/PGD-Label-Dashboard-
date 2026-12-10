import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import {
  CAPACITY_LIMIT_DAYS,
  DAILY_CAPACITY_TARGET_PRS,
  INITIAL_ADJUSTMENTS,
  INITIAL_DAILY_OUTPUTS,
  INITIAL_MATERIALS,
  INITIAL_ORDERS,
  INITIAL_PICS,
  INITIAL_PRINTER_GROUPS,
  INITIAL_UPLOAD_HISTORY,
} from '../data/initialData';
import {
  DailyOutputRecord,
  DashboardBaselineAdjustments,
  LabelCategoryKey,
  MaterialStock,
  NavSectionId,
  PicOperator,
  PrinterGroupId,
  PrinterGroupSummary,
  TrackingOrder,
  UploadHistoryItem,
} from '../types';

const STORAGE_KEY = 'label_print_control_state_v1';

interface PersistedState {
  orders: TrackingOrder[];
  printerGroups: PrinterGroupSummary[];
  dailyOutputs: DailyOutputRecord[];
  materials: MaterialStock[];
  pics: PicOperator[];
  uploadHistory: UploadHistoryItem[];
  adjustments: DashboardBaselineAdjustments;
}

interface ToastMessage {
  id: number;
  text: string;
  tone: 'success' | 'warning' | 'info';
}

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
  // Derived executive metrics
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
  logOrderProgress: (orderId: string, addedPrs: number, picId?: string) => void;
  markOrderCompleted: (orderId: string) => void;
  markLabelComponentPrinted: (orderId: string, category: LabelCategoryKey) => void;
  escalateOrResolveCs: (orderId: string, action: 'approve' | 'escalate') => void;
  flagOrderHambatan: (orderId: string, type: 'Hambatan CS' | 'Hambatan Material', note: string) => void;
  requestMaterialRestock: (materialCode: string) => void;
  receiveMaterialRestock: (materialCode: string, addedQty: number) => void;
  reallocateGroupCapacity: (fromGroup: PrinterGroupId, toGroup: PrinterGroupId, amountPrs: number) => void;
  addDailyOutputEntry: (group: PrinterGroupId, addedPrs: number, downtimeMinutes: number, note: string) => void;
  updateDailyLossReason: (isoDate: string, targetType: 'pic' | 'group', targetId: string, reason: string) => void;
  uploadTrackingReport: (filename: string, rowCount: number) => void;
  resetAllData: () => void;
}

const ControlSystemContext = createContext<ControlSystemContextValue | null>(null);

function loadInitialState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PersistedState;
      if (parsed.orders && parsed.printerGroups && parsed.materials) {
        const existingIds = new Set(parsed.orders.map((o) => o.id));
        const mergedOrders = [
          ...parsed.orders.map((o) => {
            const seed = INITIAL_ORDERS.find((s) => s.id === o.id);
            return {
              ...seed,
              ...o,
              labelBreakdown: o.labelBreakdown ?? seed?.labelBreakdown ?? [],
            };
          }),
          ...INITIAL_ORDERS.filter((s) => !existingIds.has(s.id)),
        ];
        return {
          ...parsed,
          orders: mergedOrders,
          dailyOutputs: parsed.dailyOutputs.map((d, idx) => ({
            ...d,
            byPic: d.byPic ?? INITIAL_DAILY_OUTPUTS[idx]?.byPic,
            lossReasonsByGroup: d.lossReasonsByGroup ?? INITIAL_DAILY_OUTPUTS[idx]?.lossReasonsByGroup ?? {},
            lossReasonsByPic: d.lossReasonsByPic ?? INITIAL_DAILY_OUTPUTS[idx]?.lossReasonsByPic ?? {},
          })),
        };
      }
    }
  } catch {
    // Ignore invalid storage
  }
  return {
    orders: INITIAL_ORDERS,
    printerGroups: INITIAL_PRINTER_GROUPS,
    dailyOutputs: INITIAL_DAILY_OUTPUTS,
    materials: INITIAL_MATERIALS,
    pics: INITIAL_PICS,
    uploadHistory: INITIAL_UPLOAD_HISTORY,
    adjustments: INITIAL_ADJUSTMENTS,
  };
}

export function ControlSystemProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<PersistedState>(loadInitialState);
  const [activeSection, setActiveSection] = useState<NavSectionId>('executive-dashboard');
  const [selectedPicId, setSelectedPicId] = useState<string>('pic-1');
  const [labelCategoryFilter, setLabelCategoryFilter] = useState<'Semua' | LabelCategoryKey>('Semua');
  const [toast, setToast] = useState<ToastMessage | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore quota errors
    }
  }, [state]);

  const showToast = (text: string, tone: 'success' | 'warning' | 'info' = 'info') => {
    setToast({ id: Date.now(), text, tone });
  };

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const dismissToast = () => setToast(null);

  const urgentItemCount = Math.max(0, 246 - state.adjustments.resolvedUrgentCount);
  const urgentTotalPrs = Math.max(0, 4031204 - state.adjustments.resolvedUrgentPrs);
  const csBlockedCount = Math.max(0, 1 - state.adjustments.resolvedCsCount);
  const csBlockedPrs = Math.max(0, 9900 - state.adjustments.resolvedCsPrs);

  const materialRiskCount = useMemo(
    () => state.materials.filter((m) => m.daysRemaining < 3).length,
    [state.materials]
  );

  const totalBacklogPrs = useMemo(
    () => state.printerGroups.reduce((acc, g) => acc + g.queuePrs, 0),
    [state.printerGroups]
  );

  const maxClearanceGroup = useMemo(() => {
    return [...state.printerGroups].sort((a, b) => b.queueDays - a.queueDays)[0];
  }, [state.printerGroups]);

  const yesterdayRecord = useMemo(() => {
    return state.dailyOutputs.find((d) => d.dateLabel === '06 Des') ?? state.dailyOutputs[state.dailyOutputs.length - 2];
  }, [state.dailyOutputs]);

  const yesterdayAchievementPct = Math.round((yesterdayRecord.outputPrs / DAILY_CAPACITY_TARGET_PRS) * 100);

  const assignPicToOrder = (orderId: string, picId: string) => {
    const pic = state.pics.find((p) => p.id === picId);
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) => (o.id === orderId ? { ...o, assignedPicId: picId } : o)),
    }));
    if (pic) {
      showToast(`Order dialokasikan ke ${pic.name} (${pic.primaryGroup}).`, 'success');
    }
  };

  const logOrderProgress = (orderId: string, addedPrs: number, picId?: string) => {
    if (addedPrs <= 0) return;
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) return;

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
          queueDays: Math.max(1, Math.round(nextQueuePrs / g.dailyCapacityPrs)),
        };
      });

      const targetPicId = picId ?? order.assignedPicId;
      const updatedOutputs = prev.dailyOutputs.map((d) => {
        if (d.dateLabel !== '07 Des') return d;
        const prevPicMap = d.byPic ?? {};
        return {
          ...d,
          outputPrs: d.outputPrs + appliedPrs,
          byGroup: {
            ...d.byGroup,
            [order.printerGroup]: d.byGroup[order.printerGroup] + appliedPrs,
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
    });

    showToast(
      `Output ${appliedPrs.toLocaleString('id-ID')} prs disimpan untuk ${order.poNumber}.`,
      'success'
    );
  };

  const markOrderCompleted = (orderId: string) => {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order || order.status === 'Selesai') return;
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              labelBreakdown: (o.labelBreakdown ?? []).map((item) =>
                item.status === 'Not ready'
                  ? { ...item, status: 'Printed' as const, printDate: '12/07/2026' }
                  : item
              ),
            }
          : o
      ),
    }));
    const remaining = Math.max(0, order.qtyPrs - order.printedPrs);
    logOrderProgress(orderId, remaining > 0 ? remaining : order.qtyPrs);
  };

  const markLabelComponentPrinted = (orderId: string, category: LabelCategoryKey) => {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) return;
    const comp = order.labelBreakdown.find((c) => c.category === category);
    if (!comp || comp.status !== 'Not ready') return;

    const updatedBreakdown = order.labelBreakdown.map((c) =>
      c.category === category ? { ...c, status: 'Printed' as const, printDate: '12/07/2026' } : c
    );
    const remainingNotReady = updatedBreakdown.filter((c) => c.status === 'Not ready').length;

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              labelBreakdown: updatedBreakdown,
              status: remainingNotReady === 0 ? 'Selesai' : 'Proses Cetak',
              printedPrs: remainingNotReady === 0 ? o.qtyPrs : o.printedPrs,
            }
          : o
      ),
    }));

    showToast(
      `${category} (${comp.itemCode}) PO ${order.poNumber} ditandai Printed.`,
      'success'
    );
  };

  const escalateOrResolveCs = (orderId: string, action: 'approve' | 'escalate') => {
    const order = state.orders.find((o) => o.id === orderId);
    if (!order) return;

    if (action === 'escalate') {
      setState((prev) => ({
        ...prev,
        orders: prev.orders.map((o) =>
          o.id === orderId
            ? { ...o, notes: 'Dieskalasi ke CS Lead (Target respons < 2 jam)' }
            : o
        ),
      }));
      showToast(`Eskalasi CS dikirim untuk ${order.poNumber} (${order.buyer}).`, 'warning');
      return;
    }

    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              csReady: 'Y',
              status: 'Antre',
              notes: 'Artwork CS disetujui — siap cetak',
            }
          : o
      ),
      adjustments:
        order.csReady === 'N'
          ? {
              ...prev.adjustments,
              resolvedCsCount: prev.adjustments.resolvedCsCount + 1,
              resolvedCsPrs: prev.adjustments.resolvedCsPrs + order.qtyPrs,
            }
          : prev.adjustments,
    }));
    showToast(`CS = Y disetujui untuk ${order.poNumber}. Order siap cetak.`, 'success');
  };

  const flagOrderHambatan = (
    orderId: string,
    type: 'Hambatan CS' | 'Hambatan Material',
    note: string
  ) => {
    setState((prev) => ({
      ...prev,
      orders: prev.orders.map((o) =>
        o.id === orderId
          ? {
              ...o,
              status: type,
              csReady: type === 'Hambatan CS' ? 'N' : o.csReady,
              notes: note || o.notes,
            }
          : o
      ),
    }));
    showToast(`Kendala (${type}) dilaporkan ke Planner.`, 'warning');
  };

  const requestMaterialRestock = (materialCode: string) => {
    setState((prev) => ({
      ...prev,
      materials: prev.materials.map((m) =>
        m.code === materialCode ? { ...m, restockRequested: true } : m
      ),
    }));
    showToast(`PR restock dibuat untuk ${materialCode}.`, 'info');
  };

  const receiveMaterialRestock = (materialCode: string, addedQty: number) => {
    if (addedQty <= 0) return;
    setState((prev) => ({
      ...prev,
      materials: prev.materials.map((m) => {
        if (m.code !== materialCode) return m;
        const nextStock = m.stockQty + addedQty;
        return {
          ...m,
          stockQty: nextStock,
          daysRemaining: Number((nextStock / m.dailyBurn).toFixed(1)),
          restockRequested: false,
        };
      }),
    }));
    showToast(`Stok ${materialCode} bertambah +${addedQty.toLocaleString('id-ID')}.`, 'success');
  };

  const reallocateGroupCapacity = (
    fromGroup: PrinterGroupId,
    toGroup: PrinterGroupId,
    amountPrs: number
  ) => {
    if (fromGroup === toGroup || amountPrs <= 0) return;
    setState((prev) => ({
      ...prev,
      printerGroups: prev.printerGroups.map((g) => {
        if (g.id === fromGroup) {
          const nextPrs = Math.max(0, g.queuePrs - amountPrs);
          return { ...g, queuePrs: nextPrs, queueDays: Math.max(1, Math.round(nextPrs / g.dailyCapacityPrs)) };
        }
        if (g.id === toGroup) {
          const nextPrs = g.queuePrs + amountPrs;
          return { ...g, queuePrs: nextPrs, queueDays: Math.max(1, Math.round(nextPrs / g.dailyCapacityPrs)) };
        }
        return g;
      }),
    }));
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
    setState((prev) => ({
      ...prev,
      dailyOutputs: prev.dailyOutputs.map((d) => {
        if (d.dateLabel !== '07 Des') return d;
        return {
          ...d,
          outputPrs: d.outputPrs + addedPrs,
          downtimeMinutes: d.downtimeMinutes + downtimeMinutes,
          note: note ? `${d.note}; ${note}` : d.note,
          byGroup: {
            ...d.byGroup,
            [group]: d.byGroup[group] + addedPrs,
          },
        };
      }),
      printerGroups: prev.printerGroups.map((g) => {
        if (g.id !== group) return g;
        const nextPrs = Math.max(0, g.queuePrs - addedPrs);
        return { ...g, queuePrs: nextPrs, queueDays: Math.max(1, Math.round(nextPrs / g.dailyCapacityPrs)) };
      }),
    }));
    showToast(`Output ${group} (+${addedPrs.toLocaleString('id-ID')} prs) berhasil disimpan.`, 'success');
  };

  const updateDailyLossReason = (
    isoDate: string,
    targetType: 'pic' | 'group',
    targetId: string,
    reason: string
  ) => {
    const trimmed = reason.trim();
    setState((prev) => ({
      ...prev,
      dailyOutputs: prev.dailyOutputs.map((d) => {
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
      }),
    }));
    showToast(trimmed ? `Catatan loss (${trimmed}) disimpan.` : 'Catatan loss dihapus.', 'info');
  };

  const uploadTrackingReport = (filename: string, rowCount: number) => {
    const newEntry: UploadHistoryItem = {
      id: `upl-${Date.now()}`,
      filename,
      uploadedAt: '07 Des 2026 · Baru saja',
      reportDateLabel: '07 Des',
      rowsProcessed: rowCount,
      uploadedBy: 'Manajemen / PPIC',
      status: 'Sukses',
    };
    setState((prev) => ({
      ...prev,
      uploadHistory: [newEntry, ...prev.uploadHistory],
      adjustments: {
        ...prev.adjustments,
        trackingDateLabel: '07 Des',
        trackingDaysOld: 0,
        isDataStale: false,
        activeTrackingRows: rowCount,
      },
    }));
    showToast(`Tracking Report (${filename}) berhasil di-update.`, 'success');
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
    };
    setState(fresh);
    localStorage.removeItem(STORAGE_KEY);
    showToast('Data di-reset ke baseline 04 Nov 2026.', 'info');
  };

  const value: ControlSystemContextValue = {
    ...state,
    activeSection,
    setActiveSection,
    selectedPicId,
    setSelectedPicId,
    labelCategoryFilter,
    setLabelCategoryFilter,
    toast,
    dismissToast,
    showToast,
    urgentItemCount,
    urgentTotalPrs,
    csBlockedCount,
    csBlockedPrs,
    materialRiskCount,
    totalBacklogPrs,
    maxClearanceGroup,
    yesterdayRecord,
    yesterdayAchievementPct,
    assignPicToOrder,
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
