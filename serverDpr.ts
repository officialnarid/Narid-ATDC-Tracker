import express, { type Request, type Response } from 'express';
import crypto from 'crypto';
import { z } from 'zod';
import { isFirestorePermissionDeniedError } from './serverFirebaseAdmin.ts';
import {
  type AdminFirestoreLike,
  type VerifiedCaller,
  recordEnterpriseAuditEvent,
} from './serverSecurityAudit.ts';
import { getCachedRolePermissionsDoc } from './serverPerfCache.ts';
import {
  recordDbOpMetric,
  recordActivityTelemetry,
  recordErrorTelemetry,
} from './serverMonitoring.ts';
import {
  DPR_HOURLY_SLOT_KEYS,
  buildDprDuplicateKey,
  calculateDprUphAnalysis,
  calculateManpowerDetails,
  calculateWorkingStatus,
  collectModelNamesIndex,
  createDefaultDprShiftBreakConfig,
  isLossRowCompletelyBlank,
  normalizeDprShiftBreakConfig,
  recomputeHourlyTable,
  recomputeProductionLosses,
  recomputeSummaryTable,
} from './src/utils/dprCalculations.ts';
import type {
  DprHourlySlotKey,
  DprRecord,
  DprShiftBreakConfig,
} from './src/types/dpr.ts';

export const DPR_COLLECTION = 'production_reports';
export const DPR_BREAK_CONFIG_COLLECTION = 'system_settings';
export const DPR_BREAK_CONFIG_DOC_ID = 'dpr_shift_breaks';

/**
 * Phase 1 Access Control Policy:
 * Strictly restricts Production Report (DPR) to Super Admin only.
 * Set to `false` in a future phase when delegating DPR permissions via User Rights
 * (`role_permissions` / `user_permissions` module key: `production_dpr`).
 */
export const DPR_SUPER_ADMIN_ONLY_PHASE = true;

export type DprPermissionAction = 'view' | 'add' | 'edit' | 'delete';

export interface DprRoutesDeps {
  db: AdminFirestoreLike;
  requireVerifiedCaller: (
    req: Request,
    res: Response,
    allowedRoles: string[] | '*',
    actionLabel: string,
    options?: { prefetchUserPermission?: boolean }
  ) => Promise<VerifiedCaller | null>;
  nowProvider?: () => number;
}

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

function isValidCalendarDate(dateStr: string): boolean {
  if (!DATE_REGEX.test(dateStr)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

const NullableNonNegativeNumber = z
  .union([z.number(), z.null(), z.undefined()])
  .refine(
    (val) => val === null || val === undefined || (Number.isFinite(val) && val >= 0 && val <= 10_000_000),
    { message: 'Quantity values must be non-negative numbers.' }
  );

const NonNegativeIntSchema = z
  .number({ message: 'Manpower values must be valid numbers.' })
  .refine((val) => Number.isFinite(val) && Number.isInteger(val) && val >= 0 && val <= 100_000, {
    message: 'Manpower values must be non-negative whole numbers.',
  });

const NonNegativeSummaryNumberSchema = z
  .number({ message: 'Summary values must be valid numbers.' })
  .refine((val) => Number.isFinite(val) && val >= 0 && val <= 10_000_000, {
    message: 'Summary values must be non-negative numbers.',
  });

const OptionalTimeStringSchema = z
  .string()
  .trim()
  .refine((v) => v === '' || TIME_REGEX.test(v), {
    message: 'Time must be blank or in HH:mm format.',
  });

const DprBreakWindowSchema = z.object({
  startTime: OptionalTimeStringSchema.default(''),
  durationMinutes: z
    .number({ message: 'Break duration must be a number.' })
    .refine((v) => Number.isFinite(v) && Number.isInteger(v) && v >= 0 && v <= 180, {
      message: 'Break duration must be a whole number between 0 and 180 minutes.',
    }),
});

const DprShiftBreakConfigSchema = z.object({
  day: z.object({
    lunch: DprBreakWindowSchema,
    tea: DprBreakWindowSchema,
  }),
  night: z.object({
    lunch: DprBreakWindowSchema,
    tea: DprBreakWindowSchema,
  }),
});

const DprProductionLossInputSchema = z.object({
  id: z.string().trim().max(80).optional(),
  srNo: z.number().int().positive().max(500).optional(),
  lossDate: z
    .string()
    .trim()
    .refine((v) => v === '' || isValidCalendarDate(v), {
      message: 'Loss Date must be a valid YYYY-MM-DD date.',
    })
    .optional(),
  startTime: OptionalTimeStringSchema.default(''),
  endTime: OptionalTimeStringSchema.default(''),
  departmentId: z.string().trim().max(120).optional().default(''),
  department: z.string().trim().max(120).optional().default(''),
  concernPerson: z.string().trim().max(120).optional().default(''),
  concernPersonHod: z.string().trim().max(120).optional().default(''),
  lossReason: z.string().trim().max(200).optional().default(''),
  detailedRemarks: z.string().trim().max(500).optional().default(''),
});

const HourlySlotsInputSchema = z
  .object({
    h09_10: NullableNonNegativeNumber.optional(),
    h10_11: NullableNonNegativeNumber.optional(),
    h11_12: NullableNonNegativeNumber.optional(),
    h12_13: NullableNonNegativeNumber.optional(),
    h13_14: NullableNonNegativeNumber.optional(),
    h14_15: NullableNonNegativeNumber.optional(),
    h15_16: NullableNonNegativeNumber.optional(),
    h16_17: NullableNonNegativeNumber.optional(),
    h17_18: NullableNonNegativeNumber.optional(),
    h18_19: NullableNonNegativeNumber.optional(),
    h19_20: NullableNonNegativeNumber.optional(),
    h20_21: NullableNonNegativeNumber.optional(),
    h21_22: NullableNonNegativeNumber.optional(),
  })
  .strict();

const DprHourlyRowInputSchema = z.object({
  id: z.string().trim().max(80).optional(),
  srNo: z.number().int().positive().max(500).optional(),
  modelName: z.string().trim().max(120),
  uph: NullableNonNegativeNumber.optional(),
  slots: HourlySlotsInputSchema.optional(),
  remarks: z.string().trim().max(300).optional(),
});

const DprSummaryRowInputSchema = z.object({
  id: z.string().trim().max(80).optional(),
  sNo: z.number().int().positive().max(500).optional(),
  date: z
    .string()
    .trim()
    .refine((v) => v === '' || isValidCalendarDate(v), {
      message: 'Summary row date must be a valid YYYY-MM-DD date.',
    }),
  model: z.string().trim().max(120),
  packing: NonNegativeSummaryNumberSchema,
  input: NonNegativeSummaryNumberSchema,
  scrap: NonNegativeSummaryNumberSchema,
  repairing: NonNegativeSummaryNumberSchema,
  remarks: z.string().trim().max(300).optional(),
});

const DprSavePayloadSchema = z.object({
  clientSubmissionId: z.string().trim().min(4).max(120).optional(),
  header: z.object({
    reportDate: z
      .string()
      .trim()
      .refine(isValidCalendarDate, { message: 'Valid DPR Date (YYYY-MM-DD) is required.' }),
    productionLineId: z.string().trim().max(120).optional(),
    productionLine: z.string().trim().min(1, 'Production Line is required.').max(120),
    shiftId: z.string().trim().min(1, 'Shift is required.').max(80),
    shiftName: z.string().trim().min(1, 'Shift Name is required.').max(120),
    drafter: z.string().trim().max(120).optional().default(''),
    supervisor: z.string().trim().max(120).optional().default(''),
    hod: z.string().trim().max(120).optional().default(''),
    company: z.string().trim().max(160).optional().default(''),
    contractor: z.string().trim().max(160).optional().default(''),
  }),
  manpower: z.object({
    directManpower: NonNegativeIntSchema,
    indirectManpower: NonNegativeIntSchema,
    mpStatus: z.string().trim().max(64).optional().default(''),
    contractorDirectManpower: NonNegativeIntSchema,
  }),
  workingStatus: z.object({
    fromTime: z.string().trim().regex(TIME_REGEX, 'From Time must be in HH:mm format.'),
    toTime: z.string().trim().regex(TIME_REGEX, 'To Time must be in HH:mm format.'),
    otHours: z
      .number()
      .refine((v) => Number.isFinite(v) && v >= 0 && v <= 24, {
        message: 'OT Hours must be between 0 and 24.',
      })
      .optional(),
    scheduledShiftMinutes: z
      .number()
      .int()
      .min(60)
      .max(1440)
      .optional(),
    status: z.enum(['Running', 'Completed', 'Stopped']).optional().default('Completed'),
  }),
  hourlyRows: z
    .array(DprHourlyRowInputSchema)
    .max(100, 'Maximum 100 hourly production rows allowed per DPR.'),
  summaryRows: z
    .array(DprSummaryRowInputSchema)
    .max(100, 'Maximum 100 production summary rows allowed per DPR.'),
  productionLosses: z
    .array(DprProductionLossInputSchema)
    .max(200, 'Maximum 200 production loss entries allowed per DPR.')
    .optional()
    .default([]),
  allowOverlappingLosses: z.boolean().optional().default(false),
  breakConfig: DprShiftBreakConfigSchema.optional(),
});

/**
 * Centralized DPR authorization helper.
 * Currently enforces strict Super Admin only access (`DPR_SUPER_ADMIN_ONLY_PHASE = true`).
 * Designed so future User Rights permission enforcement (`production_dpr`) plugs in cleanly.
 */
export async function canCallerAccessDpr(
  db: AdminFirestoreLike,
  caller: VerifiedCaller,
  action: DprPermissionAction
): Promise<boolean> {
  if (caller.role === 'super_admin') {
    return true;
  }

  if (DPR_SUPER_ADMIN_ONLY_PHASE) {
    return false;
  }

  // Future Phase 2 hook: User Rights role/user permission lookup for 'production_dpr'
  try {
    const [userPermSnap, rolePermSnap] = await Promise.all([
      caller.prefetchedUserPermSnap
        ? Promise.resolve(caller.prefetchedUserPermSnap)
        : db.collection('user_permissions').doc(caller.profileDocId).get(),
      getCachedRolePermissionsDoc(db, caller.role),
    ]);
    const userPermData = userPermSnap.exists ? userPermSnap.data() : undefined;
    if (userPermData && userPermData.isCustomOverride !== false) {
      const mod = userPermData.permissions?.production_dpr;
      if (mod && typeof mod[action] === 'boolean') {
        return mod[action] === true && mod.view !== false;
      }
    }
    const rolePermData = rolePermSnap.exists ? rolePermSnap.data : undefined;
    if (rolePermData) {
      const mod = rolePermData.modulePermissions?.production_dpr;
      if (mod && typeof mod[action] === 'boolean') {
        return mod[action] === true && mod.view !== false;
      }
    }
  } catch (err: any) {
    console.warn('[DPR RBAC] Permission lookup failed; failing closed:', err?.message || err);
  }
  return false;
}

function generateReportNumber(reportDate: string, productionLine: string): string {
  const compactDate = reportDate.replace(/-/g, '');
  const lineCode = productionLine
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8) || 'LINE';
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `DPR-${compactDate}-${lineCode}-${suffix}`;
}

function hasAnyHourlySlotValue(slots?: Partial<Record<DprHourlySlotKey, number | null>>): boolean {
  if (!slots) return false;
  return DPR_HOURLY_SLOT_KEYS.some((key) => {
    const val = slots[key];
    return val !== null && val !== undefined;
  });
}

function validateRowSemantics(
  hourlyRows: z.infer<typeof DprHourlyRowInputSchema>[],
  summaryRows: z.infer<typeof DprSummaryRowInputSchema>[]
): string | null {
  for (let i = 0; i < hourlyRows.length; i += 1) {
    const row = hourlyRows[i];
    const hasData = hasAnyHourlySlotValue(row.slots) || (row.uph !== null && row.uph !== undefined);
    if (hasData && !row.modelName.trim()) {
      return `Hourly Production row #${i + 1} has production values but is missing a Model Name.`;
    }
  }
  for (let i = 0; i < summaryRows.length; i += 1) {
    const row = summaryRows[i];
    const hasData = row.packing > 0 || row.input > 0 || row.scrap > 0 || row.repairing > 0;
    if (hasData && !row.model.trim()) {
      return `Production Summary row #${i + 1} has quantity values but is missing a Model name.`;
    }
  }
  return null;
}

function sanitizeStoredDprDoc(id: string, raw: Record<string, any>): DprRecord {
  const header = raw.header || {};
  const reportDate = String(header.reportDate || '');
  const shiftId = String(header.shiftId || '');
  const shiftName = String(header.shiftName || '');
  const manpower = calculateManpowerDetails({
    directManpower: raw.manpower?.directManpower ?? 0,
    indirectManpower: raw.manpower?.indirectManpower ?? 0,
    contractorDirectManpower: raw.manpower?.contractorDirectManpower ?? 0,
    mpStatus: raw.manpower?.mpStatus ?? 'Normal',
  });
  const workingStatus = calculateWorkingStatus({
    fromTime: String(raw.workingStatus?.fromTime || '09:00'),
    toTime: String(raw.workingStatus?.toTime || '17:30'),
    status:
      raw.workingStatus?.status === 'Completed' || raw.workingStatus?.status === 'Stopped'
        ? raw.workingStatus.status
        : 'Running',
    scheduledShiftMinutes: raw.workingStatus?.scheduledShiftMinutes,
    otHoursOverride:
      typeof raw.workingStatus?.otHours === 'number' ? raw.workingStatus.otHours : undefined,
  });
  const hourlyComputed = recomputeHourlyTable(Array.isArray(raw.hourlyRows) ? raw.hourlyRows : []);
  const summaryComputed = recomputeSummaryTable(
    Array.isArray(raw.summaryRows) ? raw.summaryRows : [],
    reportDate
  );

  const allowOverlappingLosses = Boolean(raw.allowOverlappingLosses);
  const rawLosses = Array.isArray(raw.productionLosses) ? raw.productionLosses : [];
  const lossesComputed = recomputeProductionLosses(rawLosses, {
    reportDate,
    shiftId,
    shiftName,
    fromTime: workingStatus.fromTime,
    toTime: workingStatus.toTime,
    allowOverlappingLosses,
  });

  const breakConfigSnapshot = normalizeDprShiftBreakConfig(
    raw.breakConfigSnapshot || createDefaultDprShiftBreakConfig()
  );

  const uphAnalysis = calculateDprUphAnalysis({
    reportDate,
    shiftId,
    shiftName,
    fromTime: workingStatus.fromTime,
    toTime: workingStatus.toTime,
    hourlyRows: hourlyComputed.rows,
    productionLosses: lossesComputed.validRows,
    allowOverlappingLosses,
    breakConfig: breakConfigSnapshot,
  });

  return {
    id,
    reportNumber: String(raw.reportNumber || ''),
    duplicateKey: String(
      raw.duplicateKey ||
        buildDprDuplicateKey(
          reportDate,
          String(header.productionLine || ''),
          shiftId
        )
    ),
    clientSubmissionId: raw.clientSubmissionId ? String(raw.clientSubmissionId) : undefined,
    header: {
      reportDate,
      productionLineId: header.productionLineId ? String(header.productionLineId) : undefined,
      productionLine: String(header.productionLine || ''),
      shiftId,
      shiftName,
      drafter: String(header.drafter || ''),
      supervisor: String(header.supervisor || ''),
      hod: String(header.hod || ''),
      company: String(header.company || ''),
      contractor: String(header.contractor || ''),
    },
    manpower,
    workingStatus,
    hourlyRows: hourlyComputed.rows,
    hourlyTotals: hourlyComputed.totals,
    summaryRows: summaryComputed.rows,
    summaryTotals: summaryComputed.totals,
    productionLosses: lossesComputed.validRows,
    productionLossTotals: lossesComputed.totals,
    allowOverlappingLosses,
    breakConfigSnapshot,
    uphAnalysis,
    modelNamesIndex:
      Array.isArray(raw.modelNamesIndex) && raw.modelNamesIndex.length > 0
        ? raw.modelNamesIndex.map((m: unknown) => String(m))
        : collectModelNamesIndex(hourlyComputed.rows, summaryComputed.rows),
    createdBy: String(raw.createdBy || ''),
    createdByUid: String(raw.createdByUid || ''),
    createdByName: raw.createdByName ? String(raw.createdByName) : undefined,
    updatedBy: String(raw.updatedBy || ''),
    updatedByUid: String(raw.updatedByUid || ''),
    updatedByName: raw.updatedByName ? String(raw.updatedByName) : undefined,
    createdAt: String(raw.createdAt || ''),
    updatedAt: String(raw.updatedAt || ''),
  };
}

export function registerDprRoutes(app: express.Express, deps: DprRoutesDeps) {
  const { db, requireVerifiedCaller } = deps;
  const nowProvider = deps.nowProvider || (() => Date.now());

  async function requireDprAuthorizedCaller(
    req: Request,
    res: Response,
    action: DprPermissionAction,
    actionLabel: string
  ): Promise<VerifiedCaller | null> {
    const caller = await requireVerifiedCaller(req, res, '*', actionLabel, {
      prefetchUserPermission: !DPR_SUPER_ADMIN_ONLY_PHASE,
    });
    if (!caller) return null;

    const allowed = await canCallerAccessDpr(db, caller, action);
    if (!allowed) {
      await recordEnterpriseAuditEvent(db, {
        req,
        action: 'unauthorized_access_attempt',
        category: 'SECURITY',
        severity: 'CRITICAL',
        actorUid: caller.uid,
        actorLoginId: caller.loginId,
        actorRole: caller.role.toUpperCase(),
        targetType: 'PRODUCTION_DPR',
        targetId: req.originalUrl || '/api/dpr',
        actionSource: 'DPR_RBAC_GUARD',
        description: `User "${caller.loginId}" (${caller.role}) blocked from DPR action "${action}". Production Report (DPR) is restricted to Super Admin only.`,
        success: false,
      });
      res.status(403).json({
        success: false,
        code: 'DPR_SUPER_ADMIN_ONLY',
        error: 'Forbidden: Production Report (DPR) is restricted to Super Admin only.',
      });
      return null;
    }

    return caller;
  }

  // ============================================================================
  // GET /api/dpr — List & Filter DPR Records (Super Admin only)
  // ============================================================================
  app.get('/api/dpr', async (req: Request, res: Response) => {
    const startMs = performance.now();
    try {
      const caller = await requireDprAuthorizedCaller(
        req,
        res,
        'view',
        'List Production Reports (DPR)'
      );
      if (!caller) return;

      const search = String(req.query.search || '').trim().toLowerCase();
      const exactDate = String(req.query.date || '').trim();
      const fromDate = String(req.query.fromDate || '').trim();
      const toDate = String(req.query.toDate || '').trim();
      const productionLine = String(req.query.productionLine || '').trim().toLowerCase();
      const shiftId = String(req.query.shiftId || '').trim().toLowerCase();
      const parsedLimit = Number(req.query.limit || 200);
      const limit = Number.isFinite(parsedLimit)
        ? Math.min(Math.max(Math.floor(parsedLimit), 1), 500)
        : 200;

      const dbStart = performance.now();
      const snap = await db.collection(DPR_COLLECTION).get();
      recordDbOpMetric(db, {
        operation: 'QUERY',
        collection: DPR_COLLECTION,
        durationMs: Math.round((performance.now() - dbStart) * 100) / 100,
        success: true,
        recordCount: snap.docs.length,
        correlationId: (req as any).correlationId,
      });

      let records: DprRecord[] = snap.docs.map((doc) =>
        sanitizeStoredDprDoc(doc.id, (doc.data() || {}) as Record<string, any>)
      );

      if (exactDate && DATE_REGEX.test(exactDate)) {
        records = records.filter((r) => r.header.reportDate === exactDate);
      }
      if (fromDate && DATE_REGEX.test(fromDate)) {
        records = records.filter((r) => r.header.reportDate >= fromDate);
      }
      if (toDate && DATE_REGEX.test(toDate)) {
        records = records.filter((r) => r.header.reportDate <= toDate);
      }
      if (productionLine && productionLine !== 'all') {
        records = records.filter(
          (r) =>
            r.header.productionLine.toLowerCase() === productionLine ||
            (r.header.productionLineId || '').toLowerCase() === productionLine
        );
      }
      if (shiftId && shiftId !== 'all') {
        records = records.filter(
          (r) =>
            r.header.shiftId.toLowerCase() === shiftId ||
            r.header.shiftName.toLowerCase() === shiftId
        );
      }
      if (search) {
        records = records.filter((r) => {
          const haystack = [
            r.reportNumber || '',
            r.header.reportDate,
            r.header.productionLine,
            r.header.shiftName,
            r.header.drafter,
            r.header.supervisor,
            r.header.hod,
            r.header.company,
            r.header.contractor,
            ...r.modelNamesIndex,
          ]
            .join(' ')
            .toLowerCase();
          return haystack.includes(search);
        });
      }

      records.sort((a, b) => {
        const dateCmp = b.header.reportDate.localeCompare(a.header.reportDate);
        if (dateCmp !== 0) return dateCmp;
        return b.updatedAt.localeCompare(a.updatedAt);
      });

      const totalMatched = records.length;
      const sliced = records.slice(0, limit);

      return res.json({
        success: true,
        totalCount: totalMatched,
        records: sliced,
        durationMs: Math.round(performance.now() - startMs),
      });
    } catch (err: any) {
      recordErrorTelemetry(db, {
        source: 'BACKEND',
        module: 'Production Report (DPR)',
        category: 'DPR_LIST_ERROR',
        severity: 'CRITICAL',
        message: err?.message || 'Failed to list DPR records',
        statusCode: 500,
        correlationId: (req as any).correlationId,
      });
      if (isFirestorePermissionDeniedError(err)) {
        return res.status(503).json({
          success: false,
          code: 'FIRESTORE_PERMISSION_DENIED',
          error: 'Database service unavailable for Production Reports.',
        });
      }
      return res.status(500).json({
        success: false,
        code: 'DPR_LIST_FAILED',
        error: 'Failed to load Production Reports.',
      });
    }
  });

  async function loadPersistedBreakConfig(): Promise<DprShiftBreakConfig> {
    try {
      const snap = await db
        .collection(DPR_BREAK_CONFIG_COLLECTION)
        .doc(DPR_BREAK_CONFIG_DOC_ID)
        .get();
      if (snap.exists) {
        return normalizeDprShiftBreakConfig((snap.data() || {}) as Partial<DprShiftBreakConfig>);
      }
    } catch (err: any) {
      console.warn('[DPR Break Config] Failed to read persisted config; using defaults:', err?.message || err);
    }
    return createDefaultDprShiftBreakConfig();
  }

  // ============================================================================
  // GET /api/dpr/break-config — Read Shift-Wise Break Configuration (Super Admin only)
  // ============================================================================
  app.get('/api/dpr/break-config', async (req: Request, res: Response) => {
    try {
      const caller = await requireDprAuthorizedCaller(
        req,
        res,
        'view',
        'View DPR Shift Break Configuration'
      );
      if (!caller) return;

      const breakConfig = await loadPersistedBreakConfig();
      return res.json({ success: true, breakConfig });
    } catch (err: any) {
      recordErrorTelemetry(db, {
        source: 'BACKEND',
        module: 'Production Report (DPR)',
        category: 'DPR_BREAK_CONFIG_GET_ERROR',
        severity: 'CRITICAL',
        message: err?.message || 'Failed to load DPR break configuration',
        statusCode: 500,
        correlationId: (req as any).correlationId,
      });
      return res.status(500).json({
        success: false,
        code: 'DPR_BREAK_CONFIG_GET_FAILED',
        error: 'Failed to load DPR shift break configuration.',
      });
    }
  });

  // ============================================================================
  // PUT /api/dpr/break-config — Save Shift-Wise Break Configuration (Super Admin only)
  // ============================================================================
  app.put('/api/dpr/break-config', async (req: Request, res: Response) => {
    try {
      const caller = await requireDprAuthorizedCaller(
        req,
        res,
        'edit',
        'Update DPR Shift Break Configuration'
      );
      if (!caller) return;

      const parsed = DprShiftBreakConfigSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          error: parsed.error.issues[0]?.message || 'Invalid shift break configuration.',
        });
      }

      const nowIso = new Date(nowProvider()).toISOString();
      const normalized = normalizeDprShiftBreakConfig({
        ...parsed.data,
        updatedAt: nowIso,
        updatedBy: caller.loginId,
      });

      const writeStart = performance.now();
      await db
        .collection(DPR_BREAK_CONFIG_COLLECTION)
        .doc(DPR_BREAK_CONFIG_DOC_ID)
        .set(normalized);
      recordDbOpMetric(db, {
        operation: 'WRITE',
        collection: DPR_BREAK_CONFIG_COLLECTION,
        durationMs: Math.round((performance.now() - writeStart) * 100) / 100,
        success: true,
        recordCount: 1,
        correlationId: (req as any).correlationId,
      });

      await recordEnterpriseAuditEvent(db, {
        req,
        action: 'UPDATE_DPR_BREAK_CONFIG',
        category: 'PRODUCTION',
        severity: 'INFO',
        actorUid: caller.uid,
        actorLoginId: caller.loginId,
        actorRole: caller.role.toUpperCase(),
        targetType: 'PRODUCTION_DPR_CONFIG',
        targetId: DPR_BREAK_CONFIG_DOC_ID,
        actionSource: 'DPR_MODULE',
        description: `Updated DPR shift break schedule (Day: Lunch ${normalized.day.lunch.startTime || 'unset'} ${normalized.day.lunch.durationMinutes}m / Tea ${normalized.day.tea.startTime || 'unset'} ${normalized.day.tea.durationMinutes}m; Night: Lunch ${normalized.night.lunch.startTime || 'unset'} ${normalized.night.lunch.durationMinutes}m / Tea ${normalized.night.tea.startTime || 'unset'} ${normalized.night.tea.durationMinutes}m).`,
        newValue: JSON.stringify(normalized),
        success: true,
      });

      return res.json({ success: true, breakConfig: normalized });
    } catch (err: any) {
      recordErrorTelemetry(db, {
        source: 'BACKEND',
        module: 'Production Report (DPR)',
        category: 'DPR_BREAK_CONFIG_SAVE_ERROR',
        severity: 'CRITICAL',
        message: err?.message || 'Failed to save DPR break configuration',
        statusCode: 500,
        correlationId: (req as any).correlationId,
      });
      return res.status(500).json({
        success: false,
        code: 'DPR_BREAK_CONFIG_SAVE_FAILED',
        error: 'Failed to save DPR shift break configuration.',
      });
    }
  });

  // ============================================================================
  // GET /api/dpr/:id — Fetch Single DPR Record (Super Admin only)
  // ============================================================================
  app.get('/api/dpr/:id', async (req: Request, res: Response) => {
    try {
      const caller = await requireDprAuthorizedCaller(
        req,
        res,
        'view',
        'View Production Report (DPR)'
      );
      if (!caller) return;

      const id = String(req.params.id || '').trim();
      if (!id || id.length > 160) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_DPR_ID',
          error: 'Invalid DPR record identifier.',
        });
      }

      const dbStart = performance.now();
      const docSnap = await db.collection(DPR_COLLECTION).doc(id).get();
      recordDbOpMetric(db, {
        operation: 'READ',
        collection: DPR_COLLECTION,
        durationMs: Math.round((performance.now() - dbStart) * 100) / 100,
        success: true,
        recordCount: 1,
        correlationId: (req as any).correlationId,
      });

      if (!docSnap.exists) {
        return res.status(404).json({
          success: false,
          code: 'DPR_NOT_FOUND',
          error: 'Production Report not found.',
        });
      }

      const record = sanitizeStoredDprDoc(docSnap.id, (docSnap.data() || {}) as Record<string, any>);
      return res.json({ success: true, record });
    } catch (err: any) {
      recordErrorTelemetry(db, {
        source: 'BACKEND',
        module: 'Production Report (DPR)',
        category: 'DPR_GET_ERROR',
        severity: 'CRITICAL',
        message: err?.message || 'Failed to load DPR record',
        statusCode: 500,
        correlationId: (req as any).correlationId,
      });
      return res.status(500).json({
        success: false,
        code: 'DPR_GET_FAILED',
        error: 'Failed to load Production Report.',
      });
    }
  });

  // ============================================================================
  // POST /api/dpr — Create New DPR Record (Super Admin only)
  // ============================================================================
  app.post('/api/dpr', async (req: Request, res: Response) => {
    try {
      const caller = await requireDprAuthorizedCaller(
        req,
        res,
        'add',
        'Create Production Report (DPR)'
      );
      if (!caller) return;

      const parsed = DprSavePayloadSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          error: parsed.error.issues[0]?.message || 'Invalid DPR submission data.',
        });
      }

      const data = parsed.data;
      const semanticError = validateRowSemantics(data.hourlyRows, data.summaryRows);
      if (semanticError) {
        return res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          error: semanticError,
        });
      }

      // Compute all totals authoritatively on the server
      const manpower = calculateManpowerDetails(data.manpower);
      const workingStatus = calculateWorkingStatus({
        fromTime: data.workingStatus.fromTime,
        toTime: data.workingStatus.toTime,
        status: data.workingStatus.status,
        scheduledShiftMinutes: data.workingStatus.scheduledShiftMinutes,
        otHoursOverride: data.workingStatus.otHours,
      });

      if (
        typeof data.workingStatus.otHours === 'number' &&
        data.workingStatus.otHours > workingStatus.totalWorkingHours
      ) {
        return res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          error: `OT Hours (${data.workingStatus.otHours}) cannot exceed Total Working Hours (${workingStatus.totalWorkingHours}).`,
        });
      }

      const nonBlankHourlyRows = data.hourlyRows.filter(
        (r) =>
          r.modelName.trim() !== '' ||
          hasAnyHourlySlotValue(r.slots) ||
          (r.uph !== null && r.uph !== undefined) ||
          (r.remarks || '').trim() !== ''
      );
      const nonBlankSummaryRows = data.summaryRows.filter(
        (r) =>
          r.model.trim() !== '' ||
          r.packing > 0 ||
          r.input > 0 ||
          r.scrap > 0 ||
          r.repairing > 0 ||
          (r.remarks || '').trim() !== ''
      );

      const nonBlankLossRows = (data.productionLosses || []).filter(
        (row) => !isLossRowCompletelyBlank(row)
      );
      const lossesComputed = recomputeProductionLosses(nonBlankLossRows, {
        reportDate: data.header.reportDate,
        shiftId: data.header.shiftId,
        shiftName: data.header.shiftName,
        fromTime: workingStatus.fromTime,
        toTime: workingStatus.toTime,
        allowOverlappingLosses: data.allowOverlappingLosses,
      });

      if (lossesComputed.issues.length > 0) {
        return res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          error: lossesComputed.issues[0].message,
        });
      }

      const hourlyComputed = recomputeHourlyTable(nonBlankHourlyRows);
      const summaryComputed = recomputeSummaryTable(nonBlankSummaryRows, data.header.reportDate);
      const effectiveBreakConfig = data.breakConfig
        ? normalizeDprShiftBreakConfig(data.breakConfig)
        : await loadPersistedBreakConfig();

      const uphAnalysis = calculateDprUphAnalysis({
        reportDate: data.header.reportDate,
        shiftId: data.header.shiftId,
        shiftName: data.header.shiftName,
        fromTime: workingStatus.fromTime,
        toTime: workingStatus.toTime,
        hourlyRows: hourlyComputed.rows,
        productionLosses: lossesComputed.validRows,
        allowOverlappingLosses: data.allowOverlappingLosses,
        breakConfig: effectiveBreakConfig,
      });

      const duplicateKey = buildDprDuplicateKey(
        data.header.reportDate,
        data.header.productionLine,
        data.header.shiftId
      );

      // Duplicate submission protection: check both clientSubmissionId and (Date + Line + Shift)
      const dupReadStart = performance.now();
      const existingSnap = await db.collection(DPR_COLLECTION).get();
      recordDbOpMetric(db, {
        operation: 'QUERY',
        collection: DPR_COLLECTION,
        durationMs: Math.round((performance.now() - dupReadStart) * 100) / 100,
        success: true,
        recordCount: existingSnap.docs.length,
        correlationId: (req as any).correlationId,
      });

      for (const docSnap of existingSnap.docs) {
        const existing = (docSnap.data() || {}) as Record<string, any>;
        if (
          data.clientSubmissionId &&
          existing.clientSubmissionId &&
          existing.clientSubmissionId === data.clientSubmissionId
        ) {
          return res.status(409).json({
            success: false,
            code: 'DPR_DUPLICATE_SUBMISSION',
            error: 'This Production Report was already submitted. Duplicate submission prevented.',
            existingId: docSnap.id,
          });
        }
        const existingKey =
          String(existing.duplicateKey || '') ||
          buildDprDuplicateKey(
            String(existing.header?.reportDate || ''),
            String(existing.header?.productionLine || ''),
            String(existing.header?.shiftId || '')
          );
        if (existingKey === duplicateKey) {
          return res.status(409).json({
            success: false,
            code: 'DPR_DUPLICATE_REPORT',
            error: `A Production Report (DPR) already exists for ${data.header.productionLine} (${data.header.shiftName}) on ${data.header.reportDate}. Please edit the existing record instead.`,
            existingId: docSnap.id,
          });
        }
      }

      const nowIso = new Date(nowProvider()).toISOString();
      const docId = `dpr_${data.header.reportDate.replace(/-/g, '')}_${crypto.randomBytes(6).toString('hex')}`;
      const reportNumber = generateReportNumber(
        data.header.reportDate,
        data.header.productionLine
      );
      const modelNamesIndex = collectModelNamesIndex(hourlyComputed.rows, summaryComputed.rows);

      const record: DprRecord = {
        id: docId,
        reportNumber,
        duplicateKey,
        ...(data.clientSubmissionId ? { clientSubmissionId: data.clientSubmissionId } : {}),
        header: {
          reportDate: data.header.reportDate,
          ...(data.header.productionLineId ? { productionLineId: data.header.productionLineId } : {}),
          productionLine: data.header.productionLine,
          shiftId: data.header.shiftId,
          shiftName: data.header.shiftName,
          drafter: data.header.drafter,
          supervisor: data.header.supervisor,
          hod: data.header.hod,
          company: data.header.company,
          contractor: data.header.contractor,
        },
        manpower,
        workingStatus,
        hourlyRows: hourlyComputed.rows,
        hourlyTotals: hourlyComputed.totals,
        summaryRows: summaryComputed.rows,
        summaryTotals: summaryComputed.totals,
        productionLosses: lossesComputed.validRows,
        productionLossTotals: lossesComputed.totals,
        allowOverlappingLosses: Boolean(data.allowOverlappingLosses),
        breakConfigSnapshot: effectiveBreakConfig,
        uphAnalysis,
        modelNamesIndex,
        createdBy: caller.loginId,
        createdByUid: caller.uid,
        updatedBy: caller.loginId,
        updatedByUid: caller.uid,
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const writeStart = performance.now();
      await db.collection(DPR_COLLECTION).doc(docId).set(record);
      recordDbOpMetric(db, {
        operation: 'WRITE',
        collection: DPR_COLLECTION,
        durationMs: Math.round((performance.now() - writeStart) * 100) / 100,
        success: true,
        recordCount: 1,
        correlationId: (req as any).correlationId,
      });

      recordActivityTelemetry(db, {
        actorUid: caller.uid,
        actorLoginId: caller.loginId,
        actorRole: caller.role.toUpperCase(),
        action: 'DPR_CREATE',
        module: 'Production Report (DPR)',
        result: 'Success',
        correlationId: (req as any).correlationId,
        detail: `${reportNumber} (${data.header.reportDate} / ${data.header.productionLine} / ${data.header.shiftName})`,
      });

      await recordEnterpriseAuditEvent(db, {
        req,
        action: 'CREATE_DPR',
        category: 'PRODUCTION',
        severity: 'INFO',
        actorUid: caller.uid,
        actorLoginId: caller.loginId,
        actorRole: caller.role.toUpperCase(),
        targetType: 'PRODUCTION_DPR',
        targetId: docId,
        actionSource: 'DPR_MODULE',
        description: `Created DPR ${reportNumber} for ${data.header.productionLine} (${data.header.shiftName}) on ${data.header.reportDate}. Total Qty: ${hourlyComputed.totals.grandTotalQuantity}, Total Manpower: ${manpower.totalManpower}.`,
        newValue: JSON.stringify({
          reportNumber,
          reportDate: data.header.reportDate,
          productionLine: data.header.productionLine,
          shiftName: data.header.shiftName,
          totalManpower: manpower.totalManpower,
          grandTotalQuantity: hourlyComputed.totals.grandTotalQuantity,
          totalPacking: summaryComputed.totals.totalPacking,
        }),
        success: true,
      });

      return res.status(201).json({
        success: true,
        record,
      });
    } catch (err: any) {
      recordErrorTelemetry(db, {
        source: 'BACKEND',
        module: 'Production Report (DPR)',
        category: 'DPR_CREATE_ERROR',
        severity: 'CRITICAL',
        message: err?.message || 'Failed to create DPR',
        statusCode: 500,
        correlationId: (req as any).correlationId,
      });
      return res.status(500).json({
        success: false,
        code: 'DPR_CREATE_FAILED',
        error: 'Failed to save Production Report.',
      });
    }
  });

  // ============================================================================
  // PUT /api/dpr/:id — Update Existing DPR Record (Super Admin only)
  // ============================================================================
  app.put('/api/dpr/:id', async (req: Request, res: Response) => {
    try {
      const caller = await requireDprAuthorizedCaller(
        req,
        res,
        'edit',
        'Update Production Report (DPR)'
      );
      if (!caller) return;

      const id = String(req.params.id || '').trim();
      if (!id || id.length > 160) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_DPR_ID',
          error: 'Invalid DPR record identifier.',
        });
      }

      const parsed = DprSavePayloadSchema.safeParse(req.body || {});
      if (!parsed.success) {
        return res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          error: parsed.error.issues[0]?.message || 'Invalid DPR update data.',
        });
      }

      const data = parsed.data;
      const semanticError = validateRowSemantics(data.hourlyRows, data.summaryRows);
      if (semanticError) {
        return res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          error: semanticError,
        });
      }

      const targetRef = db.collection(DPR_COLLECTION).doc(id);
      const targetSnap = await targetRef.get();
      if (!targetSnap.exists) {
        return res.status(404).json({
          success: false,
          code: 'DPR_NOT_FOUND',
          error: 'Production Report not found.',
        });
      }
      const previousDoc = sanitizeStoredDprDoc(
        targetSnap.id,
        (targetSnap.data() || {}) as Record<string, any>
      );

      const manpower = calculateManpowerDetails(data.manpower);
      const workingStatus = calculateWorkingStatus({
        fromTime: data.workingStatus.fromTime,
        toTime: data.workingStatus.toTime,
        status: data.workingStatus.status,
        scheduledShiftMinutes: data.workingStatus.scheduledShiftMinutes,
        otHoursOverride: data.workingStatus.otHours,
      });

      if (
        typeof data.workingStatus.otHours === 'number' &&
        data.workingStatus.otHours > workingStatus.totalWorkingHours
      ) {
        return res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          error: `OT Hours (${data.workingStatus.otHours}) cannot exceed Total Working Hours (${workingStatus.totalWorkingHours}).`,
        });
      }

      const nonBlankHourlyRows = data.hourlyRows.filter(
        (r) =>
          r.modelName.trim() !== '' ||
          hasAnyHourlySlotValue(r.slots) ||
          (r.uph !== null && r.uph !== undefined) ||
          (r.remarks || '').trim() !== ''
      );
      const nonBlankSummaryRows = data.summaryRows.filter(
        (r) =>
          r.model.trim() !== '' ||
          r.packing > 0 ||
          r.input > 0 ||
          r.scrap > 0 ||
          r.repairing > 0 ||
          (r.remarks || '').trim() !== ''
      );

      const nonBlankLossRows = (data.productionLosses || []).filter(
        (row) => !isLossRowCompletelyBlank(row)
      );
      const lossesComputed = recomputeProductionLosses(nonBlankLossRows, {
        reportDate: data.header.reportDate,
        shiftId: data.header.shiftId,
        shiftName: data.header.shiftName,
        fromTime: workingStatus.fromTime,
        toTime: workingStatus.toTime,
        allowOverlappingLosses: data.allowOverlappingLosses,
      });

      if (lossesComputed.issues.length > 0) {
        return res.status(400).json({
          success: false,
          code: 'VALIDATION_ERROR',
          error: lossesComputed.issues[0].message,
        });
      }

      const hourlyComputed = recomputeHourlyTable(nonBlankHourlyRows);
      const summaryComputed = recomputeSummaryTable(nonBlankSummaryRows, data.header.reportDate);
      const effectiveBreakConfig = data.breakConfig
        ? normalizeDprShiftBreakConfig(data.breakConfig)
        : previousDoc.breakConfigSnapshot || (await loadPersistedBreakConfig());

      const uphAnalysis = calculateDprUphAnalysis({
        reportDate: data.header.reportDate,
        shiftId: data.header.shiftId,
        shiftName: data.header.shiftName,
        fromTime: workingStatus.fromTime,
        toTime: workingStatus.toTime,
        hourlyRows: hourlyComputed.rows,
        productionLosses: lossesComputed.validRows,
        allowOverlappingLosses: data.allowOverlappingLosses,
        breakConfig: effectiveBreakConfig,
      });

      const duplicateKey = buildDprDuplicateKey(
        data.header.reportDate,
        data.header.productionLine,
        data.header.shiftId
      );

      // Ensure updating Date/Line/Shift doesn't collide with another DPR document
      if (duplicateKey !== previousDoc.duplicateKey) {
        const allSnap = await db.collection(DPR_COLLECTION).get();
        for (const docSnap of allSnap.docs) {
          if (docSnap.id === id) continue;
          const other = (docSnap.data() || {}) as Record<string, any>;
          const otherKey =
            String(other.duplicateKey || '') ||
            buildDprDuplicateKey(
              String(other.header?.reportDate || ''),
              String(other.header?.productionLine || ''),
              String(other.header?.shiftId || '')
            );
          if (otherKey === duplicateKey) {
            return res.status(409).json({
              success: false,
              code: 'DPR_DUPLICATE_REPORT',
              error: `Another Production Report already exists for ${data.header.productionLine} (${data.header.shiftName}) on ${data.header.reportDate}.`,
              existingId: docSnap.id,
            });
          }
        }
      }

      const nowIso = new Date(nowProvider()).toISOString();
      const modelNamesIndex = collectModelNamesIndex(hourlyComputed.rows, summaryComputed.rows);

      const updatedRecord: DprRecord = {
        ...previousDoc,
        id,
        duplicateKey,
        header: {
          reportDate: data.header.reportDate,
          ...(data.header.productionLineId ? { productionLineId: data.header.productionLineId } : {}),
          productionLine: data.header.productionLine,
          shiftId: data.header.shiftId,
          shiftName: data.header.shiftName,
          drafter: data.header.drafter,
          supervisor: data.header.supervisor,
          hod: data.header.hod,
          company: data.header.company,
          contractor: data.header.contractor,
        },
        manpower,
        workingStatus,
        hourlyRows: hourlyComputed.rows,
        hourlyTotals: hourlyComputed.totals,
        summaryRows: summaryComputed.rows,
        summaryTotals: summaryComputed.totals,
        productionLosses: lossesComputed.validRows,
        productionLossTotals: lossesComputed.totals,
        allowOverlappingLosses: Boolean(data.allowOverlappingLosses),
        breakConfigSnapshot: effectiveBreakConfig,
        uphAnalysis,
        modelNamesIndex,
        // Preserve original creation audit metadata strictly
        createdBy: previousDoc.createdBy,
        createdByUid: previousDoc.createdByUid,
        createdByName: previousDoc.createdByName,
        createdAt: previousDoc.createdAt,
        updatedBy: caller.loginId,
        updatedByUid: caller.uid,
        updatedAt: nowIso,
      };

      const writeStart = performance.now();
      await targetRef.set(updatedRecord);
      recordDbOpMetric(db, {
        operation: 'WRITE',
        collection: DPR_COLLECTION,
        durationMs: Math.round((performance.now() - writeStart) * 100) / 100,
        success: true,
        recordCount: 1,
        correlationId: (req as any).correlationId,
      });

      recordActivityTelemetry(db, {
        actorUid: caller.uid,
        actorLoginId: caller.loginId,
        actorRole: caller.role.toUpperCase(),
        action: 'DPR_UPDATE',
        module: 'Production Report (DPR)',
        result: 'Success',
        correlationId: (req as any).correlationId,
        detail: `${updatedRecord.reportNumber || id} (${data.header.reportDate} / ${data.header.productionLine})`,
      });

      await recordEnterpriseAuditEvent(db, {
        req,
        action: 'UPDATE_DPR',
        category: 'PRODUCTION',
        severity: 'INFO',
        actorUid: caller.uid,
        actorLoginId: caller.loginId,
        actorRole: caller.role.toUpperCase(),
        targetType: 'PRODUCTION_DPR',
        targetId: id,
        actionSource: 'DPR_MODULE',
        description: `Updated DPR ${updatedRecord.reportNumber || id} for ${data.header.productionLine} (${data.header.shiftName}) on ${data.header.reportDate}.`,
        oldValue: JSON.stringify({
          reportDate: previousDoc.header.reportDate,
          productionLine: previousDoc.header.productionLine,
          shiftName: previousDoc.header.shiftName,
          totalManpower: previousDoc.manpower.totalManpower,
          grandTotalQuantity: previousDoc.hourlyTotals.grandTotalQuantity,
        }),
        newValue: JSON.stringify({
          reportDate: updatedRecord.header.reportDate,
          productionLine: updatedRecord.header.productionLine,
          shiftName: updatedRecord.header.shiftName,
          totalManpower: updatedRecord.manpower.totalManpower,
          grandTotalQuantity: updatedRecord.hourlyTotals.grandTotalQuantity,
        }),
        success: true,
      });

      return res.json({
        success: true,
        record: updatedRecord,
      });
    } catch (err: any) {
      recordErrorTelemetry(db, {
        source: 'BACKEND',
        module: 'Production Report (DPR)',
        category: 'DPR_UPDATE_ERROR',
        severity: 'CRITICAL',
        message: err?.message || 'Failed to update DPR',
        statusCode: 500,
        correlationId: (req as any).correlationId,
      });
      return res.status(500).json({
        success: false,
        code: 'DPR_UPDATE_FAILED',
        error: 'Failed to update Production Report.',
      });
    }
  });

  // ============================================================================
  // DELETE /api/dpr/:id — Delete DPR Record (Super Admin only)
  // ============================================================================
  app.delete('/api/dpr/:id', async (req: Request, res: Response) => {
    try {
      const caller = await requireDprAuthorizedCaller(
        req,
        res,
        'delete',
        'Delete Production Report (DPR)'
      );
      if (!caller) return;

      const id = String(req.params.id || '').trim();
      if (!id || id.length > 160) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_DPR_ID',
          error: 'Invalid DPR record identifier.',
        });
      }

      const targetRef = db.collection(DPR_COLLECTION).doc(id);
      const targetSnap = await targetRef.get();
      if (!targetSnap.exists) {
        return res.status(404).json({
          success: false,
          code: 'DPR_NOT_FOUND',
          error: 'Production Report not found.',
        });
      }

      const existing = sanitizeStoredDprDoc(
        targetSnap.id,
        (targetSnap.data() || {}) as Record<string, any>
      );

      const delStart = performance.now();
      await targetRef.delete();
      recordDbOpMetric(db, {
        operation: 'WRITE',
        collection: DPR_COLLECTION,
        durationMs: Math.round((performance.now() - delStart) * 100) / 100,
        success: true,
        recordCount: 1,
        correlationId: (req as any).correlationId,
      });

      recordActivityTelemetry(db, {
        actorUid: caller.uid,
        actorLoginId: caller.loginId,
        actorRole: caller.role.toUpperCase(),
        action: 'DPR_DELETE',
        module: 'Production Report (DPR)',
        result: 'Success',
        correlationId: (req as any).correlationId,
        detail: `${existing.reportNumber || id} (${existing.header.reportDate} / ${existing.header.productionLine})`,
      });

      await recordEnterpriseAuditEvent(db, {
        req,
        action: 'DELETE_DPR',
        category: 'PRODUCTION',
        severity: 'WARNING',
        actorUid: caller.uid,
        actorLoginId: caller.loginId,
        actorRole: caller.role.toUpperCase(),
        targetType: 'PRODUCTION_DPR',
        targetId: id,
        actionSource: 'DPR_MODULE',
        description: `Deleted DPR ${existing.reportNumber || id} (${existing.header.reportDate} / ${existing.header.productionLine} / ${existing.header.shiftName}).`,
        oldValue: JSON.stringify({
          reportNumber: existing.reportNumber,
          reportDate: existing.header.reportDate,
          productionLine: existing.header.productionLine,
          shiftName: existing.header.shiftName,
          grandTotalQuantity: existing.hourlyTotals.grandTotalQuantity,
        }),
        success: true,
      });

      return res.json({
        success: true,
        deletedId: id,
      });
    } catch (err: any) {
      recordErrorTelemetry(db, {
        source: 'BACKEND',
        module: 'Production Report (DPR)',
        category: 'DPR_DELETE_ERROR',
        severity: 'CRITICAL',
        message: err?.message || 'Failed to delete DPR',
        statusCode: 500,
        correlationId: (req as any).correlationId,
      });
      return res.status(500).json({
        success: false,
        code: 'DPR_DELETE_FAILED',
        error: 'Failed to delete Production Report.',
      });
    }
  });
}
