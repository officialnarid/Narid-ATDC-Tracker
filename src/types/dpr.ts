export type DprWorkingStatusValue = 'Running' | 'Completed' | 'Stopped';

export type DprHourlySlotKey =
  | 'h09_10'
  | 'h10_11'
  | 'h11_12'
  | 'h12_13'
  | 'h13_14'
  | 'h14_15'
  | 'h15_16'
  | 'h16_17'
  | 'h17_18'
  | 'h18_19'
  | 'h19_20'
  | 'h20_21'
  | 'h21_22';

export interface DprHourlySlotMeta {
  key: DprHourlySlotKey;
  label: string;
  shortLabel: string;
}

export type DprHourlySlotsMap = Record<DprHourlySlotKey, number | null>;
export type DprHourlySlotTotalsMap = Record<DprHourlySlotKey, number>;

export interface DprHeaderInfo {
  reportDate: string; // YYYY-MM-DD
  productionLineId?: string;
  productionLine: string; // e.g., MI-01, FATP-STB
  shiftId: string; // 'DAY' | 'NIGHT'
  shiftName: string; // 'Day Shift' | 'Night Shift'
  drafter: string;
  supervisor: string;
  hod: string;
  company?: string;
  contractor?: string;
}

export interface DprManpowerDetails {
  directManpower: number; // Staff Employee
  indirectManpower: number; // Line Leader / Material Feeder
  mpStatus: string;
  contractorDirectManpower: number;
  totalManpower: number; // Strictly Staff Employee + Line Leader / Material Feeder + Contractor Direct
}

export interface DprWorkingStatus {
  fromTime: string; // HH:mm
  toTime: string; // HH:mm
  regularWorkingHours: number;
  regularWorkingMinutes: number;
  otHours: number;
  totalWorkingHours: number;
  totalWorkingMinutes: number;
  crossesMidnight: boolean;
  scheduledShiftMinutes?: number;
  status?: DprWorkingStatusValue;
}

export interface DprHourlyRow {
  id: string;
  srNo: number;
  modelName: string;
  uph: number | null;
  slots: DprHourlySlotsMap;
  totalQuantity: number;
  remarks: string;
}

export interface DprHourlyTotals {
  slots: DprHourlySlotTotalsMap;
  totalUph: number;
  grandTotalQuantity: number;
}

export interface DprSummaryRow {
  id: string;
  sNo: number;
  date: string; // YYYY-MM-DD
  model: string;
  packing: number;
  input: number;
  scrap: number;
  repairing: number;
  remarks: string;
}

export interface DprSummaryTotals {
  totalPacking: number;
  totalInput: number;
  totalScrap: number;
  totalRepairing: number;
}

// ============================================================================
// POINT 6 — PRODUCTION LOSS / DOWNTIME TYPES
// ============================================================================

export interface DprProductionLossEntry {
  id: string;
  srNo: number;
  lossDate: string; // YYYY-MM-DD (automatically synced from DPR Date)
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  lossMinutes: number; // Auto-calculated duration in minutes
  lossDurationFormatted: string; // HH:MM
  crossesMidnight: boolean;
  departmentId?: string;
  department: string; // Concern Department (from Department Master)
  concernPerson: string;
  concernPersonHod: string;
  lossReason: string;
  detailedRemarks: string;
}

export interface DprProductionLossInput {
  id?: string;
  srNo?: number;
  lossDate?: string;
  startTime: string;
  endTime: string;
  departmentId?: string;
  department: string;
  concernPerson?: string;
  concernPersonHod?: string;
  lossReason?: string;
  detailedRemarks?: string;
}

export interface DprProductionLossValidationIssue {
  rowId: string;
  rowIndex: number;
  code:
    | 'INCOMPLETE_TIME'
    | 'INVALID_TIME_FORMAT'
    | 'END_BEFORE_START'
    | 'OVERLAPPING_LOSS'
    | 'MISSING_REQUIRED_FIELDS';
  message: string;
}

export interface DprProductionLossTotals {
  totalLossEvents: number;
  totalLossMinutes: number;
  totalLossTimeFormatted: string; // HH:MM
  mergedUniqueLossMinutes: number;
  mergedUniqueLossTimeFormatted: string; // HH:MM
}

// ============================================================================
// POINT 7 — SHIFT BREAK CONFIG & UPH PERFORMANCE ANALYSIS TYPES
// ============================================================================

export interface DprBreakWindowConfig {
  startTime: string; // HH:mm or '' when not yet configured
  durationMinutes: number; // e.g., Day Lunch 30, Day Tea 15, Night Lunch 30, Night Tea 20
}

export interface DprSingleShiftBreakConfig {
  lunch: DprBreakWindowConfig;
  tea: DprBreakWindowConfig;
}

export interface DprShiftBreakConfig {
  day: DprSingleShiftBreakConfig;
  night: DprSingleShiftBreakConfig;
  updatedAt?: string;
  updatedBy?: string;
}

export type DprUphStatus =
  | 'Target Achieved'
  | 'Near Target'
  | 'Below Target'
  | 'No Production'
  | 'N/A';

export interface DprHourlySlotUphMetric {
  slotKey: DprHourlySlotKey;
  slotLabel: string;
  shortLabel: string;
  hasProductionEntry: boolean;
  standardUph: number | null;
  actualQuantity: number;
  scheduledMinutes: number;
  lunchBreakMinutes: number;
  teaBreakMinutes: number;
  scheduledBreakMinutes: number;
  rawLossMinutes: number;
  lossOverlapWithBreakMinutes: number;
  productionLossMinutes: number; // Effective downtime deducted (never double-counting break overlap)
  netAvailableMinutes: number;
  netAvailableHours: number;
  expectedQuantity: number;
  actualUph: number | null;
  uphAchievementPercent: number | null;
  uphDifference: number | null;
  status: DprUphStatus;
}

export interface DprModelUphPerformance {
  rowId: string;
  srNo: number;
  modelName: string;
  standardUph: number | null;
  activeSlotCount: number;
  totalScheduledMinutes: number;
  totalScheduledBreakMinutes: number;
  totalProductionLossMinutes: number;
  netAvailableMinutes: number;
  netAvailableHours: number;
  totalExpectedQuantity: number;
  totalActualQuantity: number;
  actualUph: number | null;
  uphAchievementPercent: number | null;
  uphDifference: number | null;
  status: DprUphStatus;
  hourlyMetrics: DprHourlySlotUphMetric[];
}

export interface DprBreakSummary {
  shiftId: 'DAY' | 'NIGHT';
  shiftLabel: 'Day Shift' | 'Night Shift';
  lunchBreakMinutes: number;
  lunchStartTime: string; // '' if not configured
  teaBreakMinutes: number;
  teaStartTime: string; // '' if not configured
  totalScheduledBreakMinutes: number;
  allocatedBreakMinutesInShift: number;
  unallocatedBreakMinutes: number;
  hasExactBreakTimings: boolean;
  missingBreakTimingLabels: string[];
  scheduledShiftMinutes: number;
  rawDowntimeInShiftMinutes: number;
  downtimeOverlappingBreakMinutes: number;
  effectiveDowntimeMinutes: number;
  netAvailableProductionMinutes: number;
  netAvailableProductionHours: number;
  netAvailableFormatted: string; // e.g., "07:45"
}

export interface DprOverallUphPerformance {
  standardUph: number | null; // Weighted Standard UPH = Total Expected Qty / Total Applicable Net Hours
  actualUph: number | null; // Weighted Actual UPH = Total Actual Qty / Total Applicable Net Hours
  totalExpectedQuantity: number;
  totalActualQuantity: number;
  totalScheduledBreakMinutes: number;
  totalProductionDowntimeMinutes: number;
  netAvailableProductionMinutes: number;
  netAvailableProductionHours: number;
  netAvailableFormatted: string;
  overallUphAchievementPercent: number | null;
  uphDifference: number | null;
  status: DprUphStatus;
}

export interface DprUphAnalysisResult {
  breakSummary: DprBreakSummary;
  overall: DprOverallUphPerformance;
  models: DprModelUphPerformance[];
  slotTimeBreakdown: Array<{
    slotKey: DprHourlySlotKey;
    slotLabel: string;
    shortLabel: string;
    scheduledMinutes: number;
    lunchBreakMinutes: number;
    teaBreakMinutes: number;
    scheduledBreakMinutes: number;
    rawLossMinutes: number;
    lossOverlapWithBreakMinutes: number;
    productionLossMinutes: number;
    netAvailableMinutes: number;
  }>;
}

export interface DprRecord {
  id: string;
  reportNumber?: string;
  duplicateKey: string;
  clientSubmissionId?: string;
  header: DprHeaderInfo;
  manpower: DprManpowerDetails;
  workingStatus: DprWorkingStatus;
  hourlyRows: DprHourlyRow[];
  hourlyTotals: DprHourlyTotals;
  summaryRows: DprSummaryRow[];
  summaryTotals: DprSummaryTotals;
  productionLosses: DprProductionLossEntry[];
  productionLossTotals: DprProductionLossTotals;
  allowOverlappingLosses?: boolean;
  breakConfigSnapshot?: DprShiftBreakConfig;
  uphAnalysis?: DprUphAnalysisResult;
  modelNamesIndex: string[];
  createdBy: string;
  createdByUid: string;
  createdByName?: string;
  updatedBy: string;
  updatedByUid: string;
  updatedByName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DprSavePayload {
  clientSubmissionId?: string;
  header: DprHeaderInfo;
  manpower: Omit<DprManpowerDetails, 'totalManpower'> & { totalManpower?: number };
  workingStatus: {
    fromTime: string;
    toTime: string;
    otHours?: number;
    scheduledShiftMinutes?: number;
    status?: DprWorkingStatusValue;
  };
  hourlyRows: Array<{
    id?: string;
    srNo?: number;
    modelName: string;
    uph: number | null;
    slots: Partial<DprHourlySlotsMap>;
    remarks?: string;
  }>;
  summaryRows: Array<{
    id?: string;
    sNo?: number;
    date: string;
    model: string;
    packing: number;
    input: number;
    scrap: number;
    repairing: number;
    remarks?: string;
  }>;
  productionLosses?: DprProductionLossInput[];
  allowOverlappingLosses?: boolean;
  breakConfig?: DprShiftBreakConfig;
}

export interface DprListFilters {
  search?: string;
  date?: string;
  fromDate?: string;
  toDate?: string;
  productionLine?: string;
  shiftId?: string;
  limit?: number;
}
