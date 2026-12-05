import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Filter,
  Loader2,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { Department, Floor, Shift, SystemSetting, UserRoleRecord } from '../types';
import type {
  DprHourlyRow,
  DprHourlySlotKey,
  DprProductionLossEntry,
  DprRecord,
  DprSavePayload,
  DprSummaryRow,
} from '../types/dpr';
import {
  DEFAULT_SCHEDULED_SHIFT_MINUTES,
  calculateManpowerDetails,
  calculateWorkingStatus,
  createEmptyHourlyRow,
  createEmptyProductionLossRow,
  formatNumberDisplay,
  getDprHourlyRangeLabel,
  getDprHourlySlotsForShift,
  isLossRowCompletelyBlank,
  recomputeHourlyTable,
  recomputeProductionLosses,
  recomputeSummaryTable,
} from '../utils/dprCalculations';
import {
  createDprRecord,
  deleteDprRecord,
  listDprRecords,
  updateDprRecord,
} from '../services/dprService';
import { exportDprRecordsToExcel, exportSingleDprToExcel } from '../utils/dprExport';
import { DprPrintSheet } from './DprPrintSheet';
import { DprProductionLossSection } from './DprProductionLossSection';

interface ProductionReportDPRProps {
  floors: Floor[];
  shifts: Shift[];
  departments?: Department[];
  currentUserRole: UserRoleRecord;
  systemSettings?: SystemSetting | null;
}

type ViewMode = 'list' | 'create' | 'edit' | 'view';

const DPR_SHIFT_OPTIONS = [
  { id: 'DAY', label: 'Day Shift', defaultStart: '09:00', defaultEnd: '17:30' },
  { id: 'NIGHT', label: 'Night Shift', defaultStart: '20:00', defaultEnd: '04:30' },
] as const;

interface SummaryManualFields {
  input: number;
  scrap: number;
  repairing: number;
}

function normalizeDprShiftId(rawShiftId?: string, rawShiftName?: string): 'DAY' | 'NIGHT' {
  const combined = `${rawShiftId || ''} ${rawShiftName || ''}`.toLowerCase();
  return combined.includes('night') ? 'NIGHT' : 'DAY';
}

function getDprShiftDisplayLabel(rawShiftId?: string, rawShiftName?: string): 'Day Shift' | 'Night Shift' {
  return normalizeDprShiftId(rawShiftId, rawShiftName) === 'NIGHT' ? 'Night Shift' : 'Day Shift';
}

function resolveShiftSchedule(
  shiftId: 'DAY' | 'NIGHT',
  shifts: Shift[]
): { startTime: string; endTime: string; scheduledShiftMinutes: number } {
  const fallback =
    shiftId === 'NIGHT' ? DPR_SHIFT_OPTIONS[1] : DPR_SHIFT_OPTIONS[0];
  const matched = shifts.find((s) => {
    const idLower = s.id.toLowerCase();
    const nameLower = s.name.toLowerCase();
    if (shiftId === 'NIGHT') {
      return idLower === 'night' || nameLower.includes('night');
    }
    return idLower === 'day' || nameLower.includes('day');
  });
  return {
    startTime: matched?.startTime || fallback.defaultStart,
    endTime: matched?.endTime || fallback.defaultEnd,
    scheduledShiftMinutes:
      matched?.scheduledDurationMinutes || DEFAULT_SCHEDULED_SHIFT_MINUTES,
  };
}

function getTodayDateString(): string {
  try {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return formatter.format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function generateClientSubmissionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `sub_${crypto.randomUUID()}`;
  }
  return `sub_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

interface DraftFormState {
  clientSubmissionId: string;
  reportDate: string;
  productionLineId: string;
  productionLine: string;
  shiftId: 'DAY' | 'NIGHT';
  shiftName: 'Day Shift' | 'Night Shift';
  drafter: string;
  supervisor: string;
  hod: string;
  directManpower: string;
  indirectManpower: string;
  contractorDirectManpower: string;
  fromTime: string;
  toTime: string;
  scheduledShiftMinutes: number;
  hourlyRows: DprHourlyRow[];
  /** Manual fields (input, scrap, repairing) keyed 1-to-1 by hourly row ID */
  summaryManualByRowId: Record<string, SummaryManualFields>;
  productionLosses: DprProductionLossEntry[];
  allowOverlappingLosses: boolean;
}

function buildInitialDraft(
  floors: Floor[],
  shifts: Shift[]
): DraftFormState {
  const today = getTodayDateString();
  const activeFloors = floors.filter((f) => f.status === 'Active');
  const defaultFloor = activeFloors[0] || floors[0];
  const daySchedule = resolveShiftSchedule('DAY', shifts);
  const firstRow = createEmptyHourlyRow(1);

  return {
    clientSubmissionId: generateClientSubmissionId(),
    reportDate: today,
    productionLineId: defaultFloor?.id || '',
    productionLine: defaultFloor?.name || '',
    shiftId: 'DAY',
    shiftName: 'Day Shift',
    drafter: '',
    supervisor: '',
    hod: '',
    directManpower: '0',
    indirectManpower: '0',
    contractorDirectManpower: '0',
    fromTime: daySchedule.startTime,
    toTime: daySchedule.endTime,
    scheduledShiftMinutes: daySchedule.scheduledShiftMinutes,
    hourlyRows: [firstRow],
    summaryManualByRowId: {
      [firstRow.id]: { input: 0, scrap: 0, repairing: 0 },
    },
    productionLosses: [],
    allowOverlappingLosses: false,
  };
}

function buildDraftFromRecord(record: DprRecord, shifts: Shift[]): DraftFormState {
  const normalizedShiftId = normalizeDprShiftId(record.header.shiftId, record.header.shiftName);
  const shiftSchedule = resolveShiftSchedule(normalizedShiftId, shifts);

  const hourlyRows =
    record.hourlyRows.length > 0
      ? record.hourlyRows.map((r) => ({ ...r, slots: { ...r.slots } }))
      : [createEmptyHourlyRow(1)];

  // Map existing summary rows back to their linked hourly rows (by id, model name, or index)
  const summaryManualByRowId: Record<string, SummaryManualFields> = {};
  const remainingSummaries = [...record.summaryRows];

  hourlyRows.forEach((hr, idx) => {
    let matchedIdx = remainingSummaries.findIndex((s) => s.id === hr.id);
    if (matchedIdx === -1 && hr.modelName.trim()) {
      matchedIdx = remainingSummaries.findIndex(
        (s) => s.model.trim().toLowerCase() === hr.modelName.trim().toLowerCase()
      );
    }
    if (matchedIdx === -1 && idx < remainingSummaries.length) {
      matchedIdx = 0;
    }

    if (matchedIdx !== -1) {
      const matched = remainingSummaries.splice(matchedIdx, 1)[0];
      summaryManualByRowId[hr.id] = {
        input: matched.input ?? 0,
        scrap: matched.scrap ?? 0,
        repairing: matched.repairing ?? 0,
      };
    } else {
      summaryManualByRowId[hr.id] = { input: 0, scrap: 0, repairing: 0 };
    }
  });

  return {
    clientSubmissionId: record.clientSubmissionId || generateClientSubmissionId(),
    reportDate: record.header.reportDate,
    productionLineId: record.header.productionLineId || '',
    productionLine: record.header.productionLine,
    shiftId: normalizedShiftId,
    shiftName: normalizedShiftId === 'NIGHT' ? 'Night Shift' : 'Day Shift',
    drafter: record.header.drafter,
    supervisor: record.header.supervisor,
    hod: record.header.hod,
    directManpower: String(record.manpower.directManpower),
    indirectManpower: String(record.manpower.indirectManpower),
    contractorDirectManpower: String(record.manpower.contractorDirectManpower),
    fromTime: record.workingStatus.fromTime,
    toTime: record.workingStatus.toTime,
    scheduledShiftMinutes:
      record.workingStatus.scheduledShiftMinutes || shiftSchedule.scheduledShiftMinutes,
    hourlyRows,
    summaryManualByRowId,
    productionLosses: Array.isArray(record.productionLosses)
      ? record.productionLosses.map((loss) => ({ ...loss }))
      : [],
    allowOverlappingLosses: Boolean(record.allowOverlappingLosses),
  };
}

export const ProductionReportDPR: React.FC<ProductionReportDPRProps> = ({
  floors,
  shifts,
  departments = [],
  currentUserRole,
}) => {
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [records, setRecords] = useState<DprRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [lineFilter, setLineFilter] = useState('all');
  const [shiftFilter, setShiftFilter] = useState('all');

  // Selected / editing record state
  const [activeRecord, setActiveRecord] = useState<DprRecord | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftFormState>(() =>
    buildInitialDraft(floors, shifts)
  );
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Delete confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<DprRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Export state
  const [exportingExcel, setExportingExcel] = useState(false);

  // Refs
  const pendingPrintRef = useRef(false);
  const formRef = useRef<HTMLFormElement | null>(null);

  const isSuperAdmin =
    String(currentUserRole?.role || '').trim().toUpperCase() === 'SUPER_ADMIN';

  const loadRecords = useCallback(async () => {
    if (!isSuperAdmin) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await listDprRecords({
        search: searchQuery.trim() || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        productionLine: lineFilter !== 'all' ? lineFilter : undefined,
        shiftId: shiftFilter !== 'all' ? shiftFilter : undefined,
        limit: 300,
      });
      setRecords(res.records);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to load Production Reports.');
    } finally {
      setLoading(false);
    }
  }, [isSuperAdmin, searchQuery, fromDate, toDate, lineFilter, shiftFilter]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadRecords();
    }, 180);
    return () => clearTimeout(timer);
  }, [loadRecords]);

  useEffect(() => {
    if (!successMsg) return;
    const t = setTimeout(() => setSuccessMsg(null), 4500);
    return () => clearTimeout(t);
  }, [successMsg]);

  useEffect(() => {
    if (viewMode === 'view' && activeRecord && pendingPrintRef.current) {
      pendingPrintRef.current = false;
      const t = setTimeout(() => {
        window.print();
      }, 200);
      return () => clearTimeout(t);
    }
  }, [viewMode, activeRecord]);

  // Live computed form summaries
  const computedManpower = useMemo(
    () =>
      calculateManpowerDetails({
        directManpower: Number(draft.directManpower) || 0,
        indirectManpower: Number(draft.indirectManpower) || 0,
        contractorDirectManpower: Number(draft.contractorDirectManpower) || 0,
        mpStatus: '',
      }),
    [draft.directManpower, draft.indirectManpower, draft.contractorDirectManpower]
  );

  // Automatically compute Working Hours, OT Hours, and Total Working Hours from From Time & To Time
  const computedWorking = useMemo(
    () =>
      calculateWorkingStatus({
        fromTime: draft.fromTime,
        toTime: draft.toTime,
        scheduledShiftMinutes: draft.scheduledShiftMinutes,
      }),
    [draft.fromTime, draft.toTime, draft.scheduledShiftMinutes]
  );

  const computedHourly = useMemo(
    () => recomputeHourlyTable(draft.hourlyRows),
    [draft.hourlyRows]
  );

  // Dynamically align the 13 hourly slot headers with the active Shift (Day Shift: 09:00–22:00, Night Shift: 20:00–09:00)
  const activeShiftSchedule = useMemo(
    () => resolveShiftSchedule(draft.shiftId, shifts),
    [draft.shiftId, shifts]
  );

  const activeHourlySlots = useMemo(
    () =>
      getDprHourlySlotsForShift(
        draft.shiftId,
        draft.shiftName,
        activeShiftSchedule.startTime
      ),
    [draft.shiftId, draft.shiftName, activeShiftSchedule.startTime]
  );

  const activeHourlyRangeLabel = useMemo(
    () =>
      getDprHourlyRangeLabel(
        draft.shiftId,
        draft.shiftName,
        activeShiftSchedule.startTime
      ),
    [draft.shiftId, draft.shiftName, activeShiftSchedule.startTime]
  );

  // Automatically derive Production Summary rows 1-to-1 from Hourly Production rows:
  // Date = Header Date, Model = Hourly Model Name, Packing = Hourly Row Total,
  // Remarks = Hourly Remarks, while Input / Scrap / Repairing are entered manually.
  const linkedSummaryRows: DprSummaryRow[] = useMemo(
    () =>
      computedHourly.rows.map((hr, idx) => {
        const manual = draft.summaryManualByRowId[hr.id] || {
          input: 0,
          scrap: 0,
          repairing: 0,
        };
        return {
          id: hr.id,
          sNo: idx + 1,
          date: draft.reportDate,
          model: hr.modelName,
          packing: hr.totalQuantity,
          input: manual.input,
          scrap: manual.scrap,
          repairing: manual.repairing,
          remarks: hr.remarks,
        };
      }),
    [computedHourly.rows, draft.summaryManualByRowId, draft.reportDate]
  );

  const computedSummary = useMemo(
    () => recomputeSummaryTable(linkedSummaryRows, draft.reportDate),
    [linkedSummaryRows, draft.reportDate]
  );

  // Point 6: Live Production Loss calculation & validation
  const computedLosses = useMemo(
    () =>
      recomputeProductionLosses(draft.productionLosses, {
        reportDate: draft.reportDate,
        shiftId: draft.shiftId,
        shiftName: draft.shiftName,
        fromTime: draft.fromTime,
        toTime: draft.toTime,
        allowOverlappingLosses: draft.allowOverlappingLosses,
      }),
    [
      draft.productionLosses,
      draft.reportDate,
      draft.shiftId,
      draft.shiftName,
      draft.fromTime,
      draft.toTime,
      draft.allowOverlappingLosses,
    ]
  );

  // Unique production lines for filter dropdown
  const lineOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const f of floors) {
      if (f.name) map.set(f.name.toLowerCase(), f.name);
    }
    for (const r of records) {
      if (r.header.productionLine) {
        map.set(r.header.productionLine.toLowerCase(), r.header.productionLine);
      }
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b));
  }, [floors, records]);

  // KPI metrics over currently listed records
  const listKpis = useMemo(() => {
    let totalProdQty = 0;
    let totalPacking = 0;
    let totalManpowerSum = 0;
    for (const r of records) {
      totalProdQty += r.hourlyTotals.grandTotalQuantity;
      totalPacking += r.summaryTotals.totalPacking;
      totalManpowerSum += r.manpower.totalManpower;
    }
    return {
      count: records.length,
      totalProdQty: Math.round(totalProdQty * 100) / 100,
      totalPacking: Math.round(totalPacking * 100) / 100,
      avgManpower: records.length > 0 ? Math.round(totalManpowerSum / records.length) : 0,
    };
  }, [records]);

  const handleOpenCreate = () => {
    setFormError(null);
    setEditingId(null);
    setActiveRecord(null);
    setDraft(buildInitialDraft(floors, shifts));
    setViewMode('create');
  };

  const handleOpenEdit = (record: DprRecord) => {
    setFormError(null);
    setEditingId(record.id);
    setActiveRecord(record);
    setDraft(buildDraftFromRecord(record, shifts));
    setViewMode('edit');
  };

  const handleOpenView = (record: DprRecord, autoPrint = false) => {
    setActiveRecord(record);
    pendingPrintRef.current = autoPrint;
    setViewMode('view');
  };

  const handleShiftSelectionChange = (newShiftId: 'DAY' | 'NIGHT') => {
    const schedule = resolveShiftSchedule(newShiftId, shifts);
    setDraft((prev) => ({
      ...prev,
      shiftId: newShiftId,
      shiftName: newShiftId === 'NIGHT' ? 'Night Shift' : 'Day Shift',
      scheduledShiftMinutes: schedule.scheduledShiftMinutes,
      fromTime: schedule.startTime,
      toTime: schedule.endTime,
    }));
  };

  const handleLineSelectionChange = (lineName: string) => {
    const matched = floors.find((f) => f.name === lineName);
    setDraft((prev) => ({
      ...prev,
      productionLineId: matched?.id || '',
      productionLine: lineName,
    }));
  };

  // Excel-style Enter key navigation inside DPR form:
  // Pressing Enter NEVER submits/saves the form — it moves focus cleanly to the next field
  // (Shift+Enter moves to the previous field). Saving only happens when clicking Save/Update.
  const handleFormKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== 'Enter') return;
    const target = e.target as HTMLElement | null;
    if (!target) return;
    const tag = target.tagName.toLowerCase();
    if (tag !== 'input' && tag !== 'select') return;

    e.preventDefault();
    const formEl = formRef.current;
    if (!formEl) return;

    const focusable = Array.from(
      formEl.querySelectorAll<HTMLElement>(
        'input:not([disabled]):not([readonly]):not([type="hidden"]), select:not([disabled])'
      )
    ).filter((el) => el.offsetParent !== null);

    const currentIndex = focusable.indexOf(target);
    if (currentIndex === -1) return;

    const nextIndex = e.shiftKey ? currentIndex - 1 : currentIndex + 1;
    if (nextIndex >= 0 && nextIndex < focusable.length) {
      const nextEl = focusable[nextIndex];
      nextEl.focus();
      if (
        nextEl instanceof HTMLInputElement &&
        (nextEl.type === 'text' || nextEl.type === 'number')
      ) {
        nextEl.select();
      }
    }
  };

  // Hourly row handlers (automatically add/remove linked Production Summary row)
  const handleAddHourlyRow = () => {
    setDraft((prev) => {
      const newRow = createEmptyHourlyRow(prev.hourlyRows.length + 1);
      return {
        ...prev,
        hourlyRows: [...prev.hourlyRows, newRow],
        summaryManualByRowId: {
          ...prev.summaryManualByRowId,
          [newRow.id]: { input: 0, scrap: 0, repairing: 0 },
        },
      };
    });
  };

  const handleRemoveHourlyRow = (rowId: string) => {
    setDraft((prev) => {
      const nextRows = prev.hourlyRows.filter((r) => r.id !== rowId);
      const nextManual = { ...prev.summaryManualByRowId };
      delete nextManual[rowId];

      if (nextRows.length === 0) {
        const fresh = createEmptyHourlyRow(1);
        return {
          ...prev,
          hourlyRows: [fresh],
          summaryManualByRowId: {
            [fresh.id]: { input: 0, scrap: 0, repairing: 0 },
          },
        };
      }

      return {
        ...prev,
        hourlyRows: nextRows,
        summaryManualByRowId: nextManual,
      };
    });
  };

  const handleUpdateHourlyField = (
    rowId: string,
    field: 'modelName' | 'uph' | 'remarks',
    value: string
  ) => {
    setDraft((prev) => ({
      ...prev,
      hourlyRows: prev.hourlyRows.map((row) => {
        if (row.id !== rowId) return row;
        if (field === 'uph') {
          if (value.trim() === '') return { ...row, uph: null };
          const num = Number(value);
          if (!Number.isFinite(num) || num < 0) return row;
          return { ...row, uph: num };
        }
        return { ...row, [field]: value };
      }),
    }));
  };

  const handleUpdateHourlySlot = (rowId: string, slotKey: DprHourlySlotKey, value: string) => {
    setDraft((prev) => ({
      ...prev,
      hourlyRows: prev.hourlyRows.map((row) => {
        if (row.id !== rowId) return row;
        if (value.trim() === '') {
          return { ...row, slots: { ...row.slots, [slotKey]: null } };
        }
        const num = Number(value);
        if (!Number.isFinite(num) || num < 0) return row;
        return { ...row, slots: { ...row.slots, [slotKey]: num } };
      }),
    }));
  };

  // Manual summary field handler (Input, Scrap, Repairing only — Model, Packing & Remarks are auto)
  const handleUpdateSummaryManualField = (
    rowId: string,
    field: 'input' | 'scrap' | 'repairing',
    value: string
  ) => {
    setDraft((prev) => {
      const existing = prev.summaryManualByRowId[rowId] || {
        input: 0,
        scrap: 0,
        repairing: 0,
      };
      if (value.trim() === '') {
        return {
          ...prev,
          summaryManualByRowId: {
            ...prev.summaryManualByRowId,
            [rowId]: { ...existing, [field]: 0 },
          },
        };
      }
      const num = Number(value);
      if (!Number.isFinite(num) || num < 0) return prev;
      return {
        ...prev,
        summaryManualByRowId: {
          ...prev.summaryManualByRowId,
          [rowId]: { ...existing, [field]: num },
        },
      };
    });
  };

  // Point 6: Production Loss handlers
  const handleAddLossRow = () => {
    setDraft((prev) => ({
      ...prev,
      productionLosses: [
        ...prev.productionLosses,
        createEmptyProductionLossRow(prev.reportDate, prev.productionLosses.length + 1),
      ],
    }));
  };

  const handleRemoveLossRow = (rowId: string) => {
    setDraft((prev) => ({
      ...prev,
      productionLosses: prev.productionLosses.filter((row) => row.id !== rowId),
    }));
  };

  const handleUpdateLossField = (
    rowId: string,
    field:
      | 'startTime'
      | 'endTime'
      | 'department'
      | 'concernPerson'
      | 'concernPersonHod'
      | 'lossReason'
      | 'detailedRemarks',
    value: string
  ) => {
    setDraft((prev) => ({
      ...prev,
      productionLosses: prev.productionLosses.map((row) => {
        if (row.id !== rowId) return row;
        if (field === 'department') {
          const matchedDept = departments.find((d) => d.name === value);
          return {
            ...row,
            departmentId: matchedDept?.id || '',
            department: value,
          };
        }
        return { ...row, [field]: value };
      }),
    }));
  };

  const handleSaveDpr = async () => {
    if (saving) return;
    setFormError(null);

    if (!draft.reportDate) {
      setFormError('Report Date is required.');
      return;
    }
    if (!draft.productionLine.trim()) {
      setFormError('Production Line is required.');
      return;
    }
    if (!draft.fromTime || !draft.toTime) {
      setFormError('From Time and To Time are required.');
      return;
    }

    const directNum = Number(draft.directManpower);
    const indirectNum = Number(draft.indirectManpower);
    const contractorNum = Number(draft.contractorDirectManpower);
    if (
      !Number.isInteger(directNum) ||
      directNum < 0 ||
      !Number.isInteger(indirectNum) ||
      indirectNum < 0 ||
      !Number.isInteger(contractorNum) ||
      contractorNum < 0
    ) {
      setFormError('All manpower counts must be non-negative whole numbers.');
      return;
    }

    if (computedLosses.issues.length > 0) {
      setFormError(computedLosses.issues[0].message);
      return;
    }

    const nonBlankLosses = draft.productionLosses.filter((row) => !isLossRowCompletelyBlank(row));

    const payload: DprSavePayload = {
      clientSubmissionId: draft.clientSubmissionId,
      header: {
        reportDate: draft.reportDate,
        productionLineId: draft.productionLineId || undefined,
        productionLine: draft.productionLine.trim(),
        shiftId: draft.shiftId,
        shiftName: draft.shiftName,
        drafter: draft.drafter.trim(),
        supervisor: draft.supervisor.trim(),
        hod: draft.hod.trim(),
      },
      manpower: {
        directManpower: directNum,
        indirectManpower: indirectNum,
        contractorDirectManpower: contractorNum,
        mpStatus: '',
      },
      workingStatus: {
        fromTime: draft.fromTime,
        toTime: draft.toTime,
        scheduledShiftMinutes: draft.scheduledShiftMinutes,
      },
      hourlyRows: draft.hourlyRows.map((row, idx) => ({
        id: row.id,
        srNo: idx + 1,
        modelName: row.modelName.trim(),
        uph: row.uph,
        slots: row.slots,
        remarks: row.remarks.trim(),
      })),
      summaryRows: linkedSummaryRows.map((row, idx) => ({
        id: row.id,
        sNo: idx + 1,
        date: draft.reportDate,
        model: row.model.trim(),
        packing: row.packing,
        input: row.input,
        scrap: row.scrap,
        repairing: row.repairing,
        remarks: row.remarks.trim(),
      })),
      productionLosses: nonBlankLosses.map((row, idx) => ({
        id: row.id,
        srNo: idx + 1,
        lossDate: draft.reportDate,
        startTime: row.startTime,
        endTime: row.endTime,
        departmentId: row.departmentId || undefined,
        department: row.department.trim(),
        concernPerson: row.concernPerson.trim(),
        concernPersonHod: row.concernPersonHod.trim(),
        lossReason: row.lossReason.trim(),
        detailedRemarks: row.detailedRemarks.trim(),
      })),
      allowOverlappingLosses: draft.allowOverlappingLosses,
    };

    setSaving(true);
    try {
      let saved: DprRecord;
      if (viewMode === 'edit' && editingId) {
        saved = await updateDprRecord(editingId, payload);
        setSuccessMsg(`Updated DPR ${saved.reportNumber || saved.id} successfully.`);
      } else {
        saved = await createDprRecord(payload);
        setSuccessMsg(`Created DPR ${saved.reportNumber || saved.id} successfully.`);
      }
      setActiveRecord(saved);
      setViewMode('view');
      void loadRecords();
    } catch (err: any) {
      setFormError(err?.message || 'Failed to save Production Report.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await deleteDprRecord(deleteTarget.id);
      setSuccessMsg(
        `Deleted DPR ${deleteTarget.reportNumber || deleteTarget.id} (${deleteTarget.header.reportDate} / ${deleteTarget.header.productionLine}).`
      );
      if (activeRecord?.id === deleteTarget.id) {
        setActiveRecord(null);
        setViewMode('list');
      }
      setDeleteTarget(null);
      await loadRecords();
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to delete Production Report.');
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleExportAllExcel = async () => {
    if (records.length === 0 || exportingExcel) return;
    setExportingExcel(true);
    try {
      await exportDprRecordsToExcel(records);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to export DPR Excel workbook.');
    } finally {
      setExportingExcel(false);
    }
  };

  const handleExportSingleExcel = async (record: DprRecord) => {
    if (exportingExcel) return;
    setExportingExcel(true);
    try {
      await exportSingleDprToExcel(record);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to export DPR Excel file.');
    } finally {
      setExportingExcel(false);
    }
  };

  const clearFilters = () => {
    setSearchQuery('');
    setFromDate('');
    setToDate('');
    setLineFilter('all');
    setShiftFilter('all');
  };

  const hasActiveFilters =
    Boolean(searchQuery.trim()) ||
    Boolean(fromDate) ||
    Boolean(toDate) ||
    lineFilter !== 'all' ||
    shiftFilter !== 'all';

  if (!isSuperAdmin) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-8 text-center max-w-lg mx-auto mt-10">
        <AlertCircle className="w-10 h-10 text-red-600 mx-auto mb-3" />
        <h2 className="text-lg font-bold text-slate-900">Super Admin Access Required</h2>
        <p className="text-sm text-slate-600 mt-1">
          Production Report (DPR) is restricted exclusively to Super Admin accounts.
        </p>
      </div>
    );
  }

  // ============================================================================
  // VIEW / PRINT MODE
  // ============================================================================
  if (viewMode === 'view' && activeRecord) {
    return (
      <div className="space-y-4">
        <div className="print:hidden flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to DPR List
            </button>
            <div className="border-l border-slate-200 pl-3">
              <div className="text-sm font-bold text-slate-900">
                {activeRecord.reportNumber || activeRecord.id}
              </div>
              <div className="text-xs text-slate-500">
                {activeRecord.header.reportDate} · {activeRecord.header.productionLine} ·{' '}
                {getDprShiftDisplayLabel(activeRecord.header.shiftId, activeRecord.header.shiftName)}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleOpenEdit(activeRecord)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
            >
              <Edit3 className="w-4 h-4" />
              Edit
            </button>
            <button
              type="button"
              disabled={exportingExcel}
              onClick={() => void handleExportSingleExcel(activeRecord)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 rounded-lg transition-colors disabled:opacity-50"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Export Excel
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
            >
              <Printer className="w-4 h-4" />
              Print / Save PDF
            </button>
          </div>
        </div>

        {successMsg && (
          <div className="print:hidden flex items-center gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-2.5 rounded-lg text-sm">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
        )}

        <DprPrintSheet record={activeRecord} />
      </div>
    );
  }

  // ============================================================================
  // CREATE / EDIT FORM MODE
  // ============================================================================
  if (viewMode === 'create' || viewMode === 'edit') {
    const activeLineOptions = Array.from(
      new Set([
        ...floors.filter((f) => f.status === 'Active').map((f) => f.name),
        ...(draft.productionLine ? [draft.productionLine] : []),
      ])
    );

    return (
      <form
        ref={formRef}
        onSubmit={(e) => e.preventDefault()}
        onKeyDown={handleFormKeyDown}
        className="space-y-5 pb-10"
      >
        {/* Top Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white border border-slate-200 rounded-xl px-4 py-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Cancel
            </button>
            <div className="border-l border-slate-200 pl-3">
              <h2 className="text-base font-bold text-slate-900">
                {viewMode === 'edit'
                  ? `Edit Production Report (${activeRecord?.reportNumber || editingId})`
                  : 'Create Daily Production Report (DPR)'}
              </h2>
              <p className="text-xs text-slate-500">
                Press Enter to move to the next field. Click {viewMode === 'edit' ? 'Update DPR' : 'Save DPR'} when ready to save.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveDpr()}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-60"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {saving ? 'Saving DPR...' : viewMode === 'edit' ? 'Update DPR' : 'Save DPR'}
          </button>
        </div>

        {formError && (
          <div className="flex items-start gap-2.5 bg-red-50 border border-red-200 text-red-800 px-4 py-3 rounded-lg text-sm">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{formError}</span>
          </div>
        )}

        {/* Section 1: Header Information */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-2">
              <ClipboardList className="w-4 h-4 text-blue-600" />
              1. Header Information
            </h3>
            <span className="text-xs text-slate-500">Required: Date, Production Line, Shift</span>
          </div>
          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Date <span className="text-red-500">*</span>
              </label>
              <input
                type="date"
                required
                value={draft.reportDate}
                onChange={(e) => {
                  const nextDate = e.target.value;
                  setDraft((prev) => ({
                    ...prev,
                    reportDate: nextDate,
                  }));
                }}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600 tabular-nums"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Production Line <span className="text-red-500">*</span>
              </label>
              {activeLineOptions.length > 0 ? (
                <select
                  required
                  value={draft.productionLine}
                  onChange={(e) => handleLineSelectionChange(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
                >
                  <option value="">Select Production Line</option>
                  {activeLineOptions.map((lineName) => (
                    <option key={lineName} value={lineName}>
                      {lineName}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  required
                  placeholder="e.g. MI-01, FATP-STB"
                  value={draft.productionLine}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, productionLine: e.target.value }))
                  }
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
                />
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Shift <span className="text-red-500">*</span>
              </label>
              <select
                required
                value={draft.shiftId}
                onChange={(e) =>
                  handleShiftSelectionChange(e.target.value as 'DAY' | 'NIGHT')
                }
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
              >
                {DPR_SHIFT_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Drafter</label>
              <input
                type="text"
                value={draft.drafter}
                onChange={(e) => setDraft((prev) => ({ ...prev, drafter: e.target.value }))}
                placeholder="Prepared by"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Supervisor</label>
              <input
                type="text"
                value={draft.supervisor}
                onChange={(e) => setDraft((prev) => ({ ...prev, supervisor: e.target.value }))}
                placeholder="Line supervisor"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">HOD</label>
              <input
                type="text"
                value={draft.hod}
                onChange={(e) => setDraft((prev) => ({ ...prev, hod: e.target.value }))}
                placeholder="Head of Department"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
              />
            </div>
          </div>
        </section>

        {/* Section 2 & 3 Side-by-Side: Manpower Details & Working Status */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Manpower Details (M/P Status removed) */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-2">
                <Users className="w-4 h-4 text-blue-600" />
                2. Manpower Details
              </h3>
              <span className="text-[11px] text-slate-500">
                Total = Staff + Line Leader / Feeder + Contractor
              </span>
            </div>
            <div className="p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Staff Employee
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={draft.directManpower}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, directManpower: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Line Leader / Material Feeder
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={draft.indirectManpower}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, indirectManpower: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Contractor Direct MP
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={draft.contractorDirectManpower}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, contractorDirectManpower: e.target.value }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
                  />
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg px-4 py-2.5 flex items-center justify-between">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Total Manpower (Auto)
                  </div>
                  <div className="text-[11px] text-slate-500 tabular-nums mt-0.5">
                    {computedManpower.directManpower} + {computedManpower.indirectManpower} +{' '}
                    {computedManpower.contractorDirectManpower}
                  </div>
                </div>
                <div className="text-2xl font-bold text-slate-900 tabular-nums">
                  {computedManpower.totalManpower}
                </div>
              </div>
            </div>
          </section>

          {/* Working Status — From & To Time only; Working Hours, OT Hours & Total Working Hours auto-calculated */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-2">
                <Clock className="w-4 h-4 text-blue-600" />
                3. Working Status
              </h3>
              {computedWorking.crossesMidnight ? (
                <span className="text-[11px] font-semibold text-amber-700">
                  Overnight shift (+1 day)
                </span>
              ) : (
                <span className="text-[11px] text-slate-500">
                  Auto-calculated from From &amp; To Time
                </span>
              )}
            </div>
            <div className="p-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    From Time <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="time"
                    required
                    value={draft.fromTime}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        fromTime: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    To Time <span className="text-red-500">*</span>
                  </label>
                  <input
                    type="time"
                    required
                    value={draft.toTime}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        toTime: e.target.value,
                      }))
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
                  />
                </div>
              </div>

              {/* Auto-Calculated Breakdown: Working Hours | OT Hours | Total Working Hours */}
              <div className="grid grid-cols-3 gap-3">
                <div className="bg-slate-50 border border-slate-200 rounded-lg px-3 py-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    Working Hours
                  </div>
                  <div className="text-xl font-bold text-slate-900 mt-0.5 tabular-nums">
                    {computedWorking.regularWorkingHours.toFixed(2)}
                    <span className="text-xs font-medium text-slate-500 ml-1">hrs</span>
                  </div>
                </div>

                <div className="bg-amber-50/70 border border-amber-200 rounded-lg px-3 py-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">
                    OT Hours
                  </div>
                  <div className="text-xl font-bold text-amber-900 mt-0.5 tabular-nums">
                    {computedWorking.otHours.toFixed(2)}
                    <span className="text-xs font-medium text-amber-700 ml-1">hrs</span>
                  </div>
                </div>

                <div className="bg-blue-50/70 border border-blue-200 rounded-lg px-3 py-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-blue-800">
                    Total Working Hrs
                  </div>
                  <div className="text-xl font-bold text-blue-900 mt-0.5 tabular-nums">
                    {computedWorking.totalWorkingHours.toFixed(2)}
                    <span className="text-xs font-medium text-blue-700 ml-1">hrs</span>
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>

        {/* Section 4: Hourly Production Details (13 Shift-Aligned Slots) */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                4. Hourly Production Details ({activeHourlyRangeLabel})
              </h3>
              <p className="text-[11px] text-slate-500">
                Adding or editing a model row automatically updates the Production Summary table below.
              </p>
            </div>
            <button
              type="button"
              onClick={handleAddHourlyRow}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 hover:bg-blue-100 rounded-lg transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Model Row
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs tabular-nums">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-200 text-slate-700">
                  <th className="sticky left-0 z-10 bg-slate-100 px-2 py-2 border-r border-slate-200 text-center w-10">
                    Sr.
                  </th>
                  <th className="sticky left-10 z-10 bg-slate-100 px-2.5 py-2 border-r border-slate-200 text-left min-w-[165px]">
                    Model Name
                  </th>
                  <th className="px-2 py-2 border-r border-slate-200 text-center min-w-[74px]">
                    UPH
                  </th>
                  {activeHourlySlots.map((slot) => (
                    <th
                      key={slot.key}
                      className="px-1.5 py-2 border-r border-slate-200 text-center whitespace-nowrap min-w-[72px]"
                    >
                      {slot.label}
                    </th>
                  ))}
                  <th className="px-2.5 py-2 border-r border-slate-200 text-right font-bold min-w-[84px]">
                    Total Qty
                  </th>
                  <th className="px-2.5 py-2 border-r border-slate-200 text-left min-w-[140px]">
                    Remarks
                  </th>
                  <th className="px-2 py-2 text-center w-10"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {draft.hourlyRows.map((row, idx) => {
                  const rowComputed = computedHourly.rows[idx];
                  return (
                    <tr key={row.id} className="hover:bg-slate-50/70">
                      <td className="sticky left-0 z-10 bg-white px-2 py-1.5 border-r border-slate-200 text-center font-medium text-slate-500">
                        {idx + 1}
                      </td>
                      <td className="sticky left-10 z-10 bg-white px-1.5 py-1.5 border-r border-slate-200">
                        <input
                          type="text"
                          value={row.modelName}
                          onChange={(e) =>
                            handleUpdateHourlyField(row.id, 'modelName', e.target.value)
                          }
                          placeholder="Model code / name"
                          className="w-full px-2 py-1 text-xs border border-slate-200 rounded focus:outline-none focus:border-blue-600"
                        />
                      </td>
                      <td className="px-1 py-1.5 border-r border-slate-200">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={row.uph === null ? '' : row.uph}
                          onChange={(e) =>
                            handleUpdateHourlyField(row.id, 'uph', e.target.value)
                          }
                          placeholder="0"
                          className="w-full px-1.5 py-1 text-xs text-right border border-slate-200 rounded focus:outline-none focus:border-blue-600"
                        />
                      </td>
                      {activeHourlySlots.map((slot) => (
                        <td key={slot.key} className="px-1 py-1.5 border-r border-slate-200">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            value={row.slots[slot.key] === null ? '' : row.slots[slot.key] ?? ''}
                            onChange={(e) =>
                              handleUpdateHourlySlot(row.id, slot.key, e.target.value)
                            }
                            placeholder="—"
                            className="w-full px-1.5 py-1 text-xs text-right border border-slate-200 rounded focus:outline-none focus:border-blue-600"
                          />
                        </td>
                      ))}
                      <td className="px-2.5 py-1.5 border-r border-slate-200 text-right font-bold text-slate-900 bg-slate-50/80">
                        {formatNumberDisplay(rowComputed?.totalQuantity ?? 0)}
                      </td>
                      <td className="px-1.5 py-1.5 border-r border-slate-200">
                        <input
                          type="text"
                          value={row.remarks}
                          onChange={(e) =>
                            handleUpdateHourlyField(row.id, 'remarks', e.target.value)
                          }
                          placeholder="Notes"
                          className="w-full px-2 py-1 text-xs border border-slate-200 rounded focus:outline-none focus:border-blue-600"
                        />
                      </td>
                      <td className="px-1.5 py-1.5 text-center">
                        <button
                          type="button"
                          onClick={() => handleRemoveHourlyRow(row.id)}
                          title="Remove row"
                          className="p-1 text-slate-400 hover:text-red-600 rounded transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
                  <td
                    colSpan={2}
                    className="sticky left-0 z-10 bg-slate-100 px-3 py-2 border-r border-slate-300 uppercase text-[11px]"
                  >
                    Master Total
                  </td>
                  <td className="px-2 py-2 border-r border-slate-300 text-right">
                    {formatNumberDisplay(computedHourly.totals.totalUph)}
                  </td>
                  {activeHourlySlots.map((slot) => (
                    <td
                      key={slot.key}
                      className="px-2 py-2 border-r border-slate-300 text-right"
                    >
                      {formatNumberDisplay(computedHourly.totals.slots[slot.key])}
                    </td>
                  ))}
                  <td className="px-2.5 py-2 border-r border-slate-300 text-right bg-blue-50 text-blue-900">
                    {formatNumberDisplay(computedHourly.totals.grandTotalQuantity)}
                  </td>
                  <td colSpan={2} className="px-2 py-2"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        {/* Section 5: Production Summary Table (Auto-synced from Hourly rows; Input, Scrap & Repairing manual) */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700">
                5. Production Summary Table
              </h3>
              <p className="text-[11px] text-slate-500">
                Date, Model, Packing (Hourly Total), and Remarks sync automatically from Hourly Production. Enter Input, Scrap, and Repairing manually.
              </p>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-xs tabular-nums">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-200 text-slate-700">
                  <th className="px-2.5 py-2 border-r border-slate-200 text-center w-12">S.No.</th>
                  <th className="px-2.5 py-2 border-r border-slate-200 text-left min-w-[110px]">
                    Date <span className="font-normal text-slate-400">(Auto)</span>
                  </th>
                  <th className="px-2.5 py-2 border-r border-slate-200 text-left min-w-[170px]">
                    Model <span className="font-normal text-slate-400">(Auto)</span>
                  </th>
                  <th className="px-2.5 py-2 border-r border-slate-200 text-right min-w-[100px]">
                    Packing <span className="font-normal text-slate-400">(Auto)</span>
                  </th>
                  <th className="px-2.5 py-2 border-r border-slate-200 text-right min-w-[105px]">
                    Input
                  </th>
                  <th className="px-2.5 py-2 border-r border-slate-200 text-right min-w-[105px]">
                    Scrap
                  </th>
                  <th className="px-2.5 py-2 border-r border-slate-200 text-right min-w-[105px]">
                    Repairing
                  </th>
                  <th className="px-2.5 py-2 text-left min-w-[160px]">
                    Remarks <span className="font-normal text-slate-400">(Auto)</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {linkedSummaryRows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50/70">
                    <td className="px-2.5 py-2 border-r border-slate-200 text-center font-medium text-slate-500">
                      {row.sNo}
                    </td>
                    <td className="px-2.5 py-2 border-r border-slate-200 bg-slate-50/60 text-slate-700 whitespace-nowrap">
                      {row.date || '—'}
                    </td>
                    <td className="px-2.5 py-2 border-r border-slate-200 bg-slate-50/60 font-medium text-slate-900">
                      {row.model || <span className="text-slate-400 font-normal">Enter model in Hourly table</span>}
                    </td>
                    <td className="px-2.5 py-2 border-r border-slate-200 bg-slate-50/60 text-right font-bold text-emerald-700">
                      {formatNumberDisplay(row.packing)}
                    </td>
                    {(['input', 'scrap', 'repairing'] as const).map((metric) => (
                      <td key={metric} className="px-1.5 py-1.5 border-r border-slate-200">
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={row[metric]}
                          onChange={(e) =>
                            handleUpdateSummaryManualField(row.id, metric, e.target.value)
                          }
                          className="w-full px-2 py-1 text-xs text-right border border-slate-200 rounded focus:outline-none focus:border-blue-600"
                        />
                      </td>
                    ))}
                    <td className="px-2.5 py-2 bg-slate-50/60 text-slate-700">
                      {row.remarks || <span className="text-slate-400">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-slate-100 border-t-2 border-slate-300 font-bold text-slate-900">
                  <td colSpan={3} className="px-3 py-2 border-r border-slate-300 uppercase text-[11px]">
                    Summary Total
                  </td>
                  <td className="px-2.5 py-2 border-r border-slate-300 text-right text-emerald-800">
                    {formatNumberDisplay(computedSummary.totals.totalPacking)}
                  </td>
                  <td className="px-2.5 py-2 border-r border-slate-300 text-right">
                    {formatNumberDisplay(computedSummary.totals.totalInput)}
                  </td>
                  <td className="px-2.5 py-2 border-r border-slate-300 text-right">
                    {formatNumberDisplay(computedSummary.totals.totalScrap)}
                  </td>
                  <td className="px-2.5 py-2 border-r border-slate-300 text-right">
                    {formatNumberDisplay(computedSummary.totals.totalRepairing)}
                  </td>
                  <td className="px-2 py-2"></td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        {/* Section 6: Production Loss Details */}
        <DprProductionLossSection
          reportDate={draft.reportDate}
          departments={departments}
          lossRows={draft.productionLosses}
          computedRows={computedLosses.rows}
          totals={computedLosses.totals}
          issues={computedLosses.issues}
          overlappingRowIds={computedLosses.overlappingRowIds}
          allowOverlappingLosses={draft.allowOverlappingLosses}
          onToggleAllowOverlap={(allow) =>
            setDraft((prev) => ({ ...prev, allowOverlappingLosses: allow }))
          }
          onAddLossRow={handleAddLossRow}
          onRemoveLossRow={handleRemoveLossRow}
          onUpdateLossField={handleUpdateLossField}
        />

        {/* Bottom Submit Bar */}
        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={() => setViewMode('list')}
            className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSaveDpr()}
            className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors disabled:opacity-60"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            {saving ? 'Saving DPR...' : viewMode === 'edit' ? 'Update DPR' : 'Save DPR'}
          </button>
        </div>
      </form>
    );
  }

  // ============================================================================
  // RECORDS MANAGEMENT (LISTING VIEW)
  // ============================================================================
  return (
    <div className="space-y-5">
      {/* Page Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900 tracking-tight">
            Production Report (DPR)
          </h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Daily shift production register, hourly output tracking, manpower summary, and print-ready reporting.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={records.length === 0 || exportingExcel}
            onClick={() => void handleExportAllExcel()}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-emerald-700 bg-white border border-emerald-200 hover:bg-emerald-50 rounded-lg transition-colors disabled:opacity-50"
          >
            {exportingExcel ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            Export Excel
          </button>
          <button
            type="button"
            onClick={() => void loadRecords()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={handleOpenCreate}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
          >
            <Plus className="w-4 h-4" />
            New DPR
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
          <div className="text-xs font-medium text-slate-500">Total DPR Records</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {listKpis.count}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
          <div className="text-xs font-medium text-slate-500">Hourly Production Total</div>
          <div className="text-2xl font-bold text-blue-700 mt-1 tabular-nums">
            {formatNumberDisplay(listKpis.totalProdQty)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
          <div className="text-xs font-medium text-slate-500">Total Packing Quantity</div>
          <div className="text-2xl font-bold text-emerald-700 mt-1 tabular-nums">
            {formatNumberDisplay(listKpis.totalPacking)}
          </div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl px-4 py-3">
          <div className="text-xs font-medium text-slate-500">Avg. Manpower / Report</div>
          <div className="text-2xl font-bold text-slate-900 mt-1 tabular-nums">
            {listKpis.avgManpower}
          </div>
        </div>
      </div>

      {/* Banners */}
      {successMsg && (
        <div className="flex items-center justify-between gap-2 bg-emerald-50 border border-emerald-200 text-emerald-800 px-4 py-2.5 rounded-lg text-sm">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button type="button" onClick={() => setSuccessMsg(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center justify-between gap-2 bg-red-50 border border-red-200 text-red-800 px-4 py-2.5 rounded-lg text-sm">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button type="button" onClick={() => setErrorMsg(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search & Filter Controls */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-600">
            <Filter className="w-3.5 h-3.5" />
            Search & Filters
          </div>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={clearFilters}
              className="text-xs font-medium text-blue-600 hover:underline"
            >
              Reset Filters
            </button>
          )}
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="lg:col-span-2 relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by Date, Model Name, Line, Report No..."
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
            />
          </div>

          <div className="relative">
            <label className="sr-only">From Date</label>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              title="From Date"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
            />
          </div>

          <div className="relative">
            <label className="sr-only">To Date</label>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              title="To Date"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg tabular-nums focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
            />
          </div>

          <div>
            <select
              value={lineFilter}
              onChange={(e) => setLineFilter(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
            >
              <option value="all">All Production Lines</option>
              {lineOptions.map((line) => (
                <option key={line} value={line}>
                  {line}
                </option>
              ))}
            </select>
          </div>

          <div>
            <select
              value={shiftFilter}
              onChange={(e) => setShiftFilter(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
            >
              <option value="all">All Shifts</option>
              {DPR_SHIFT_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* DPR Register Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3, 4].map((row) => (
              <div
                key={row}
                className="h-12 bg-slate-100 rounded-lg animate-pulse"
              />
            ))}
          </div>
        ) : records.length === 0 ? (
          <div className="p-12 text-center">
            <ClipboardList className="w-10 h-10 text-slate-300 mx-auto mb-3" />
            <h3 className="text-base font-semibold text-slate-900">
              {hasActiveFilters
                ? 'No DPR records match your filters'
                : 'No Production Reports recorded yet'}
            </h3>
            <p className="text-sm text-slate-500 mt-1 max-w-md mx-auto">
              {hasActiveFilters
                ? 'Adjust your search term, date range, production line, or shift filter to view historical reports.'
                : 'Create your first Daily Production Report to track shift manpower, working hours, 13-slot hourly output, and production summary.'}
            </p>
            <div className="mt-4 flex items-center justify-center gap-2">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={clearFilters}
                  className="px-3.5 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                >
                  Clear Filters
                </button>
              )}
              <button
                type="button"
                onClick={handleOpenCreate}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
              >
                <Plus className="w-4 h-4" />
                Create First DPR
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm tabular-nums">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold uppercase tracking-wider text-slate-600">
                  <th className="px-4 py-3 text-left">Report & Date</th>
                  <th className="px-4 py-3 text-left">Line & Shift</th>
                  <th className="px-4 py-3 text-left">Models</th>
                  <th className="px-4 py-3 text-right">Manpower</th>
                  <th className="px-4 py-3 text-right">Working / OT / Total</th>
                  <th className="px-4 py-3 text-right">Hourly Qty</th>
                  <th className="px-4 py-3 text-right">Packing</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {records.map((record) => {
                  const regHrs =
                    record.workingStatus.regularWorkingHours ??
                    Math.max(0, record.workingStatus.totalWorkingHours - record.workingStatus.otHours);
                  return (
                    <tr key={record.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-4 py-3 align-top">
                        <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                          <Calendar className="w-3.5 h-3.5 text-slate-400" />
                          {record.header.reportDate}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {record.reportNumber || record.id}
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top">
                        <div className="font-semibold text-slate-900">
                          {record.header.productionLine}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {getDprShiftDisplayLabel(record.header.shiftId, record.header.shiftName)}
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top max-w-[200px]">
                        {record.modelNamesIndex.length > 0 ? (
                          <div className="text-xs text-slate-700 truncate" title={record.modelNamesIndex.join(', ')}>
                            {record.modelNamesIndex.slice(0, 2).join(', ')}
                            {record.modelNamesIndex.length > 2
                              ? ` +${record.modelNamesIndex.length - 2} more`
                              : ''}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">—</span>
                        )}
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {record.header.supervisor ? `Sup: ${record.header.supervisor}` : `By: ${record.createdBy}`}
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top text-right">
                        <div className="font-semibold text-slate-900">
                          {record.manpower.totalManpower}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          Staff:{record.manpower.directManpower} / LL:{record.manpower.indirectManpower} / C:
                          {record.manpower.contractorDirectManpower}
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top text-right">
                        <div className="font-medium text-slate-900">
                          {record.workingStatus.totalWorkingHours.toFixed(2)} hrs total
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          W: {regHrs.toFixed(2)}h · OT: {record.workingStatus.otHours.toFixed(2)}h ({record.workingStatus.fromTime}–{record.workingStatus.toTime})
                        </div>
                      </td>

                      <td className="px-4 py-3 align-top text-right font-bold text-slate-900">
                        {formatNumberDisplay(record.hourlyTotals.grandTotalQuantity)}
                      </td>

                      <td className="px-4 py-3 align-top text-right">
                        <div className="font-semibold text-emerald-700">
                          {formatNumberDisplay(record.summaryTotals.totalPacking)}
                        </div>
                        {record.summaryTotals.totalScrap > 0 && (
                          <div className="text-[11px] text-red-600 mt-0.5">
                            Scrap: {formatNumberDisplay(record.summaryTotals.totalScrap)}
                          </div>
                        )}
                      </td>

                      <td className="px-4 py-3 align-top text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleOpenView(record, false)}
                            title="View DPR"
                            className="p-1.5 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded-lg transition-colors"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(record)}
                            title="Edit DPR"
                            className="p-1.5 text-slate-600 hover:text-amber-700 hover:bg-amber-50 rounded-lg transition-colors"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenView(record, true)}
                            title="Print / Export PDF"
                            className="p-1.5 text-slate-600 hover:text-indigo-700 hover:bg-indigo-50 rounded-lg transition-colors"
                          >
                            <Printer className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(record)}
                            title="Delete DPR"
                            className="p-1.5 text-slate-600 hover:text-red-700 hover:bg-red-50 rounded-lg transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Delete Confirmation Modal (No browser window.confirm) */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-5 shadow-xl">
            <div className="flex items-start gap-3">
              <div className="p-2 bg-red-50 rounded-lg text-red-600 shrink-0">
                <Trash2 className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-slate-900">Delete Production Report?</h3>
                <p className="text-sm text-slate-600 mt-1">
                  This will permanently remove{' '}
                  <span className="font-semibold text-slate-900">
                    {deleteTarget.reportNumber || deleteTarget.id}
                  </span>{' '}
                  for{' '}
                  <span className="font-semibold text-slate-900">
                    {deleteTarget.header.productionLine} (
                    {getDprShiftDisplayLabel(
                      deleteTarget.header.shiftId,
                      deleteTarget.header.shiftName
                    )}
                    )
                  </span>{' '}
                  on{' '}
                  <span className="font-semibold text-slate-900">
                    {deleteTarget.header.reportDate}
                  </span>
                  . This action is recorded in the audit log and cannot be undone.
                </p>
              </div>
            </div>
            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="px-3.5 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors disabled:opacity-60"
              >
                {deleting && <Loader2 className="w-4 h-4 animate-spin" />}
                {deleting ? 'Deleting...' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ProductionReportDPR;
