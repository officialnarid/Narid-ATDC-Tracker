import type {
  DprBreakSummary,
  DprHourlyRow,
  DprHourlySlotKey,
  DprHourlySlotMeta,
  DprHourlySlotsMap,
  DprHourlySlotTotalsMap,
  DprHourlySlotUphMetric,
  DprHourlyTotals,
  DprManpowerDetails,
  DprModelUphPerformance,
  DprOverallUphPerformance,
  DprProductionLossEntry,
  DprProductionLossInput,
  DprProductionLossTotals,
  DprProductionLossValidationIssue,
  DprShiftBreakConfig,
  DprSummaryRow,
  DprSummaryTotals,
  DprUphAnalysisResult,
  DprUphStatus,
  DprWorkingStatus,
  DprWorkingStatusValue,
} from '../types/dpr';

export const DPR_HOURLY_SLOTS: readonly DprHourlySlotMeta[] = [
  { key: 'h09_10', label: '09:00–10:00', shortLabel: '09–10' },
  { key: 'h10_11', label: '10:00–11:00', shortLabel: '10–11' },
  { key: 'h11_12', label: '11:00–12:00', shortLabel: '11–12' },
  { key: 'h12_13', label: '12:00–13:00', shortLabel: '12–13' },
  { key: 'h13_14', label: '13:00–14:00', shortLabel: '13–14' },
  { key: 'h14_15', label: '14:00–15:00', shortLabel: '14–15' },
  { key: 'h15_16', label: '15:00–16:00', shortLabel: '15–16' },
  { key: 'h16_17', label: '16:00–17:00', shortLabel: '16–17' },
  { key: 'h17_18', label: '17:00–18:00', shortLabel: '17–18' },
  { key: 'h18_19', label: '18:00–19:00', shortLabel: '18–19' },
  { key: 'h19_20', label: '19:00–20:00', shortLabel: '19–20' },
  { key: 'h20_21', label: '20:00–21:00', shortLabel: '20–21' },
  { key: 'h21_22', label: '21:00–22:00', shortLabel: '21–22' },
] as const;

export const DPR_NIGHT_HOURLY_SLOTS: readonly DprHourlySlotMeta[] = [
  { key: 'h09_10', label: '20:00–21:00', shortLabel: '20–21' },
  { key: 'h10_11', label: '21:00–22:00', shortLabel: '21–22' },
  { key: 'h11_12', label: '22:00–23:00', shortLabel: '22–23' },
  { key: 'h12_13', label: '23:00–00:00', shortLabel: '23–00' },
  { key: 'h13_14', label: '00:00–01:00', shortLabel: '00–01' },
  { key: 'h14_15', label: '01:00–02:00', shortLabel: '01–02' },
  { key: 'h15_16', label: '02:00–03:00', shortLabel: '02–03' },
  { key: 'h16_17', label: '03:00–04:00', shortLabel: '03–04' },
  { key: 'h17_18', label: '04:00–05:00', shortLabel: '04–05' },
  { key: 'h18_19', label: '05:00–06:00', shortLabel: '05–06' },
  { key: 'h19_20', label: '06:00–07:00', shortLabel: '06–07' },
  { key: 'h20_21', label: '07:00–08:00', shortLabel: '07–08' },
  { key: 'h21_22', label: '08:00–09:00', shortLabel: '08–09' },
] as const;

export const DPR_HOURLY_SLOT_KEYS: readonly DprHourlySlotKey[] = DPR_HOURLY_SLOTS.map(
  (slot) => slot.key
);

export const DPR_PRODUCTION_LOSS_REASON_PRESETS: readonly string[] = [
  'Machine Breakdown',
  'Material Shortage',
  'Power Failure',
  'Model Changeover',
  'Quality Issue / Hold',
  'Manpower Shortage',
  'Tool / Fixture Issue',
  'Preventive Maintenance',
  'IT / Barcode / Software Issue',
  'Waiting for Approval',
  'Line Balancing Issue',
  'Other',
] as const;

/**
 * Fixed shift-wise break durations (start times intentionally blank until explicitly configured by Super Admin —
 * never silently guessed).
 * - Day Shift: Lunch 30 min + Tea 15 min = 45 min
 * - Night Shift: Lunch 30 min + Tea 20 min = 50 min
 */
export const DEFAULT_DPR_SHIFT_BREAK_CONFIG: DprShiftBreakConfig = {
  day: {
    lunch: { startTime: '', durationMinutes: 30 },
    tea: { startTime: '', durationMinutes: 15 },
  },
  night: {
    lunch: { startTime: '', durationMinutes: 30 },
    tea: { startTime: '', durationMinutes: 20 },
  },
};

export function createDefaultDprShiftBreakConfig(): DprShiftBreakConfig {
  return {
    day: {
      lunch: { ...DEFAULT_DPR_SHIFT_BREAK_CONFIG.day.lunch },
      tea: { ...DEFAULT_DPR_SHIFT_BREAK_CONFIG.day.tea },
    },
    night: {
      lunch: { ...DEFAULT_DPR_SHIFT_BREAK_CONFIG.night.lunch },
      tea: { ...DEFAULT_DPR_SHIFT_BREAK_CONFIG.night.tea },
    },
  };
}

export function normalizeDprShiftBreakConfig(
  raw?: Partial<DprShiftBreakConfig> | null
): DprShiftBreakConfig {
  const def = createDefaultDprShiftBreakConfig();
  if (!raw || typeof raw !== 'object') return def;

  const cleanTime = (v: unknown): string => {
    const str = String(v || '').trim();
    return parseTimeToMinutes(str) !== null ? str : '';
  };

  const cleanDuration = (v: unknown, fallback: number): number => {
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 180) return fallback;
    return Math.round(n);
  };

  return {
    day: {
      lunch: {
        startTime: cleanTime(raw.day?.lunch?.startTime),
        durationMinutes: cleanDuration(
          raw.day?.lunch?.durationMinutes,
          def.day.lunch.durationMinutes
        ),
      },
      tea: {
        startTime: cleanTime(raw.day?.tea?.startTime),
        durationMinutes: cleanDuration(
          raw.day?.tea?.durationMinutes,
          def.day.tea.durationMinutes
        ),
      },
    },
    night: {
      lunch: {
        startTime: cleanTime(raw.night?.lunch?.startTime),
        durationMinutes: cleanDuration(
          raw.night?.lunch?.durationMinutes,
          def.night.lunch.durationMinutes
        ),
      },
      tea: {
        startTime: cleanTime(raw.night?.tea?.startTime),
        durationMinutes: cleanDuration(
          raw.night?.tea?.durationMinutes,
          def.night.tea.durationMinutes
        ),
      },
    },
    ...(raw.updatedAt ? { updatedAt: String(raw.updatedAt) } : {}),
    ...(raw.updatedBy ? { updatedBy: String(raw.updatedBy) } : {}),
  };
}

export function isNightShiftSelection(shiftId?: string, shiftName?: string): boolean {
  const combined = `${shiftId || ''} ${shiftName || ''}`.toLowerCase();
  return combined.includes('night');
}

/**
 * Returns the 13 consecutive hourly slot metadata entries aligned to the active shift.
 * - Day Shift: 09:00–10:00 through 21:00–22:00 (or starting from custom shift start hour)
 * - Night Shift: 20:00–21:00 through 08:00–09:00 (crossing midnight cleanly)
 */
export function getDprHourlySlotsForShift(
  shiftId?: string,
  shiftName?: string,
  shiftStartTime?: string
): readonly DprHourlySlotMeta[] {
  const isNight = isNightShiftSelection(shiftId, shiftName);
  const parsedStart = shiftStartTime ? parseTimeToMinutes(shiftStartTime) : null;

  if (parsedStart !== null) {
    const startHour = Math.floor(parsedStart / 60);
    if (!isNight && startHour === 9) return DPR_HOURLY_SLOTS;
    if (isNight && startHour === 20) return DPR_NIGHT_HOURLY_SLOTS;
    return DPR_HOURLY_SLOT_KEYS.map((key, idx) => {
      const h1 = (startHour + idx) % 24;
      const h2 = (startHour + idx + 1) % 24;
      const p1 = String(h1).padStart(2, '0');
      const p2 = String(h2).padStart(2, '0');
      return {
        key,
        label: `${p1}:00–${p2}:00`,
        shortLabel: `${p1}–${p2}`,
      };
    });
  }

  return isNight ? DPR_NIGHT_HOURLY_SLOTS : DPR_HOURLY_SLOTS;
}

export function getDprHourlyRangeLabel(
  shiftId?: string,
  shiftName?: string,
  shiftStartTime?: string
): string {
  const slots = getDprHourlySlotsForShift(shiftId, shiftName, shiftStartTime);
  const firstStart = slots[0].label.split('–')[0];
  const lastEnd = slots[slots.length - 1].label.split('–')[1];
  return `${firstStart}–${lastEnd}`;
}

export const DEFAULT_SCHEDULED_SHIFT_MINUTES = 510; // 8h 30m standard shift

export const DPR_WORKING_STATUS_OPTIONS: readonly DprWorkingStatusValue[] = [
  'Running',
  'Completed',
  'Stopped',
] as const;

export function createEmptyHourlySlots(): DprHourlySlotsMap {
  return {
    h09_10: null,
    h10_11: null,
    h11_12: null,
    h12_13: null,
    h13_14: null,
    h14_15: null,
    h15_16: null,
    h16_17: null,
    h17_18: null,
    h18_19: null,
    h19_20: null,
    h20_21: null,
    h21_22: null,
  };
}

export function createZeroHourlySlotTotals(): DprHourlySlotTotalsMap {
  return {
    h09_10: 0,
    h10_11: 0,
    h11_12: 0,
    h12_13: 0,
    h13_14: 0,
    h14_15: 0,
    h15_16: 0,
    h16_17: 0,
    h17_18: 0,
    h18_19: 0,
    h19_20: 0,
    h20_21: 0,
    h21_22: 0,
  };
}

export function createEmptyHourlyRow(srNo = 1, id?: string): DprHourlyRow {
  return {
    id: id || `hr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    srNo,
    modelName: '',
    uph: null,
    slots: createEmptyHourlySlots(),
    totalQuantity: 0,
    remarks: '',
  };
}

export function createEmptySummaryRow(reportDate: string, sNo = 1, id?: string): DprSummaryRow {
  return {
    id: id || `sum_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    sNo,
    date: reportDate,
    model: '',
    packing: 0,
    input: 0,
    scrap: 0,
    repairing: 0,
    remarks: '',
  };
}

export function createEmptyProductionLossRow(
  lossDate: string,
  srNo = 1,
  id?: string
): DprProductionLossEntry {
  return {
    id: id || `loss_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    srNo,
    lossDate,
    startTime: '',
    endTime: '',
    lossMinutes: 0,
    lossDurationFormatted: '00:00',
    crossesMidnight: false,
    departmentId: '',
    department: '',
    concernPerson: '',
    concernPersonHod: '',
    lossReason: '',
    detailedRemarks: '',
  };
}

export function roundTo2Decimals(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

export function parseNonNegativeNumberOrNull(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

export function parseNonNegativeInt(raw: unknown): number {
  if (raw === null || raw === undefined || raw === '') return 0;
  const num = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.floor(num);
}

/**
 * Total Manpower = Direct Manpower + Indirect Manpower + Contractor Direct Manpower.
 * Each category is distinct; no category is double-counted.
 */
export function calculateManpowerDetails(input: {
  directManpower: number;
  indirectManpower: number;
  contractorDirectManpower: number;
  mpStatus: string;
}): DprManpowerDetails {
  const directManpower = parseNonNegativeInt(input.directManpower);
  const indirectManpower = parseNonNegativeInt(input.indirectManpower);
  const contractorDirectManpower = parseNonNegativeInt(input.contractorDirectManpower);
  const totalManpower = directManpower + indirectManpower + contractorDirectManpower;
  return {
    directManpower,
    indirectManpower,
    contractorDirectManpower,
    mpStatus: String(input.mpStatus || '').trim() || 'Normal',
    totalManpower,
  };
}

const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function parseTimeToMinutes(timeStr: string): number | null {
  const clean = String(timeStr || '').trim();
  const match = HHMM_REGEX.exec(clean);
  if (!match) return null;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  return hh * 60 + mm;
}

export function formatMinutesToHHMM(totalMinutes: number): string {
  if (!Number.isFinite(totalMinutes) || totalMinutes <= 0) return '00:00';
  const rounded = Math.round(totalMinutes);
  const hh = Math.floor(rounded / 60);
  const mm = rounded % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function formatMinutesVerbose(totalMinutes: number): string {
  if (!Number.isFinite(totalMinutes) || totalMinutes <= 0) return '0m';
  const rounded = Math.round(totalMinutes);
  const hh = Math.floor(rounded / 60);
  const mm = rounded % 60;
  if (hh === 0) return `${mm}m`;
  if (mm === 0) return `${hh}h`;
  return `${hh}h ${mm}m`;
}

/**
 * Computes Working Hours (regular shift), OT Hours, and Total Working Hours
 * automatically from From Time and To Time — supporting both standard daytime
 * shifts and overnight/midnight-crossing shifts (e.g., 20:00 to 04:30 = 8.50 hrs).
 */
export function calculateWorkingStatus(input: {
  fromTime: string;
  toTime: string;
  status?: DprWorkingStatusValue;
  scheduledShiftMinutes?: number;
  otHoursOverride?: number | null;
}): DprWorkingStatus {
  const fromMin = parseTimeToMinutes(input.fromTime);
  const toMin = parseTimeToMinutes(input.toTime);
  const scheduledShiftMinutes =
    typeof input.scheduledShiftMinutes === 'number' &&
    Number.isFinite(input.scheduledShiftMinutes) &&
    input.scheduledShiftMinutes > 0
      ? Math.round(input.scheduledShiftMinutes)
      : DEFAULT_SCHEDULED_SHIFT_MINUTES;

  let totalWorkingMinutes = 0;
  let crossesMidnight = false;

  if (fromMin !== null && toMin !== null) {
    if (toMin > fromMin) {
      totalWorkingMinutes = toMin - fromMin;
      crossesMidnight = false;
    } else if (toMin < fromMin) {
      totalWorkingMinutes = 1440 - fromMin + toMin;
      crossesMidnight = true;
    } else {
      totalWorkingMinutes = 0;
      crossesMidnight = false;
    }
  }

  const totalWorkingHours = roundTo2Decimals(totalWorkingMinutes / 60);
  const regularWorkingMinutes = Math.min(totalWorkingMinutes, scheduledShiftMinutes);
  const regularWorkingHours = roundTo2Decimals(regularWorkingMinutes / 60);
  const autoOtMinutes = Math.max(0, totalWorkingMinutes - scheduledShiftMinutes);
  const autoOtHours = roundTo2Decimals(autoOtMinutes / 60);

  let otHours = autoOtHours;
  if (
    input.otHoursOverride !== null &&
    input.otHoursOverride !== undefined &&
    Number.isFinite(input.otHoursOverride) &&
    input.otHoursOverride >= 0
  ) {
    otHours = roundTo2Decimals(Math.min(input.otHoursOverride, totalWorkingHours));
  }

  return {
    fromTime: String(input.fromTime || '').trim(),
    toTime: String(input.toTime || '').trim(),
    regularWorkingHours,
    regularWorkingMinutes,
    otHours,
    totalWorkingHours,
    totalWorkingMinutes,
    crossesMidnight,
    scheduledShiftMinutes,
    status: input.status || 'Completed',
  };
}

export function recomputeHourlyTable(
  inputRows: Array<{
    id?: string;
    srNo?: number;
    modelName: string;
    uph?: number | null;
    slots?: Partial<DprHourlySlotsMap>;
    remarks?: string;
  }>
): { rows: DprHourlyRow[]; totals: DprHourlyTotals } {
  const slotTotals = createZeroHourlySlotTotals();
  let totalUph = 0;
  let grandTotalQuantity = 0;

  const rows: DprHourlyRow[] = inputRows.map((row, idx) => {
    const normalizedSlots = createEmptyHourlySlots();
    let rowTotal = 0;

    for (const slotKey of DPR_HOURLY_SLOT_KEYS) {
      const rawVal = row.slots?.[slotKey];
      const parsed = parseNonNegativeNumberOrNull(rawVal);
      normalizedSlots[slotKey] = parsed;
      if (parsed !== null) {
        rowTotal = roundTo2Decimals(rowTotal + parsed);
        slotTotals[slotKey] = roundTo2Decimals(slotTotals[slotKey] + parsed);
      }
    }

    const parsedUph = parseNonNegativeNumberOrNull(row.uph);
    if (parsedUph !== null) {
      totalUph = roundTo2Decimals(totalUph + parsedUph);
    }

    grandTotalQuantity = roundTo2Decimals(grandTotalQuantity + rowTotal);

    return {
      id: String(row.id || `hr_${idx + 1}`).trim(),
      srNo: idx + 1,
      modelName: String(row.modelName || '').trim(),
      uph: parsedUph,
      slots: normalizedSlots,
      totalQuantity: rowTotal,
      remarks: String(row.remarks || '').trim(),
    };
  });

  return {
    rows,
    totals: {
      slots: slotTotals,
      totalUph,
      grandTotalQuantity,
    },
  };
}

export function recomputeSummaryTable(
  inputRows: Array<{
    id?: string;
    sNo?: number;
    date: string;
    model: string;
    packing: number;
    input: number;
    scrap: number;
    repairing: number;
    remarks?: string;
  }>,
  fallbackDate = ''
): { rows: DprSummaryRow[]; totals: DprSummaryTotals } {
  let totalPacking = 0;
  let totalInput = 0;
  let totalScrap = 0;
  let totalRepairing = 0;

  const rows: DprSummaryRow[] = inputRows.map((row, idx) => {
    const packing = roundTo2Decimals(Math.max(0, Number(row.packing) || 0));
    const inputQty = roundTo2Decimals(Math.max(0, Number(row.input) || 0));
    const scrap = roundTo2Decimals(Math.max(0, Number(row.scrap) || 0));
    const repairing = roundTo2Decimals(Math.max(0, Number(row.repairing) || 0));

    totalPacking = roundTo2Decimals(totalPacking + packing);
    totalInput = roundTo2Decimals(totalInput + inputQty);
    totalScrap = roundTo2Decimals(totalScrap + scrap);
    totalRepairing = roundTo2Decimals(totalRepairing + repairing);

    return {
      id: String(row.id || `sum_${idx + 1}`).trim(),
      sNo: idx + 1,
      date: String(row.date || fallbackDate).trim(),
      model: String(row.model || '').trim(),
      packing,
      input: inputQty,
      scrap,
      repairing,
      remarks: String(row.remarks || '').trim(),
    };
  });

  return {
    rows,
    totals: {
      totalPacking,
      totalInput,
      totalScrap,
      totalRepairing,
    },
  };
}

// ============================================================================
// INTERVAL ARITHMETIC ENGINE (EXACT MINUTE-LEVEL NON-OVERLAPPING SET MATH)
// ============================================================================

export interface MinuteInterval {
  start: number; // inclusive minute on linear shift timeline
  end: number; // exclusive minute on linear shift timeline (end > start)
}

export function mergeMinuteIntervals(intervals: readonly MinuteInterval[]): MinuteInterval[] {
  const valid = intervals
    .filter((iv) => Number.isFinite(iv.start) && Number.isFinite(iv.end) && iv.end > iv.start)
    .map((iv) => ({ start: iv.start, end: iv.end }))
    .sort((a, b) => a.start - b.start || a.end - b.end);

  if (valid.length === 0) return [];
  const merged: MinuteInterval[] = [valid[0]];
  for (let i = 1; i < valid.length; i += 1) {
    const prev = merged[merged.length - 1];
    const curr = valid[i];
    if (curr.start <= prev.end) {
      prev.end = Math.max(prev.end, curr.end);
    } else {
      merged.push(curr);
    }
  }
  return merged;
}

export function intersectMinuteIntervals(
  aList: readonly MinuteInterval[],
  bList: readonly MinuteInterval[]
): MinuteInterval[] {
  const aMerged = mergeMinuteIntervals(aList);
  const bMerged = mergeMinuteIntervals(bList);
  const result: MinuteInterval[] = [];
  let i = 0;
  let j = 0;

  while (i < aMerged.length && j < bMerged.length) {
    const start = Math.max(aMerged[i].start, bMerged[j].start);
    const end = Math.min(aMerged[i].end, bMerged[j].end);
    if (end > start) {
      result.push({ start, end });
    }
    if (aMerged[i].end < bMerged[j].end) {
      i += 1;
    } else {
      j += 1;
    }
  }
  return result;
}

export function subtractMinuteIntervals(
  baseList: readonly MinuteInterval[],
  removeList: readonly MinuteInterval[]
): MinuteInterval[] {
  const baseMerged = mergeMinuteIntervals(baseList);
  const remMerged = mergeMinuteIntervals(removeList);
  if (baseMerged.length === 0) return [];
  if (remMerged.length === 0) return baseMerged;

  const result: MinuteInterval[] = [];
  for (const base of baseMerged) {
    let cursor = base.start;
    for (const rem of remMerged) {
      if (rem.end <= cursor) continue;
      if (rem.start >= base.end) break;
      if (rem.start > cursor) {
        result.push({ start: cursor, end: Math.min(rem.start, base.end) });
      }
      cursor = Math.max(cursor, rem.end);
      if (cursor >= base.end) break;
    }
    if (cursor < base.end) {
      result.push({ start: cursor, end: base.end });
    }
  }
  return result;
}

export function totalIntervalMinutes(intervals: readonly MinuteInterval[]): number {
  const merged = mergeMinuteIntervals(intervals);
  let total = 0;
  for (const iv of merged) {
    total += iv.end - iv.start;
  }
  return total;
}

/**
 * Resolves the linear shift origin & window on an absolute minute axis (0..2880).
 * - Day Shift (09:00–17:30): origin = 540 (09:00), window = [540, 1050)
 * - Night Shift (20:00–04:30): origin = 1200 (20:00), window = [1200, 1710)
 */
export function resolveShiftTimeline(input: {
  shiftId?: string;
  shiftName?: string;
  fromTime?: string;
  toTime?: string;
  shiftStartTime?: string;
}): {
  isNight: boolean;
  shiftOriginMin: number;
  slotOriginMin: number;
  shiftWindow: MinuteInterval;
  crossesMidnight: boolean;
} {
  const isNight = isNightShiftSelection(input.shiftId, input.shiftName);
  const parsedFrom = parseTimeToMinutes(input.fromTime || '');
  const parsedTo = parseTimeToMinutes(input.toTime || '');
  const parsedShiftStart = parseTimeToMinutes(input.shiftStartTime || '');

  const defaultOrigin = isNight ? 20 * 60 : 9 * 60;
  const shiftOriginMin = parsedFrom !== null ? parsedFrom : parsedShiftStart ?? defaultOrigin;
  const slotStartHour = Math.floor((parsedShiftStart ?? defaultOrigin) / 60);
  const slotOriginMin = slotStartHour * 60;

  let startAbs = shiftOriginMin;
  let endAbs = shiftOriginMin;
  let crossesMidnight = false;

  if (parsedFrom !== null && parsedTo !== null) {
    startAbs = parsedFrom;
    if (parsedTo > parsedFrom) {
      endAbs = parsedTo;
      crossesMidnight = false;
    } else if (parsedTo < parsedFrom) {
      endAbs = 1440 + parsedTo;
      crossesMidnight = true;
    } else {
      endAbs = parsedFrom;
      crossesMidnight = false;
    }
  } else {
    endAbs = startAbs + DEFAULT_SCHEDULED_SHIFT_MINUTES;
    crossesMidnight = endAbs >= 1440;
  }

  return {
    isNight,
    shiftOriginMin,
    slotOriginMin,
    shiftWindow: { start: startAbs, end: endAbs },
    crossesMidnight: crossesMidnight || isNight,
  };
}

/**
 * Maps a single clock time (minutes 0..1439) onto the shift's linear timeline.
 * For overnight/Night shifts (e.g. starting at 20:00), times earlier than the
 * midday boundary (12:00 / shiftOrigin - 6h) map to next calendar day (+1440).
 */
export function mapClockMinutesToShiftTimeline(
  clockMin: number,
  shiftOriginMin: number,
  isOvernightContext: boolean
): number {
  if (!isOvernightContext) {
    return clockMin;
  }
  const rolloverBoundary = Math.max(0, shiftOriginMin - 360); // e.g., 20:00 -> 14:00 boundary
  return clockMin < rolloverBoundary ? clockMin + 1440 : clockMin;
}

// ============================================================================
// POINT 6 — PRODUCTION LOSS / DOWNTIME CALCULATION & VALIDATION ENGINE
// ============================================================================

export function isLossRowCompletelyBlank(row: DprProductionLossInput): boolean {
  return (
    !String(row.startTime || '').trim() &&
    !String(row.endTime || '').trim() &&
    !String(row.department || '').trim() &&
    !String(row.concernPerson || '').trim() &&
    !String(row.concernPersonHod || '').trim() &&
    !String(row.lossReason || '').trim() &&
    !String(row.detailedRemarks || '').trim()
  );
}

/**
 * Resolves a single loss entry's start/end onto the shift linear timeline,
 * supporting midnight crossover while rejecting reversed times (end before start).
 */
export function resolveLossIntervalOnTimeline(
  startTime: string,
  endTime: string,
  options: {
    shiftId?: string;
    shiftName?: string;
    fromTime?: string;
    toTime?: string;
  } = {}
): {
  valid: boolean;
  interval: MinuteInterval | null;
  lossMinutes: number;
  crossesMidnight: boolean;
  errorCode?: 'INCOMPLETE_TIME' | 'INVALID_TIME_FORMAT' | 'END_BEFORE_START';
  errorMessage?: string;
} {
  const cleanStart = String(startTime || '').trim();
  const cleanEnd = String(endTime || '').trim();

  if (!cleanStart || !cleanEnd) {
    return {
      valid: false,
      interval: null,
      lossMinutes: 0,
      crossesMidnight: false,
      errorCode: 'INCOMPLETE_TIME',
      errorMessage: 'Both Loss Start Time and Loss End Time are required.',
    };
  }

  const startMin = parseTimeToMinutes(cleanStart);
  const endMin = parseTimeToMinutes(cleanEnd);
  if (startMin === null || endMin === null) {
    return {
      valid: false,
      interval: null,
      lossMinutes: 0,
      crossesMidnight: false,
      errorCode: 'INVALID_TIME_FORMAT',
      errorMessage: 'Loss Start Time and End Time must be in valid HH:mm format.',
    };
  }

  if (startMin === endMin) {
    return {
      valid: false,
      interval: null,
      lossMinutes: 0,
      crossesMidnight: false,
      errorCode: 'END_BEFORE_START',
      errorMessage: 'Loss End Time must be after Loss Start Time.',
    };
  }

  const timeline = resolveShiftTimeline(options);

  if (timeline.crossesMidnight) {
    const startAbs = mapClockMinutesToShiftTimeline(startMin, timeline.shiftOriginMin, true);
    const endAbs = mapClockMinutesToShiftTimeline(endMin, timeline.shiftOriginMin, true);
    if (endAbs <= startAbs) {
      return {
        valid: false,
        interval: null,
        lossMinutes: 0,
        crossesMidnight: false,
        errorCode: 'END_BEFORE_START',
        errorMessage: `Loss End Time (${cleanEnd}) must be after Loss Start Time (${cleanStart}).`,
      };
    }
    const lossMinutes = endAbs - startAbs;
    return {
      valid: true,
      interval: { start: startAbs, end: endAbs },
      lossMinutes,
      crossesMidnight: startAbs < 1440 && endAbs > 1440,
    };
  }

  // Daytime context:
  // If endMin > startMin -> straightforward same-day interval.
  if (endMin > startMin) {
    return {
      valid: true,
      interval: { start: startMin, end: endMin },
      lossMinutes: endMin - startMin,
      crossesMidnight: false,
    };
  }

  // endMin < startMin in daytime context:
  // Only permit genuine late-night midnight crossover (start >= 18:00 and end <= 06:00).
  // Otherwise (e.g., 14:00 -> 13:00), flag as invalid reversed time!
  if (startMin >= 18 * 60 && endMin <= 6 * 60) {
    const endAbs = 1440 + endMin;
    return {
      valid: true,
      interval: { start: startMin, end: endAbs },
      lossMinutes: endAbs - startMin,
      crossesMidnight: true,
    };
  }

  return {
    valid: false,
    interval: null,
    lossMinutes: 0,
    crossesMidnight: false,
    errorCode: 'END_BEFORE_START',
    errorMessage: `Loss End Time (${cleanEnd}) must be after Loss Start Time (${cleanStart}).`,
  };
}

/**
 * Recomputes all Point 6 Production Loss rows, totals, merged unique downtime minutes,
 * and structured validation issues (including overlap detection unless explicitly allowed).
 * Blank or incomplete entries are NEVER counted in totals.
 */
export function recomputeProductionLosses(
  inputRows: readonly DprProductionLossInput[],
  options: {
    reportDate: string;
    shiftId?: string;
    shiftName?: string;
    fromTime?: string;
    toTime?: string;
    allowOverlappingLosses?: boolean;
  }
): {
  rows: DprProductionLossEntry[];
  validRows: DprProductionLossEntry[];
  validIntervals: MinuteInterval[];
  totals: DprProductionLossTotals;
  issues: DprProductionLossValidationIssue[];
  overlappingRowIds: string[];
} {
  const rows: DprProductionLossEntry[] = [];
  const validRows: DprProductionLossEntry[] = [];
  const issues: DprProductionLossValidationIssue[] = [];
  const resolvedWithMeta: Array<{
    rowId: string;
    rowIndex: number;
    startTime: string;
    endTime: string;
    interval: MinuteInterval;
  }> = [];

  let totalLossMinutes = 0;

  inputRows.forEach((raw, idx) => {
    const rowId = String(raw.id || `loss_${idx + 1}`).trim();
    const isBlank = isLossRowCompletelyBlank(raw);
    const startTime = String(raw.startTime || '').trim();
    const endTime = String(raw.endTime || '').trim();
    const department = String(raw.department || '').trim();
    const concernPerson = String(raw.concernPerson || '').trim();
    const concernPersonHod = String(raw.concernPersonHod || '').trim();
    const lossReason = String(raw.lossReason || '').trim();
    const detailedRemarks = String(raw.detailedRemarks || '').trim();

    if (isBlank) {
      rows.push({
        id: rowId,
        srNo: idx + 1,
        lossDate: options.reportDate,
        startTime: '',
        endTime: '',
        lossMinutes: 0,
        lossDurationFormatted: '00:00',
        crossesMidnight: false,
        departmentId: raw.departmentId ? String(raw.departmentId).trim() : '',
        department: '',
        concernPerson: '',
        concernPersonHod: '',
        lossReason: '',
        detailedRemarks: '',
      });
      return;
    }

    const resolved = resolveLossIntervalOnTimeline(startTime, endTime, {
      shiftId: options.shiftId,
      shiftName: options.shiftName,
      fromTime: options.fromTime,
      toTime: options.toTime,
    });

    const entry: DprProductionLossEntry = {
      id: rowId,
      srNo: idx + 1,
      lossDate: options.reportDate,
      startTime,
      endTime,
      lossMinutes: resolved.valid ? resolved.lossMinutes : 0,
      lossDurationFormatted: resolved.valid ? formatMinutesToHHMM(resolved.lossMinutes) : '00:00',
      crossesMidnight: resolved.valid ? resolved.crossesMidnight : false,
      ...(raw.departmentId ? { departmentId: String(raw.departmentId).trim() } : {}),
      department,
      concernPerson,
      concernPersonHod,
      lossReason,
      detailedRemarks,
    };

    rows.push(entry);

    if (!resolved.valid) {
      issues.push({
        rowId,
        rowIndex: idx,
        code: resolved.errorCode || 'INCOMPLETE_TIME',
        message: `Loss #${idx + 1}: ${resolved.errorMessage || 'Invalid loss time range.'}`,
      });
    } else if (resolved.interval) {
      validRows.push(entry);
      totalLossMinutes += resolved.lossMinutes;
      resolvedWithMeta.push({
        rowId,
        rowIndex: idx,
        startTime,
        endTime,
        interval: resolved.interval,
      });
    }
  });

  // Detect overlapping loss entries (touching endpoints e.g. 10:00–10:30 & 10:30–11:00 are valid)
  const overlappingSet = new Set<string>();
  const sorted = [...resolvedWithMeta].sort(
    (a, b) => a.interval.start - b.interval.start || a.interval.end - b.interval.end
  );
  for (let i = 1; i < sorted.length; i += 1) {
    const prev = sorted[i - 1];
    const curr = sorted[i];
    if (curr.interval.start < prev.interval.end) {
      overlappingSet.add(prev.rowId);
      overlappingSet.add(curr.rowId);
      if (!options.allowOverlappingLosses) {
        issues.push({
          rowId: curr.rowId,
          rowIndex: curr.rowIndex,
          code: 'OVERLAPPING_LOSS',
          message: `Loss #${curr.rowIndex + 1} (${curr.startTime}–${curr.endTime}) overlaps with Loss #${prev.rowIndex + 1} (${prev.startTime}–${prev.endTime}). Adjust timings or enable "Allow overlapping loss entries".`,
        });
      }
    }
  }

  const validIntervals = mergeMinuteIntervals(resolvedWithMeta.map((m) => m.interval));
  const mergedUniqueLossMinutes = totalIntervalMinutes(validIntervals);

  return {
    rows,
    validRows,
    validIntervals,
    totals: {
      totalLossEvents: validRows.length,
      totalLossMinutes,
      totalLossTimeFormatted: formatMinutesToHHMM(totalLossMinutes),
      mergedUniqueLossMinutes,
      mergedUniqueLossTimeFormatted: formatMinutesToHHMM(mergedUniqueLossMinutes),
    },
    issues,
    overlappingRowIds: Array.from(overlappingSet),
  };
}

// ============================================================================
// POINT 7 — BREAK TIME DEDUCTION & ACCURATE UPH PERFORMANCE ANALYSIS ENGINE
// ============================================================================

export function classifyDprUphStatus(input: {
  netAvailableMinutes: number;
  actualQuantity: number;
  standardUph: number | null;
  uphAchievementPercent: number | null;
}): DprUphStatus {
  if (input.netAvailableMinutes <= 0) return 'N/A';
  if (input.actualQuantity <= 0) return 'No Production';
  if (
    input.standardUph === null ||
    input.standardUph <= 0 ||
    input.uphAchievementPercent === null
  ) {
    return 'N/A';
  }
  if (input.uphAchievementPercent >= 100) return 'Target Achieved';
  if (input.uphAchievementPercent >= 90) return 'Near Target';
  return 'Below Target';
}

/**
 * Resolves configured Lunch and Tea break intervals on the active shift timeline.
 * IMPORTANT: If a break's startTime is empty/not configured, we DO NOT invent or guess a clock time!
 * Its configured duration is reported as `unallocatedBreakMinutes` so shift-level break deduction
 * still applies accurately (Day = 45m, Night = 50m) without guessing hourly slot allocation.
 */
export function resolveShiftBreakIntervals(input: {
  shiftId?: string;
  shiftName?: string;
  fromTime?: string;
  toTime?: string;
  shiftStartTime?: string;
  breakConfig?: DprShiftBreakConfig | null;
}): {
  shiftKey: 'DAY' | 'NIGHT';
  shiftLabel: 'Day Shift' | 'Night Shift';
  lunchConfiguredDuration: number;
  teaConfiguredDuration: number;
  lunchStartTime: string;
  teaStartTime: string;
  lunchIntervals: MinuteInterval[];
  teaIntervals: MinuteInterval[];
  allConfiguredBreakIntervals: MinuteInterval[];
  unallocatedBreakMinutes: number;
  missingBreakTimingLabels: string[];
} {
  const normalized = normalizeDprShiftBreakConfig(input.breakConfig);
  const timeline = resolveShiftTimeline(input);
  const shiftKey: 'DAY' | 'NIGHT' = timeline.isNight ? 'NIGHT' : 'DAY';
  const shiftLabel: 'Day Shift' | 'Night Shift' = timeline.isNight ? 'Night Shift' : 'Day Shift';
  const cfg = timeline.isNight ? normalized.night : normalized.day;

  const lunchIntervals: MinuteInterval[] = [];
  const teaIntervals: MinuteInterval[] = [];
  const missingBreakTimingLabels: string[] = [];
  let unallocatedBreakMinutes = 0;

  const lunchStartMin = parseTimeToMinutes(cfg.lunch.startTime);
  if (cfg.lunch.durationMinutes > 0) {
    if (lunchStartMin !== null) {
      const startAbs = mapClockMinutesToShiftTimeline(
        lunchStartMin,
        timeline.shiftOriginMin,
        timeline.crossesMidnight
      );
      lunchIntervals.push({ start: startAbs, end: startAbs + cfg.lunch.durationMinutes });
    } else {
      unallocatedBreakMinutes += cfg.lunch.durationMinutes;
      missingBreakTimingLabels.push(`Lunch Break (${cfg.lunch.durationMinutes} min)`);
    }
  }

  const teaStartMin = parseTimeToMinutes(cfg.tea.startTime);
  if (cfg.tea.durationMinutes > 0) {
    if (teaStartMin !== null) {
      const startAbs = mapClockMinutesToShiftTimeline(
        teaStartMin,
        timeline.shiftOriginMin,
        timeline.crossesMidnight
      );
      teaIntervals.push({ start: startAbs, end: startAbs + cfg.tea.durationMinutes });
    } else {
      unallocatedBreakMinutes += cfg.tea.durationMinutes;
      missingBreakTimingLabels.push(`Tea Break (${cfg.tea.durationMinutes} min)`);
    }
  }

  const allConfiguredBreakIntervals = mergeMinuteIntervals([...lunchIntervals, ...teaIntervals]);

  return {
    shiftKey,
    shiftLabel,
    lunchConfiguredDuration: cfg.lunch.durationMinutes,
    teaConfiguredDuration: cfg.tea.durationMinutes,
    lunchStartTime: lunchStartMin !== null ? cfg.lunch.startTime : '',
    teaStartTime: teaStartMin !== null ? cfg.tea.startTime : '',
    lunchIntervals,
    teaIntervals,
    allConfiguredBreakIntervals,
    unallocatedBreakMinutes,
    missingBreakTimingLabels,
  };
}

/**
 * Master Point 7 Calculation Engine:
 * - Deducts Lunch & Tea Breaks accurately (Day 45m, Night 50m), never double-deducting.
 * - Allocates configured breaks to exact overlapping hourly slots (including cross-hour & cross-midnight).
 * - Deducts Point 6 production downtime overlapping each slot/shift WITHOUT double-counting break overlaps.
 * - Never counts scheduled breaks as production loss.
 * - Never lets Net Available Production Time become negative.
 * - Computes Model-wise and Overall Weighted UPH accurately (Total Actual Qty / Total Applicable Net Hours).
 */
export function calculateDprUphAnalysis(input: {
  reportDate: string;
  shiftId?: string;
  shiftName?: string;
  fromTime: string;
  toTime: string;
  shiftStartTime?: string;
  hourlyRows: readonly DprHourlyRow[];
  productionLosses?: readonly DprProductionLossInput[];
  allowOverlappingLosses?: boolean;
  breakConfig?: DprShiftBreakConfig | null;
}): DprUphAnalysisResult {
  const timeline = resolveShiftTimeline({
    shiftId: input.shiftId,
    shiftName: input.shiftName,
    fromTime: input.fromTime,
    toTime: input.toTime,
    shiftStartTime: input.shiftStartTime,
  });

  const shiftWindowList: MinuteInterval[] =
    timeline.shiftWindow.end > timeline.shiftWindow.start ? [timeline.shiftWindow] : [];
  const scheduledShiftMinutes = totalIntervalMinutes(shiftWindowList);

  const breaks = resolveShiftBreakIntervals({
    shiftId: input.shiftId,
    shiftName: input.shiftName,
    fromTime: input.fromTime,
    toTime: input.toTime,
    shiftStartTime: input.shiftStartTime,
    breakConfig: input.breakConfig,
  });

  const lossesComputed = recomputeProductionLosses(input.productionLosses || [], {
    reportDate: input.reportDate,
    shiftId: input.shiftId,
    shiftName: input.shiftName,
    fromTime: input.fromTime,
    toTime: input.toTime,
    allowOverlappingLosses: input.allowOverlappingLosses,
  });
  const mergedLossIntervals = lossesComputed.validIntervals;

  // Shift-level interval set operations (guaranteed zero double-counting)
  const lunchInShift = intersectMinuteIntervals(shiftWindowList, breaks.lunchIntervals);
  const teaInShift = intersectMinuteIntervals(shiftWindowList, breaks.teaIntervals);
  const configuredBreaksInShift = mergeMinuteIntervals([...lunchInShift, ...teaInShift]);
  const allocatedBreakMinutesInShift = totalIntervalMinutes(configuredBreaksInShift);

  const lunchBreakMinutesForSummary =
    breaks.lunchStartTime !== ''
      ? totalIntervalMinutes(lunchInShift)
      : Math.min(breaks.lunchConfiguredDuration, scheduledShiftMinutes);
  const teaBreakMinutesForSummary =
    breaks.teaStartTime !== ''
      ? totalIntervalMinutes(teaInShift)
      : Math.min(
          breaks.teaConfiguredDuration,
          Math.max(0, scheduledShiftMinutes - lunchBreakMinutesForSummary)
        );

  const rawTotalBreakBeforeCap = allocatedBreakMinutesInShift + breaks.unallocatedBreakMinutes;
  const totalScheduledBreakMinutes = Math.min(scheduledShiftMinutes, rawTotalBreakBeforeCap);

  const rawDowntimeInShift = intersectMinuteIntervals(shiftWindowList, mergedLossIntervals);
  const rawDowntimeInShiftMinutes = totalIntervalMinutes(rawDowntimeInShift);

  const downtimeOverlappingBreak = intersectMinuteIntervals(
    rawDowntimeInShift,
    configuredBreaksInShift
  );
  const downtimeOverlappingBreakMinutes = totalIntervalMinutes(downtimeOverlappingBreak);

  const effectiveDowntimeIntervalsInShift = subtractMinuteIntervals(
    rawDowntimeInShift,
    configuredBreaksInShift
  );
  const effectiveDowntimeMinutes = totalIntervalMinutes(effectiveDowntimeIntervalsInShift);

  // Net Available Production Time at Shift level (never negative)
  const netAvailableAfterConfigured = totalIntervalMinutes(
    subtractMinuteIntervals(
      shiftWindowList,
      mergeMinuteIntervals([...configuredBreaksInShift, ...effectiveDowntimeIntervalsInShift])
    )
  );
  const shiftNetAvailableMinutes = Math.max(
    0,
    netAvailableAfterConfigured - breaks.unallocatedBreakMinutes
  );
  const shiftNetAvailableHours = shiftNetAvailableMinutes / 60;

  const breakSummary: DprBreakSummary = {
    shiftId: breaks.shiftKey,
    shiftLabel: breaks.shiftLabel,
    lunchBreakMinutes: lunchBreakMinutesForSummary,
    lunchStartTime: breaks.lunchStartTime,
    teaBreakMinutes: teaBreakMinutesForSummary,
    teaStartTime: breaks.teaStartTime,
    totalScheduledBreakMinutes,
    allocatedBreakMinutesInShift,
    unallocatedBreakMinutes: breaks.unallocatedBreakMinutes,
    hasExactBreakTimings: breaks.missingBreakTimingLabels.length === 0,
    missingBreakTimingLabels: breaks.missingBreakTimingLabels,
    scheduledShiftMinutes,
    rawDowntimeInShiftMinutes,
    downtimeOverlappingBreakMinutes,
    effectiveDowntimeMinutes,
    netAvailableProductionMinutes: shiftNetAvailableMinutes,
    netAvailableProductionHours: roundTo2Decimals(shiftNetAvailableHours),
    netAvailableFormatted: formatMinutesToHHMM(shiftNetAvailableMinutes),
  };

  // Build exact minute breakdown for each of the 13 shift-aligned hourly slots
  const slotMetas = getDprHourlySlotsForShift(
    input.shiftId,
    input.shiftName,
    input.shiftStartTime
  );

  const slotTimeBreakdown = slotMetas.map((meta, idx) => {
    const slotStartAbs = timeline.slotOriginMin + idx * 60;
    const slotEndAbs = slotStartAbs + 60;
    const slotInterval: MinuteInterval[] = [{ start: slotStartAbs, end: slotEndAbs }];

    // Intersect slot with actual scheduled shift working period [fromTime, toTime)
    const activeSlotWindow = intersectMinuteIntervals(slotInterval, shiftWindowList);
    const scheduledMinutes = totalIntervalMinutes(activeSlotWindow);

    const lunchInSlot = intersectMinuteIntervals(activeSlotWindow, breaks.lunchIntervals);
    const teaInSlot = intersectMinuteIntervals(activeSlotWindow, breaks.teaIntervals);
    const allBreaksInSlot = mergeMinuteIntervals([...lunchInSlot, ...teaInSlot]);

    const lunchBreakMinutes = totalIntervalMinutes(lunchInSlot);
    const teaBreakMinutes = totalIntervalMinutes(teaInSlot);
    const scheduledBreakMinutes = totalIntervalMinutes(allBreaksInSlot);

    const rawLossInSlot = intersectMinuteIntervals(activeSlotWindow, mergedLossIntervals);
    const rawLossMinutes = totalIntervalMinutes(rawLossInSlot);

    const lossOverlapWithBreak = intersectMinuteIntervals(rawLossInSlot, allBreaksInSlot);
    const lossOverlapWithBreakMinutes = totalIntervalMinutes(lossOverlapWithBreak);

    const effectiveLossInSlot = subtractMinuteIntervals(rawLossInSlot, allBreaksInSlot);
    const productionLossMinutes = totalIntervalMinutes(effectiveLossInSlot);

    const netAvailableIntervals = subtractMinuteIntervals(
      activeSlotWindow,
      mergeMinuteIntervals([...allBreaksInSlot, ...effectiveLossInSlot])
    );
    const netAvailableMinutes = totalIntervalMinutes(netAvailableIntervals);

    return {
      slotKey: meta.key,
      slotLabel: meta.label,
      shortLabel: meta.shortLabel,
      scheduledMinutes,
      lunchBreakMinutes,
      teaBreakMinutes,
      scheduledBreakMinutes,
      rawLossMinutes,
      lossOverlapWithBreakMinutes,
      productionLossMinutes,
      netAvailableMinutes,
    };
  });

  // Compute model-wise hourly & aggregate UPH performance
  const activeModels = input.hourlyRows.filter(
    (row) =>
      row.modelName.trim() !== '' ||
      row.uph !== null ||
      DPR_HOURLY_SLOT_KEYS.some((k) => row.slots[k] !== null)
  );

  const lineActiveSlotKeys = new Set<DprHourlySlotKey>();

  const models: DprModelUphPerformance[] = activeModels.map((row, modelIdx) => {
    const standardUph =
      row.uph !== null && Number.isFinite(row.uph) && row.uph >= 0 ? row.uph : null;

    let activeSlotCount = 0;
    let modelScheduledMin = 0;
    let modelBreakMin = 0;
    let modelLossMin = 0;
    let modelNetMin = 0;
    let modelActualQty = 0;
    let modelExpectedQtyRaw = 0;

    const hourlyMetrics: DprHourlySlotUphMetric[] = slotTimeBreakdown.map((slotInfo) => {
      const rawSlotVal = row.slots[slotInfo.slotKey];
      const hasEntry = rawSlotVal !== null && rawSlotVal !== undefined;
      const actualQuantity = hasEntry ? Number(rawSlotVal) || 0 : 0;

      const netAvailableMinutes = slotInfo.netAvailableMinutes;
      const netAvailableHoursExact = netAvailableMinutes / 60;

      const expectedQuantityExact =
        standardUph !== null && standardUph > 0 && netAvailableMinutes > 0
          ? standardUph * netAvailableHoursExact
          : 0;

      const actualUphExact =
        netAvailableMinutes > 0 ? actualQuantity / netAvailableHoursExact : null;

      const uphAchievementPercentExact =
        actualUphExact !== null && standardUph !== null && standardUph > 0
          ? (actualUphExact / standardUph) * 100
          : null;

      const uphDifferenceExact =
        actualUphExact !== null && standardUph !== null && standardUph > 0
          ? actualUphExact - standardUph
          : null;

      const status = classifyDprUphStatus({
        netAvailableMinutes,
        actualQuantity,
        standardUph,
        uphAchievementPercent: uphAchievementPercentExact,
      });

      if (hasEntry) {
        activeSlotCount += 1;
        lineActiveSlotKeys.add(slotInfo.slotKey);
        modelScheduledMin += slotInfo.scheduledMinutes;
        modelBreakMin += slotInfo.scheduledBreakMinutes;
        modelLossMin += slotInfo.productionLossMinutes;
        modelNetMin += netAvailableMinutes;
        modelActualQty += actualQuantity;
        modelExpectedQtyRaw += expectedQuantityExact;
      }

      return {
        slotKey: slotInfo.slotKey,
        slotLabel: slotInfo.slotLabel,
        shortLabel: slotInfo.shortLabel,
        hasProductionEntry: hasEntry,
        standardUph,
        actualQuantity: roundTo2Decimals(actualQuantity),
        scheduledMinutes: slotInfo.scheduledMinutes,
        lunchBreakMinutes: slotInfo.lunchBreakMinutes,
        teaBreakMinutes: slotInfo.teaBreakMinutes,
        scheduledBreakMinutes: slotInfo.scheduledBreakMinutes,
        rawLossMinutes: slotInfo.rawLossMinutes,
        lossOverlapWithBreakMinutes: slotInfo.lossOverlapWithBreakMinutes,
        productionLossMinutes: slotInfo.productionLossMinutes,
        netAvailableMinutes,
        netAvailableHours: roundTo2Decimals(netAvailableHoursExact),
        expectedQuantity: roundTo2Decimals(expectedQuantityExact),
        actualUph: actualUphExact !== null ? roundTo2Decimals(actualUphExact) : null,
        uphAchievementPercent:
          uphAchievementPercentExact !== null
            ? roundTo2Decimals(uphAchievementPercentExact)
            : null,
        uphDifference: uphDifferenceExact !== null ? roundTo2Decimals(uphDifferenceExact) : null,
        status,
      };
    });

    // If unallocated break minutes exist (start times not configured yet) and this single model
    // covers the shift (or has active slots), adjust model net minutes once at aggregate level
    // without exceeding its available time.
    let adjustedModelBreakMin = modelBreakMin;
    let adjustedModelNetMin = modelNetMin;
    let adjustedModelExpectedQty = modelExpectedQtyRaw;

    if (breaks.unallocatedBreakMinutes > 0 && activeSlotCount > 0 && activeModels.length === 1) {
      const deduct = Math.min(breaks.unallocatedBreakMinutes, adjustedModelNetMin);
      adjustedModelBreakMin += deduct;
      adjustedModelNetMin = Math.max(0, adjustedModelNetMin - deduct);
      adjustedModelExpectedQty =
        standardUph !== null && standardUph > 0 && adjustedModelNetMin > 0
          ? standardUph * (adjustedModelNetMin / 60)
          : 0;
    }

    const modelNetHoursExact = adjustedModelNetMin / 60;
    const modelActualUphExact =
      adjustedModelNetMin > 0 ? modelActualQty / modelNetHoursExact : null;
    const modelAchievementExact =
      modelActualUphExact !== null && standardUph !== null && standardUph > 0
        ? (modelActualUphExact / standardUph) * 100
        : null;
    const modelDiffExact =
      modelActualUphExact !== null && standardUph !== null && standardUph > 0
        ? modelActualUphExact - standardUph
        : null;

    return {
      rowId: row.id,
      srNo: modelIdx + 1,
      modelName: row.modelName.trim() || `Model #${modelIdx + 1}`,
      standardUph,
      activeSlotCount,
      totalScheduledMinutes: modelScheduledMin,
      totalScheduledBreakMinutes: adjustedModelBreakMin,
      totalProductionLossMinutes: modelLossMin,
      netAvailableMinutes: adjustedModelNetMin,
      netAvailableHours: roundTo2Decimals(modelNetHoursExact),
      totalExpectedQuantity: roundTo2Decimals(adjustedModelExpectedQty),
      totalActualQuantity: roundTo2Decimals(modelActualQty),
      actualUph: modelActualUphExact !== null ? roundTo2Decimals(modelActualUphExact) : null,
      uphAchievementPercent:
        modelAchievementExact !== null ? roundTo2Decimals(modelAchievementExact) : null,
      uphDifference: modelDiffExact !== null ? roundTo2Decimals(modelDiffExact) : null,
      status: classifyDprUphStatus({
        netAvailableMinutes: adjustedModelNetMin,
        actualQuantity: modelActualQty,
        standardUph,
        uphAchievementPercent: modelAchievementExact,
      }),
      hourlyMetrics,
    };
  });

  // Overall Line Production Performance (Weighted UPH — never simple average of model percentages,
  // and line downtime / breaks are NEVER multiplied when multiple models run simultaneously!)
  const hasAnyActiveSlot = lineActiveSlotKeys.size > 0;
  let overallApplicableBreakMinutes = 0;
  let overallApplicableDowntimeMinutes = 0;
  let overallApplicableNetMinutes = 0;

  if (hasAnyActiveSlot) {
    for (const slotInfo of slotTimeBreakdown) {
      if (!lineActiveSlotKeys.has(slotInfo.slotKey)) continue;
      overallApplicableBreakMinutes += slotInfo.scheduledBreakMinutes;
      overallApplicableDowntimeMinutes += slotInfo.productionLossMinutes;
      overallApplicableNetMinutes += slotInfo.netAvailableMinutes;
    }

    // Apply any unconfigured shift break duration once at overall level (never double-deducted)
    if (breaks.unallocatedBreakMinutes > 0) {
      const deduct = Math.min(breaks.unallocatedBreakMinutes, overallApplicableNetMinutes);
      overallApplicableBreakMinutes += deduct;
      overallApplicableNetMinutes = Math.max(0, overallApplicableNetMinutes - deduct);
    }
  } else {
    overallApplicableBreakMinutes = totalScheduledBreakMinutes;
    overallApplicableDowntimeMinutes = effectiveDowntimeMinutes;
    overallApplicableNetMinutes = shiftNetAvailableMinutes;
  }

  const totalActualQuantityExact = models.reduce((sum, m) => sum + m.totalActualQuantity, 0);

  // Compute exact total expected quantity across active model-slots
  let totalExpectedQuantityExact = 0;
  let hasAnyPositiveTargetUph = false;

  if (breaks.unallocatedBreakMinutes > 0 && activeModels.length > 1 && hasAnyActiveSlot) {
    // Distribute unallocated shift break proportionally across model active net time for expected qty consistency
    const totalRawModelNet = models.reduce((sum, m) => sum + m.netAvailableMinutes, 0);
    const scaleFactor =
      totalRawModelNet > 0
        ? Math.max(0, totalRawModelNet - breaks.unallocatedBreakMinutes) / totalRawModelNet
        : 0;
    for (const m of models) {
      if (m.standardUph !== null && m.standardUph > 0) {
        hasAnyPositiveTargetUph = true;
        totalExpectedQuantityExact += m.standardUph * ((m.netAvailableMinutes * scaleFactor) / 60);
      }
    }
  } else {
    for (const m of models) {
      if (m.standardUph !== null && m.standardUph > 0) {
        hasAnyPositiveTargetUph = true;
        totalExpectedQuantityExact += m.standardUph * (m.netAvailableMinutes / 60);
      }
    }
  }

  const overallNetHoursExact = overallApplicableNetMinutes / 60;
  const overallActualUphExact =
    overallApplicableNetMinutes > 0 ? totalActualQuantityExact / overallNetHoursExact : null;
  const overallStandardUphExact =
    overallApplicableNetMinutes > 0 && hasAnyPositiveTargetUph
      ? totalExpectedQuantityExact / overallNetHoursExact
      : null;

  const overallAchievementExact =
    overallActualUphExact !== null &&
    overallStandardUphExact !== null &&
    overallStandardUphExact > 0
      ? (overallActualUphExact / overallStandardUphExact) * 100
      : null;

  const overallDiffExact =
    overallActualUphExact !== null &&
    overallStandardUphExact !== null &&
    overallStandardUphExact > 0
      ? overallActualUphExact - overallStandardUphExact
      : null;

  const overall: DprOverallUphPerformance = {
    standardUph:
      overallStandardUphExact !== null ? roundTo2Decimals(overallStandardUphExact) : null,
    actualUph: overallActualUphExact !== null ? roundTo2Decimals(overallActualUphExact) : null,
    totalExpectedQuantity: roundTo2Decimals(totalExpectedQuantityExact),
    totalActualQuantity: roundTo2Decimals(totalActualQuantityExact),
    totalScheduledBreakMinutes: overallApplicableBreakMinutes,
    totalProductionDowntimeMinutes: overallApplicableDowntimeMinutes,
    netAvailableProductionMinutes: overallApplicableNetMinutes,
    netAvailableProductionHours: roundTo2Decimals(overallNetHoursExact),
    netAvailableFormatted: formatMinutesToHHMM(overallApplicableNetMinutes),
    overallUphAchievementPercent:
      overallAchievementExact !== null ? roundTo2Decimals(overallAchievementExact) : null,
    uphDifference: overallDiffExact !== null ? roundTo2Decimals(overallDiffExact) : null,
    status: classifyDprUphStatus({
      netAvailableMinutes: overallApplicableNetMinutes,
      actualQuantity: totalActualQuantityExact,
      standardUph: overallStandardUphExact,
      uphAchievementPercent: overallAchievementExact,
    }),
  };

  return {
    breakSummary,
    overall,
    models,
    slotTimeBreakdown,
  };
}

export function normalizeDuplicateSegment(value: string): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_-]/g, '');
}

/**
 * Deterministic natural key preventing duplicate DPR submissions for the exact
 * same Date + Production Line + Shift combination.
 */
export function buildDprDuplicateKey(
  reportDate: string,
  productionLine: string,
  shiftId: string
): string {
  const cleanDate = String(reportDate || '').trim();
  const cleanLine = normalizeDuplicateSegment(productionLine);
  const cleanShift = normalizeDuplicateSegment(shiftId);
  return `${cleanDate}__${cleanLine}__${cleanShift}`;
}

export function collectModelNamesIndex(
  hourlyRows: DprHourlyRow[],
  summaryRows: DprSummaryRow[]
): string[] {
  const seen = new Map<string, string>();
  for (const row of hourlyRows) {
    const name = row.modelName.trim();
    if (name && !seen.has(name.toLowerCase())) {
      seen.set(name.toLowerCase(), name);
    }
  }
  for (const row of summaryRows) {
    const name = row.model.trim();
    if (name && !seen.has(name.toLowerCase())) {
      seen.set(name.toLowerCase(), name);
    }
  }
  return Array.from(seen.values());
}

export function formatNumberDisplay(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '';
  return Number.isInteger(value)
    ? value.toLocaleString('en-IN')
    : value.toLocaleString('en-IN', { maximumFractionDigits: 2 });
}

export function formatHoursDisplay(hours: number): string {
  if (!Number.isFinite(hours) || hours <= 0) return '0.00 hrs';
  return `${hours.toFixed(2)} hrs`;
}
