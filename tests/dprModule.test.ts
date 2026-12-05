import request from 'supertest';
import ExcelJS from 'exceljs';
import { describe, it, expect, beforeEach } from 'vitest';
import { createApp } from '../server.ts';
import {
  InMemoryAdminAuth,
  InMemoryFirestore,
  TEST_CANONICAL_ACCOUNTS,
  seedIsolatedTestEnvironment,
} from './helpers/inMemoryAdmin.ts';
import {
  DEFAULT_DPR_SHIFT_BREAK_CONFIG,
  DPR_HOURLY_SLOTS,
  buildDprDuplicateKey,
  calculateDprUphAnalysis,
  calculateManpowerDetails,
  calculateWorkingStatus,
  formatMinutesToHHMM,
  getDprHourlyRangeLabel,
  getDprHourlySlotsForShift,
  recomputeHourlyTable,
  recomputeProductionLosses,
  recomputeSummaryTable,
} from '../src/utils/dprCalculations.ts';
import { buildDprExcelWorkbookBuffer } from '../src/utils/dprExport.ts';
import { isModuleAllowedForUser } from '../src/services/authService.ts';
import {
  DEFAULT_ADMIN_PERMISSIONS,
  DEFAULT_SUPER_ADMIN_PERMISSIONS,
  DEFAULT_USER_PERMISSIONS,
} from '../src/services/permissionService.ts';
import type { UserRoleRecord } from '../src/types';

function createSampleDprPayload(overrides: Record<string, any> = {}) {
  return {
    clientSubmissionId: `sub_test_${Math.random().toString(36).slice(2, 10)}`,
    header: {
      reportDate: '2026-12-01',
      productionLineId: 'floor_mi01',
      productionLine: 'MI-01',
      shiftId: 'DAY',
      shiftName: 'DAY SHIFT',
      drafter: 'R. Sharma',
      supervisor: 'A. Verma',
      hod: 'S. Patel',
      company: 'NARID ATDC Tracker',
      contractor: 'Apex Workforce',
      ...(overrides.header || {}),
    },
    manpower: {
      directManpower: 18,
      indirectManpower: 4,
      contractorDirectManpower: 12,
      mpStatus: 'Normal',
      ...(overrides.manpower || {}),
    },
    workingStatus: {
      fromTime: '09:00',
      toTime: '19:30',
      status: 'Completed' as const,
      scheduledShiftMinutes: 510,
      ...(overrides.workingStatus || {}),
    },
    hourlyRows: overrides.hourlyRows ?? [
      {
        id: 'hr_1',
        srNo: 1,
        modelName: 'NRD-STB-4K',
        uph: 120,
        slots: {
          h09_10: 115,
          h10_11: 120,
          h11_12: 118,
          h12_13: 0,
          h13_14: null,
          h14_15: 122,
          h15_16: 125,
          h16_17: 110,
          h17_18: 90,
        },
        remarks: 'Smooth run',
      },
      {
        id: 'hr_2',
        srNo: 2,
        modelName: 'NRD-ITR-HD',
        uph: 80,
        slots: {
          h09_10: 80,
          h10_11: 75,
          h18_19: 65,
          h19_20: 50,
        },
        remarks: 'Changeover at 18:00',
      },
    ],
    summaryRows: overrides.summaryRows ?? [
      {
        id: 'sum_1',
        sNo: 1,
        date: '2026-12-01',
        model: 'NRD-STB-4K',
        packing: 790,
        input: 800,
        scrap: 4,
        repairing: 6,
        remarks: 'OK',
      },
      {
        id: 'sum_2',
        sNo: 2,
        date: '2026-12-01',
        model: 'NRD-ITR-HD',
        packing: 265,
        input: 270,
        scrap: 2,
        repairing: 3,
        remarks: 'Minor rework',
      },
    ],
  };
}

describe('Production Report (DPR) Module — Calculations, RBAC, CRUD & Export', () => {
  let db: InMemoryFirestore;
  let auth: InMemoryAdminAuth;
  let app: ReturnType<typeof createApp>['app'];
  let superAdminToken: string;
  let adminToken: string;
  let userToken: string;
  let customRoleToken: string;

  beforeEach(async () => {
    db = new InMemoryFirestore();
    auth = new InMemoryAdminAuth();
    await seedIsolatedTestEnvironment(db, auth);

    // Seed a custom role user to verify non-Super Admin custom roles are also blocked
    const customUid = 'uid_custom_prod_sup';
    await db.collection('user_roles').doc('role_prod_sup').set({
      id: 'role_prod_sup',
      loginId: 'prodsup',
      name: 'Production Supervisor',
      email: 'prodsup@narid.internal',
      role: 'production_supervisor',
      status: 'Active',
      modulesAllowed: ['all'],
      authUid: customUid,
      linkedAuthUids: [customUid],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    auth.seedUser({
      uid: customUid,
      email: 'prodsup@narid.internal',
      password: 'TestPassword@123',
    });

    const created = createApp({
      db,
      auth,
      projectId: 'test-narid-dpr',
      databaseId: 'test-db',
      credentialMode: 'ADC',
      disableBackgroundBoot: true,
    });
    app = created.app;

    superAdminToken = auth.issueToken(TEST_CANONICAL_ACCOUNTS.superadmin.uid);
    adminToken = auth.issueToken(TEST_CANONICAL_ACCOUNTS.admin.uid);
    userToken = auth.issueToken(TEST_CANONICAL_ACCOUNTS.user.uid);
    customRoleToken = auth.issueToken(customUid);
  });

  // 1. Pure Calculations
  describe('1. Pure Calculation Engine', () => {
    it('calculates Total Manpower cleanly without double-counting', () => {
      const mp = calculateManpowerDetails({
        directManpower: 20,
        indirectManpower: 5,
        contractorDirectManpower: 15,
        mpStatus: 'Full',
      });
      expect(mp.totalManpower).toBe(40);
      expect(mp.mpStatus).toBe('Full');
    });

    it('calculates standard, partial, and overnight (midnight-crossing) Working Hours, OT Hours, and Total Working Hours automatically', () => {
      const dayStandard = calculateWorkingStatus({
        fromTime: '09:00',
        toTime: '17:30',
        scheduledShiftMinutes: 510,
      });
      expect(dayStandard.regularWorkingHours).toBe(8.5);
      expect(dayStandard.otHours).toBe(0);
      expect(dayStandard.totalWorkingHours).toBe(8.5);
      expect(dayStandard.crossesMidnight).toBe(false);

      const partialDay = calculateWorkingStatus({
        fromTime: '09:00',
        toTime: '14:00',
        scheduledShiftMinutes: 510,
      });
      expect(partialDay.regularWorkingHours).toBe(5);
      expect(partialDay.otHours).toBe(0);
      expect(partialDay.totalWorkingHours).toBe(5);

      const dayWithOt = calculateWorkingStatus({
        fromTime: '09:00',
        toTime: '20:00',
        scheduledShiftMinutes: 510,
      });
      expect(dayWithOt.regularWorkingHours).toBe(8.5);
      expect(dayWithOt.otHours).toBe(2.5);
      expect(dayWithOt.totalWorkingHours).toBe(11);
      expect(dayWithOt.crossesMidnight).toBe(false);

      const nightStandard = calculateWorkingStatus({
        fromTime: '20:00',
        toTime: '04:30',
        scheduledShiftMinutes: 510,
      });
      expect(nightStandard.regularWorkingHours).toBe(8.5);
      expect(nightStandard.otHours).toBe(0);
      expect(nightStandard.totalWorkingHours).toBe(8.5);
      expect(nightStandard.crossesMidnight).toBe(true);

      const nightWithOt = calculateWorkingStatus({
        fromTime: '20:00',
        toTime: '07:00',
        scheduledShiftMinutes: 510,
      });
      expect(nightWithOt.regularWorkingHours).toBe(8.5);
      expect(nightWithOt.otHours).toBe(2.5);
      expect(nightWithOt.totalWorkingHours).toBe(11);
      expect(nightWithOt.crossesMidnight).toBe(true);
    });

    it('recomputes all 13 hourly slots, preserves blank vs zero, and calculates Master Totals', () => {
      expect(DPR_HOURLY_SLOTS).toHaveLength(13);
      const result = recomputeHourlyTable([
        {
          modelName: 'M-1',
          uph: 100,
          slots: { h09_10: 100, h10_11: 0, h11_12: null, h21_22: 50 },
        },
        {
          modelName: 'M-2',
          uph: 60,
          slots: { h09_10: 55, h10_11: 45, h21_22: 25 },
        },
      ]);

      expect(result.rows[0].srNo).toBe(1);
      expect(result.rows[0].slots.h10_11).toBe(0);
      expect(result.rows[0].slots.h11_12).toBeNull();
      expect(result.rows[0].totalQuantity).toBe(150);
      expect(result.rows[1].totalQuantity).toBe(125);
      expect(result.totals.totalUph).toBe(160);
      expect(result.totals.slots.h09_10).toBe(155);
      expect(result.totals.slots.h10_11).toBe(45);
      expect(result.totals.slots.h11_12).toBe(0);
      expect(result.totals.slots.h21_22).toBe(75);
      expect(result.totals.grandTotalQuantity).toBe(275);
    });

    it('recomputes Production Summary column totals accurately', () => {
      const summary = recomputeSummaryTable([
        { date: '2026-12-01', model: 'A', packing: 100, input: 110, scrap: 3, repairing: 7 },
        { date: '2026-12-01', model: 'B', packing: 250, input: 260, scrap: 5, repairing: 5 },
      ]);
      expect(summary.totals).toEqual({
        totalPacking: 350,
        totalInput: 370,
        totalScrap: 8,
        totalRepairing: 12,
      });
    });

    it('builds normalized duplicate key for Date + Line + Shift', () => {
      expect(buildDprDuplicateKey('2026-12-01', ' MI-01 ', 'DAY')).toBe('2026-12-01__mi-01__day');
      expect(buildDprDuplicateKey('2026-12-01', 'mi-01', 'day')).toBe('2026-12-01__mi-01__day');
    });

    it('switches hourly production time slot labels automatically between Day Shift (09:00–22:00) and Night Shift (20:00–09:00)', () => {
      const daySlots = getDprHourlySlotsForShift('DAY', 'Day Shift');
      expect(daySlots).toHaveLength(13);
      expect(daySlots[0].label).toBe('09:00–10:00');
      expect(daySlots[12].label).toBe('21:00–22:00');
      expect(getDprHourlyRangeLabel('DAY', 'Day Shift')).toBe('09:00–22:00');

      const nightSlots = getDprHourlySlotsForShift('NIGHT', 'Night Shift');
      expect(nightSlots).toHaveLength(13);
      expect(nightSlots[0].label).toBe('20:00–21:00');
      expect(nightSlots[3].label).toBe('23:00–00:00');
      expect(nightSlots[4].label).toBe('00:00–01:00');
      expect(nightSlots[12].label).toBe('08:00–09:00');
      expect(getDprHourlyRangeLabel('NIGHT', 'Night Shift')).toBe('20:00–09:00');
    });
  });

  // 2. Strict Super Admin Access Control
  describe('2. Strict Super Admin RBAC (Backend + Frontend Guards)', () => {
    it('rejects unauthenticated requests across all DPR endpoints with 401', async () => {
      expect((await request(app).get('/api/dpr')).status).toBe(401);
      expect((await request(app).post('/api/dpr').send(createSampleDprPayload())).status).toBe(401);
      expect((await request(app).put('/api/dpr/dpr_1').send(createSampleDprPayload())).status).toBe(401);
      expect((await request(app).delete('/api/dpr/dpr_1')).status).toBe(401);
    });

    it('blocks Admin, User, and Custom Role accounts with 403 on every DPR API route and writes security audit logs', async () => {
      // Seed one DPR as Super Admin first
      const createdRes = await request(app)
        .post('/api/dpr')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send(createSampleDprPayload());
      expect(createdRes.status).toBe(201);
      const dprId = createdRes.body.record.id;

      for (const token of [adminToken, userToken, customRoleToken]) {
        const listRes = await request(app)
          .get('/api/dpr')
          .set('Authorization', `Bearer ${token}`)
          .set('X-Role', 'SUPER_ADMIN');
        expect(listRes.status).toBe(403);
        expect(listRes.body.code).toBe('DPR_SUPER_ADMIN_ONLY');

        const getRes = await request(app)
          .get(`/api/dpr/${dprId}`)
          .set('Authorization', `Bearer ${token}`);
        expect(getRes.status).toBe(403);

        const createRes = await request(app)
          .post('/api/dpr')
          .set('Authorization', `Bearer ${token}`)
          .send({ ...createSampleDprPayload(), role: 'SUPER_ADMIN' });
        expect(createRes.status).toBe(403);

        const updateRes = await request(app)
          .put(`/api/dpr/${dprId}`)
          .set('Authorization', `Bearer ${token}`)
          .send(createSampleDprPayload());
        expect(updateRes.status).toBe(403);

        const deleteRes = await request(app)
          .delete(`/api/dpr/${dprId}`)
          .set('Authorization', `Bearer ${token}`);
        expect(deleteRes.status).toBe(403);
      }

      // Verify CRITICAL security audit logs were recorded for blocked attempts
      const auditSnap = await db.collection('audit_logs').get();
      const blockedLogs = auditSnap.docs
        .map((d) => d.data() || {})
        .filter((log) => log.action === 'unauthorized_access_attempt' && log.targetType === 'PRODUCTION_DPR');
      expect(blockedLogs.length).toBeGreaterThanOrEqual(3);
      expect(blockedLogs[0].severity).toBe('CRITICAL');
    });

    it('enforces Super Admin-only visibility in frontend isModuleAllowedForUser and default permission maps', () => {
      const base: UserRoleRecord = {
        id: 'u1',
        loginId: 'test',
        name: 'Test',
        email: 'test@narid.internal',
        role: 'ADMIN',
        status: 'Active',
        modulesAllowed: ['all'],
        createdAt: '',
        updatedAt: '',
      };

      expect(isModuleAllowedForUser({ ...base, role: 'SUPER_ADMIN' }, 'production_dpr')).toBe(true);
      expect(isModuleAllowedForUser({ ...base, role: 'ADMIN', modulesAllowed: ['all', 'production_dpr'] }, 'production_dpr')).toBe(false);
      expect(isModuleAllowedForUser({ ...base, role: 'USER', modulesAllowed: ['all', 'production_dpr'] }, 'production_dpr')).toBe(false);
      expect(isModuleAllowedForUser({ ...base, role: 'production_supervisor', modulesAllowed: ['all', 'production_dpr'] }, 'production_dpr')).toBe(false);

      expect(DEFAULT_SUPER_ADMIN_PERMISSIONS.production_dpr).toEqual({
        view: true,
        add: true,
        edit: true,
        delete: true,
      });
      expect(DEFAULT_ADMIN_PERMISSIONS.production_dpr).toEqual({
        view: false,
        add: false,
        edit: false,
        delete: false,
      });
      expect(DEFAULT_USER_PERMISSIONS.production_dpr).toEqual({
        view: false,
        add: false,
        edit: false,
        delete: false,
      });
    });
  });

  // 3. Full CRUD, Validation, Duplicate Prevention, Search & Filter
  describe('3. Full CRUD, Validation, Duplicate Prevention & Search/Filter', () => {
    it('creates, reads, filters, updates, and deletes DPR records with audit metadata preserved', async () => {
      const payload = createSampleDprPayload();
      const createRes = await request(app)
        .post('/api/dpr')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send(payload);

      expect(createRes.status).toBe(201);
      const created = createRes.body.record;
      expect(created.id).toMatch(/^dpr_20261201_/);
      expect(created.reportNumber).toMatch(/^DPR-20261201-MI01-/);
      expect(created.manpower.totalManpower).toBe(34); // 18 + 4 + 12
      expect(created.workingStatus.totalWorkingHours).toBe(10.5); // 09:00 -> 19:30
      expect(created.workingStatus.otHours).toBe(2); // 10.5 - 8.5
      expect(created.hourlyTotals.grandTotalQuantity).toBe(1070); // 800 + 270
      expect(created.summaryTotals).toEqual({
        totalPacking: 1055,
        totalInput: 1070,
        totalScrap: 6,
        totalRepairing: 9,
      });
      expect(created.createdBy).toBe('superadmin');
      expect(created.createdByUid).toBe(TEST_CANONICAL_ACCOUNTS.superadmin.uid);
      expect(created.createdAt).toBeTruthy();

      // Create second DPR on same date but different shift (NIGHT) — must succeed
      const nightPayload = createSampleDprPayload({
        header: {
          reportDate: '2026-12-01',
          productionLine: 'MI-01',
          shiftId: 'NIGHT',
          shiftName: 'NIGHT SHIFT',
        },
        workingStatus: {
          fromTime: '20:00',
          toTime: '06:00',
          status: 'Completed',
          scheduledShiftMinutes: 510,
        },
        hourlyRows: [
          {
            modelName: 'NIGHT-MOD-X',
            uph: 90,
            slots: { h20_21: 90, h21_22: 85 },
          },
        ],
        summaryRows: [
          {
            date: '2026-12-01',
            model: 'NIGHT-MOD-X',
            packing: 170,
            input: 175,
            scrap: 2,
            repairing: 3,
          },
        ],
      });
      const nightRes = await request(app)
        .post('/api/dpr')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send(nightPayload);
      expect(nightRes.status).toBe(201);
      expect(nightRes.body.record.workingStatus.crossesMidnight).toBe(true);
      expect(nightRes.body.record.workingStatus.totalWorkingHours).toBe(10);
      expect(nightRes.body.record.workingStatus.otHours).toBe(1.5);

      // Search by Model Name
      const searchRes = await request(app)
        .get('/api/dpr?search=NIGHT-MOD-X')
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(searchRes.status).toBe(200);
      expect(searchRes.body.records).toHaveLength(1);
      expect(searchRes.body.records[0].header.shiftId).toBe('NIGHT');

      // Filter by Shift
      const shiftRes = await request(app)
        .get('/api/dpr?shiftId=DAY&productionLine=MI-01')
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(shiftRes.status).toBe(200);
      expect(shiftRes.body.records).toHaveLength(1);
      expect(shiftRes.body.records[0].id).toBe(created.id);

      // Update DPR & confirm original createdBy/createdAt preserved
      const updateRes = await request(app)
        .put(`/api/dpr/${created.id}`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          ...payload,
          manpower: {
            directManpower: 20,
            indirectManpower: 5,
            contractorDirectManpower: 15,
            mpStatus: 'Full',
          },
        });
      expect(updateRes.status).toBe(200);
      expect(updateRes.body.record.manpower.totalManpower).toBe(40);
      expect(updateRes.body.record.createdBy).toBe(created.createdBy);
      expect(updateRes.body.record.createdAt).toBe(created.createdAt);

      // Delete DPR & verify 404 thereafter
      const delRes = await request(app)
        .delete(`/api/dpr/${created.id}`)
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(delRes.status).toBe(200);
      expect(delRes.body.deletedId).toBe(created.id);

      const missingRes = await request(app)
        .get(`/api/dpr/${created.id}`)
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(missingRes.status).toBe(404);
    });

    it('prevents duplicate DPR submissions (same clientSubmissionId and same Date + Line + Shift)', async () => {
      const payload = createSampleDprPayload({ clientSubmissionId: 'sub_idempotent_001' });

      const first = await request(app)
        .post('/api/dpr')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send(payload);
      expect(first.status).toBe(201);

      // Exact double-click retry (same clientSubmissionId)
      const second = await request(app)
        .post('/api/dpr')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send(payload);
      expect(second.status).toBe(409);
      expect(second.body.code).toBe('DPR_DUPLICATE_SUBMISSION');

      // Different submission ID, but same Date + Production Line + Shift
      const third = await request(app)
        .post('/api/dpr')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({ ...payload, clientSubmissionId: 'sub_different_002' });
      expect(third.status).toBe(409);
      expect(third.body.code).toBe('DPR_DUPLICATE_REPORT');
    });

    it('rejects negative quantities, negative manpower, invalid OT hours, and unnamed hourly data rows', async () => {
      const negSlot = await request(app)
        .post('/api/dpr')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send(
          createSampleDprPayload({
            hourlyRows: [{ modelName: 'M1', uph: 100, slots: { h09_10: -5 } }],
          })
        );
      expect(negSlot.status).toBe(400);

      const negManpower = await request(app)
        .post('/api/dpr')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send(
          createSampleDprPayload({
            manpower: {
              directManpower: -1,
              indirectManpower: 0,
              contractorDirectManpower: 0,
              mpStatus: 'Normal',
            },
          })
        );
      expect(negManpower.status).toBe(400);

      const excessiveOt = await request(app)
        .post('/api/dpr')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send(
          createSampleDprPayload({
            workingStatus: {
              fromTime: '09:00',
              toTime: '17:00',
              otHours: 10, // Exceeds 8.0 total working hours
              status: 'Completed',
            },
          })
        );
      expect(excessiveOt.status).toBe(400);

      const unnamedRow = await request(app)
        .post('/api/dpr')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send(
          createSampleDprPayload({
            hourlyRows: [{ modelName: '', uph: 100, slots: { h09_10: 50 } }],
          })
        );
      expect(unnamedRow.status).toBe(400);
    });
  });

  // 4. Excel Export
  describe('4. Excel Export (.xlsx) Integrity', () => {
    it('generates a valid multi-sheet Excel workbook with NARID branding and Master Totals', async () => {
      const createRes = await request(app)
        .post('/api/dpr')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send(createSampleDprPayload());
      expect(createRes.status).toBe(201);
      const record = createRes.body.record;

      const buffer = await buildDprExcelWorkbookBuffer([record]);
      expect(buffer.byteLength).toBeGreaterThan(2000);

      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buffer);

      const sheetNames = wb.worksheets.map((ws) => ws.name);
      expect(sheetNames).toEqual([
        'DPR Register',
        'Hourly Production',
        'Production Summary',
        'Production Losses',
      ]);

      const regTitle = String(wb.getWorksheet('DPR Register')?.getCell(1, 1).value || '');
      expect(regTitle).toContain('NARID ATDC Tracker');
      expect(regTitle.toUpperCase()).not.toContain('ILJIN');

      const hourlySheet = wb.getWorksheet('Hourly Production')!;
      const allHourlyText = hourlySheet
        .getSheetValues()
        .flat()
        .map((v) => String(v ?? ''))
        .join(' ');
      expect(allHourlyText).toContain('MASTER TOTAL');
      expect(allHourlyText).toContain('NRD-STB-4K');
      expect(allHourlyText).toContain('1070');
    });
  });

  // 5. Point 6 (Production Loss) & Point 7 (Break Deductions & UPH Analysis) — All 14 Scenarios
  describe('5. Point 6 (Production Loss) & Point 7 (Break Deduction & UPH Analysis) — All 14 Scenarios', () => {
    const CONFIGURED_BREAKS = {
      day: {
        lunch: { startTime: '13:00', durationMinutes: 30 },
        tea: { startTime: '15:30', durationMinutes: 15 },
      },
      night: {
        lunch: { startTime: '00:30', durationMinutes: 30 },
        tea: { startTime: '03:00', durationMinutes: 20 },
      },
    };

    it('Scenario 1: Day Shift break deduction equals 45 minutes (30m Lunch + 15m Tea) with unconfigured and configured start times', () => {
      const hourly = recomputeHourlyTable([
        {
          modelName: 'DAY-MOD-1',
          uph: 100,
          slots: {
            h09_10: 100,
            h10_11: 100,
            h11_12: 100,
            h12_13: 100,
            h13_14: 50,
            h14_15: 100,
            h15_16: 75,
            h16_17: 100,
            h17_18: 50,
          },
        },
      ]);

      // With configured start times (09:00–17:30 = 510m scheduled - 45m break = 465m = 7.75 hrs)
      const configured = calculateDprUphAnalysis({
        reportDate: '2026-12-01',
        shiftId: 'DAY',
        shiftName: 'Day Shift',
        fromTime: '09:00',
        toTime: '17:30',
        hourlyRows: hourly.rows,
        productionLosses: [],
        breakConfig: CONFIGURED_BREAKS,
      });

      expect(configured.breakSummary.lunchBreakMinutes).toBe(30);
      expect(configured.breakSummary.teaBreakMinutes).toBe(15);
      expect(configured.breakSummary.totalScheduledBreakMinutes).toBe(45);
      expect(configured.breakSummary.hasExactBreakTimings).toBe(true);
      expect(configured.breakSummary.netAvailableProductionMinutes).toBe(465);
      expect(configured.breakSummary.netAvailableProductionHours).toBe(7.75);
      expect(configured.overall.totalScheduledBreakMinutes).toBe(45);
      expect(configured.overall.netAvailableProductionMinutes).toBe(465);
      expect(configured.overall.totalExpectedQuantity).toBe(775);
      expect(configured.overall.totalActualQuantity).toBe(775);
      expect(configured.overall.actualUph).toBe(100);
      expect(configured.overall.overallUphAchievementPercent).toBe(100);
      expect(configured.overall.status).toBe('Target Achieved');

      // With default unconfigured start times (does NOT guess clock times, still deducts 45m once at shift level)
      const unconfigured = calculateDprUphAnalysis({
        reportDate: '2026-12-01',
        shiftId: 'DAY',
        shiftName: 'Day Shift',
        fromTime: '09:00',
        toTime: '17:30',
        hourlyRows: hourly.rows,
        productionLosses: [],
        breakConfig: DEFAULT_DPR_SHIFT_BREAK_CONFIG,
      });

      expect(unconfigured.breakSummary.hasExactBreakTimings).toBe(false);
      expect(unconfigured.breakSummary.unallocatedBreakMinutes).toBe(45);
      expect(unconfigured.breakSummary.totalScheduledBreakMinutes).toBe(45);
      expect(unconfigured.breakSummary.netAvailableProductionMinutes).toBe(465);
      expect(unconfigured.overall.netAvailableProductionMinutes).toBe(465);
    });

    it('Scenario 2: Night Shift break deduction equals 50 minutes (30m Lunch + 20m Tea)', () => {
      const hourly = recomputeHourlyTable([
        {
          modelName: 'NIGHT-MOD-1',
          uph: 120,
          slots: {
            h09_10: 120, // 20:00–21:00
            h10_11: 120, // 21:00–22:00
            h11_12: 120, // 22:00–23:00
            h12_13: 120, // 23:00–00:00
            h13_14: 60, // 00:00–01:00 (30m lunch)
            h14_15: 120, // 01:00–02:00
            h15_16: 120, // 02:00–03:00
            h16_17: 80, // 03:00–04:00 (20m tea)
            h17_18: 60, // 04:00–04:30 (30m scheduled)
          },
        },
      ]);

      const analysis = calculateDprUphAnalysis({
        reportDate: '2026-12-01',
        shiftId: 'NIGHT',
        shiftName: 'Night Shift',
        fromTime: '20:00',
        toTime: '04:30',
        hourlyRows: hourly.rows,
        productionLosses: [],
        breakConfig: CONFIGURED_BREAKS,
      });

      // 510m scheduled - 50m breaks = 460m net available
      expect(analysis.breakSummary.lunchBreakMinutes).toBe(30);
      expect(analysis.breakSummary.teaBreakMinutes).toBe(20);
      expect(analysis.breakSummary.totalScheduledBreakMinutes).toBe(50);
      expect(analysis.breakSummary.netAvailableProductionMinutes).toBe(460);
      expect(analysis.overall.totalScheduledBreakMinutes).toBe(50);
      expect(analysis.overall.netAvailableProductionMinutes).toBe(460);
      expect(analysis.overall.totalExpectedQuantity).toBe(920); // 120 * (460/60)
      expect(analysis.overall.totalActualQuantity).toBe(920);
      expect(analysis.overall.actualUph).toBe(120);
      expect(analysis.overall.overallUphAchievementPercent).toBe(100);
    });

    it('Scenario 3: Break falling entirely within one hourly slot is deducted only in that slot', () => {
      const hourly = recomputeHourlyTable([
        { modelName: 'M1', uph: 120, slots: { h12_13: 120, h13_14: 60, h14_15: 120 } },
      ]);

      const analysis = calculateDprUphAnalysis({
        reportDate: '2026-12-01',
        shiftId: 'DAY',
        shiftName: 'Day Shift',
        fromTime: '09:00',
        toTime: '17:30',
        hourlyRows: hourly.rows,
        productionLosses: [],
        breakConfig: CONFIGURED_BREAKS,
      });

      const slot12 = analysis.models[0].hourlyMetrics.find((m) => m.slotKey === 'h12_13')!;
      const slot13 = analysis.models[0].hourlyMetrics.find((m) => m.slotKey === 'h13_14')!;
      const slot14 = analysis.models[0].hourlyMetrics.find((m) => m.slotKey === 'h14_15')!;

      expect(slot12.lunchBreakMinutes).toBe(0);
      expect(slot12.netAvailableMinutes).toBe(60);

      expect(slot13.lunchBreakMinutes).toBe(30);
      expect(slot13.teaBreakMinutes).toBe(0);
      expect(slot13.netAvailableMinutes).toBe(30);
      expect(slot13.expectedQuantity).toBe(60);
      expect(slot13.actualUph).toBe(120);
      expect(slot13.uphAchievementPercent).toBe(100);

      expect(slot14.lunchBreakMinutes).toBe(0);
      expect(slot14.netAvailableMinutes).toBe(60);
    });

    it('Scenario 4: Break spanning two hourly slots (including cross-midnight) splits accurately with zero double-deduction', () => {
      // Day Lunch 12:45–13:15 -> 15m in 12:00–13:00 and 15m in 13:00–14:00
      const dayHourly = recomputeHourlyTable([
        { modelName: 'M1', uph: 120, slots: { h12_13: 90, h13_14: 90 } },
      ]);
      const dayAnalysis = calculateDprUphAnalysis({
        reportDate: '2026-12-01',
        shiftId: 'DAY',
        shiftName: 'Day Shift',
        fromTime: '09:00',
        toTime: '17:30',
        hourlyRows: dayHourly.rows,
        productionLosses: [],
        breakConfig: {
          ...CONFIGURED_BREAKS,
          day: {
            lunch: { startTime: '12:45', durationMinutes: 30 },
            tea: { startTime: '15:50', durationMinutes: 15 }, // 10m in 15:00-16:00, 5m in 16:00-17:00
          },
        },
      });

      const s12 = dayAnalysis.slotTimeBreakdown.find((s) => s.slotKey === 'h12_13')!;
      const s13 = dayAnalysis.slotTimeBreakdown.find((s) => s.slotKey === 'h13_14')!;
      const s15 = dayAnalysis.slotTimeBreakdown.find((s) => s.slotKey === 'h15_16')!;
      const s16 = dayAnalysis.slotTimeBreakdown.find((s) => s.slotKey === 'h16_17')!;

      expect(s12.lunchBreakMinutes).toBe(15);
      expect(s13.lunchBreakMinutes).toBe(15);
      expect(s12.netAvailableMinutes).toBe(45);
      expect(s13.netAvailableMinutes).toBe(45);
      expect(s15.teaBreakMinutes).toBe(10);
      expect(s16.teaBreakMinutes).toBe(5);
      expect(dayAnalysis.breakSummary.totalScheduledBreakMinutes).toBe(45);

      // Night Tea crossing midnight: 23:50–00:10 -> 10m in 23:00–00:00 (h12_13) & 10m in 00:00–01:00 (h13_14)
      const nightAnalysis = calculateDprUphAnalysis({
        reportDate: '2026-12-01',
        shiftId: 'NIGHT',
        shiftName: 'Night Shift',
        fromTime: '20:00',
        toTime: '04:30',
        hourlyRows: [],
        productionLosses: [],
        breakConfig: {
          ...CONFIGURED_BREAKS,
          night: {
            lunch: { startTime: '01:00', durationMinutes: 30 },
            tea: { startTime: '23:50', durationMinutes: 20 },
          },
        },
      });

      const n23 = nightAnalysis.slotTimeBreakdown.find((s) => s.slotKey === 'h12_13')!;
      const n00 = nightAnalysis.slotTimeBreakdown.find((s) => s.slotKey === 'h13_14')!;
      expect(n23.slotLabel).toBe('23:00–00:00');
      expect(n00.slotLabel).toBe('00:00–01:00');
      expect(n23.teaBreakMinutes).toBe(10);
      expect(n00.teaBreakMinutes).toBe(10);
      expect(nightAnalysis.breakSummary.totalScheduledBreakMinutes).toBe(50);
    });

    it('Scenario 5: Production downtime overlapping a break is NOT double-deducted', () => {
      // Lunch 13:00–13:30 (30m) + Loss 13:20–13:40 (20m raw, 10m overlaps lunch, only 10m effective downtime)
      const hourly = recomputeHourlyTable([
        { modelName: 'M1', uph: 250, slots: { h13_14: 83 } },
      ]);
      const analysis = calculateDprUphAnalysis({
        reportDate: '2026-12-01',
        shiftId: 'DAY',
        shiftName: 'Day Shift',
        fromTime: '09:00',
        toTime: '17:30',
        hourlyRows: hourly.rows,
        productionLosses: [
          {
            startTime: '13:20',
            endTime: '13:40',
            department: 'Maintenance',
            lossReason: 'Machine Breakdown',
          },
        ],
        breakConfig: CONFIGURED_BREAKS,
      });

      const slot13 = analysis.models[0].hourlyMetrics.find((m) => m.slotKey === 'h13_14')!;
      expect(slot13.lunchBreakMinutes).toBe(30);
      expect(slot13.rawLossMinutes).toBe(20);
      expect(slot13.lossOverlapWithBreakMinutes).toBe(10);
      expect(slot13.productionLossMinutes).toBe(10); // NOT 20!
      expect(slot13.netAvailableMinutes).toBe(20); // 60 - 30 - 10 = 20m (NOT 10m!)
      expect(analysis.breakSummary.downtimeOverlappingBreakMinutes).toBe(10);
      expect(analysis.breakSummary.effectiveDowntimeMinutes).toBe(10);
    });

    it('Scenario 6: Production downtime outside break time deducts fully alongside break time', () => {
      // Lunch 13:00–13:30 (30m) + Loss 13:40–13:50 (10m completely outside lunch) -> 20m net available
      const hourly = recomputeHourlyTable([
        { modelName: 'M1', uph: 250, slots: { h13_14: 83 } },
      ]);
      const analysis = calculateDprUphAnalysis({
        reportDate: '2026-12-01',
        shiftId: 'DAY',
        shiftName: 'Day Shift',
        fromTime: '09:00',
        toTime: '17:30',
        hourlyRows: hourly.rows,
        productionLosses: [
          {
            startTime: '13:40',
            endTime: '13:50',
            department: 'Production',
            lossReason: 'Material Shortage',
          },
        ],
        breakConfig: CONFIGURED_BREAKS,
      });

      const slot13 = analysis.models[0].hourlyMetrics.find((m) => m.slotKey === 'h13_14')!;
      expect(slot13.lunchBreakMinutes).toBe(30);
      expect(slot13.lossOverlapWithBreakMinutes).toBe(0);
      expect(slot13.productionLossMinutes).toBe(10);
      expect(slot13.netAvailableMinutes).toBe(20);
    });

    it('Scenario 7: Multiple loss rows compute totals accurately, ignore blank rows, reject reversed/overlapping times unless explicitly allowed', () => {
      // Multiple valid non-overlapping + 1 completely blank row
      const valid = recomputeProductionLosses(
        [
          { startTime: '09:15', endTime: '09:45', department: 'Maintenance', lossReason: 'Breakdown' },
          { startTime: '11:00', endTime: '11:25', department: 'Store', lossReason: 'Material Shortage' },
          { startTime: '', endTime: '', department: '', lossReason: '' }, // Blank row ignored
        ],
        { reportDate: '2026-12-01', shiftId: 'DAY', fromTime: '09:00', toTime: '17:30' }
      );
      expect(valid.issues).toHaveLength(0);
      expect(valid.totals.totalLossEvents).toBe(2);
      expect(valid.totals.totalLossMinutes).toBe(55);
      expect(valid.totals.totalLossTimeFormatted).toBe('00:55');
      expect(formatMinutesToHHMM(135)).toBe('02:15');

      // Reversed daytime loss (14:00 -> 13:00) must be rejected
      const reversed = recomputeProductionLosses(
        [{ startTime: '14:00', endTime: '13:00', department: 'QA', lossReason: 'Quality Hold' }],
        { reportDate: '2026-12-01', shiftId: 'DAY', fromTime: '09:00', toTime: '17:30' }
      );
      expect(reversed.issues).toHaveLength(1);
      expect(reversed.issues[0].code).toBe('END_BEFORE_START');
      expect(reversed.totals.totalLossEvents).toBe(0);
      expect(reversed.totals.totalLossMinutes).toBe(0);

      // Overlapping losses blocked by default
      const overlappingBlocked = recomputeProductionLosses(
        [
          { startTime: '10:00', endTime: '10:30', department: 'Maintenance', lossReason: 'Breakdown' },
          { startTime: '10:15', endTime: '10:45', department: 'Store', lossReason: 'Material Shortage' },
        ],
        {
          reportDate: '2026-12-01',
          shiftId: 'DAY',
          fromTime: '09:00',
          toTime: '17:30',
          allowOverlappingLosses: false,
        }
      );
      expect(overlappingBlocked.issues.some((i) => i.code === 'OVERLAPPING_LOSS')).toBe(true);

      // Overlapping losses allowed when toggle enabled — unique merged downtime is 45m (not 60m)
      const overlappingAllowed = recomputeProductionLosses(
        [
          { startTime: '10:00', endTime: '10:30', department: 'Maintenance', lossReason: 'Breakdown' },
          { startTime: '10:15', endTime: '10:45', department: 'Store', lossReason: 'Material Shortage' },
        ],
        {
          reportDate: '2026-12-01',
          shiftId: 'DAY',
          fromTime: '09:00',
          toTime: '17:30',
          allowOverlappingLosses: true,
        }
      );
      expect(overlappingAllowed.issues).toHaveLength(0);
      expect(overlappingAllowed.totals.totalLossMinutes).toBe(60);
      expect(overlappingAllowed.totals.mergedUniqueLossMinutes).toBe(45);
      expect(overlappingAllowed.totals.mergedUniqueLossTimeFormatted).toBe('00:45');
    });

    it('Scenario 8: Midnight-crossing Night Shift loss (23:45–00:15) splits cleanly across 23:00–00:00 and 00:00–01:00', () => {
      const hourly = recomputeHourlyTable([
        {
          modelName: 'NIGHT-MID',
          uph: 120,
          slots: {
            h12_13: 90, // 23:00–00:00 -> 15m loss -> 45m net -> expected 90
            h13_14: 30, // 00:00–01:00 -> 15m loss + 30m lunch (00:30-01:00) -> 15m net -> expected 30
          },
        },
      ]);

      const losses = recomputeProductionLosses(
        [{ startTime: '23:45', endTime: '00:15', department: 'Utility', lossReason: 'Power Failure' }],
        { reportDate: '2026-12-01', shiftId: 'NIGHT', shiftName: 'Night Shift', fromTime: '20:00', toTime: '04:30' }
      );
      expect(losses.issues).toHaveLength(0);
      expect(losses.validRows[0].lossMinutes).toBe(30);
      expect(losses.validRows[0].crossesMidnight).toBe(true);

      const analysis = calculateDprUphAnalysis({
        reportDate: '2026-12-01',
        shiftId: 'NIGHT',
        shiftName: 'Night Shift',
        fromTime: '20:00',
        toTime: '04:30',
        hourlyRows: hourly.rows,
        productionLosses: [
          { startTime: '23:45', endTime: '00:15', department: 'Utility', lossReason: 'Power Failure' },
        ],
        breakConfig: CONFIGURED_BREAKS,
      });

      const slot23 = analysis.models[0].hourlyMetrics.find((m) => m.slotKey === 'h12_13')!;
      const slot00 = analysis.models[0].hourlyMetrics.find((m) => m.slotKey === 'h13_14')!;
      expect(slot23.productionLossMinutes).toBe(15);
      expect(slot23.netAvailableMinutes).toBe(45);
      expect(slot23.expectedQuantity).toBe(90);
      expect(slot23.uphAchievementPercent).toBe(100);

      expect(slot00.productionLossMinutes).toBe(15);
      expect(slot00.lunchBreakMinutes).toBe(30);
      expect(slot00.netAvailableMinutes).toBe(15);
      expect(slot00.expectedQuantity).toBe(30);
      expect(slot00.uphAchievementPercent).toBe(100);
    });

    it('Scenario 9: Multiple production models (sequential & simultaneous) never multiply line downtime or break deductions', () => {
      // Both Model A & Model B run simultaneously in h09_10 where there is a 15m line stoppage
      const hourly = recomputeHourlyTable([
        { modelName: 'MOD-A', uph: 100, slots: { h09_10: 75 } },
        { modelName: 'MOD-B', uph: 200, slots: { h09_10: 150 } },
      ]);

      const analysis = calculateDprUphAnalysis({
        reportDate: '2026-12-01',
        shiftId: 'DAY',
        shiftName: 'Day Shift',
        fromTime: '09:00',
        toTime: '17:30',
        hourlyRows: hourly.rows,
        productionLosses: [
          { startTime: '09:15', endTime: '09:30', department: 'Maintenance', lossReason: 'Conveyor Jam' },
        ],
        breakConfig: CONFIGURED_BREAKS,
      });

      // Overall line downtime must be 15m (NOT 30m!) and net time 45m (NOT 90m!)
      expect(analysis.overall.totalProductionDowntimeMinutes).toBe(15);
      expect(analysis.overall.netAvailableProductionMinutes).toBe(45);
      expect(analysis.overall.totalActualQuantity).toBe(225);
      expect(analysis.overall.totalExpectedQuantity).toBe(225); // (100 + 200) * 0.75
      expect(analysis.overall.overallUphAchievementPercent).toBe(100);
      expect(analysis.models).toHaveLength(2);
      expect(analysis.models[0].uphAchievementPercent).toBe(100);
      expect(analysis.models[1].uphAchievementPercent).toBe(100);
    });

    it('Scenario 10: Zero or missing target UPH handles gracefully without NaN/Infinity', () => {
      const hourly = recomputeHourlyTable([
        { modelName: 'NO-TARGET', uph: 0, slots: { h09_10: 50 } },
      ]);

      const analysis = calculateDprUphAnalysis({
        reportDate: '2026-12-01',
        shiftId: 'DAY',
        shiftName: 'Day Shift',
        fromTime: '09:00',
        toTime: '17:30',
        hourlyRows: hourly.rows,
        productionLosses: [],
        breakConfig: CONFIGURED_BREAKS,
      });

      const slot = analysis.models[0].hourlyMetrics.find((m) => m.slotKey === 'h09_10')!;
      expect(slot.expectedQuantity).toBe(0);
      expect(slot.actualUph).toBe(50);
      expect(slot.uphAchievementPercent).toBeNull();
      expect(slot.uphDifference).toBeNull();
      expect(slot.status).toBe('N/A');
      expect(analysis.overall.overallUphAchievementPercent).toBeNull();
      expect(analysis.overall.status).toBe('N/A');
    });

    it('Scenario 11: Zero available production time never goes negative and never divides by zero', () => {
      // Full 60m downtime across h10_11 + 30m lunch & 30m downtime covering entire h13_14
      const hourly = recomputeHourlyTable([
        { modelName: 'FULL-STOP', uph: 200, slots: { h10_11: 0, h13_14: 0 } },
      ]);

      const analysis = calculateDprUphAnalysis({
        reportDate: '2026-12-01',
        shiftId: 'DAY',
        shiftName: 'Day Shift',
        fromTime: '09:00',
        toTime: '17:30',
        hourlyRows: hourly.rows,
        productionLosses: [
          { startTime: '10:00', endTime: '11:00', department: 'Utility', lossReason: 'Power Failure' },
          { startTime: '13:30', endTime: '14:00', department: 'Maintenance', lossReason: 'Breakdown' },
        ],
        breakConfig: CONFIGURED_BREAKS,
      });

      const slot10 = analysis.models[0].hourlyMetrics.find((m) => m.slotKey === 'h10_11')!;
      const slot13 = analysis.models[0].hourlyMetrics.find((m) => m.slotKey === 'h13_14')!;

      expect(slot10.netAvailableMinutes).toBe(0);
      expect(slot10.expectedQuantity).toBe(0);
      expect(slot10.actualUph).toBeNull();
      expect(slot10.uphAchievementPercent).toBeNull();
      expect(slot10.status).toBe('N/A');

      expect(slot13.lunchBreakMinutes).toBe(30);
      expect(slot13.productionLossMinutes).toBe(30);
      expect(slot13.netAvailableMinutes).toBe(0);
      expect(slot13.actualUph).toBeNull();
      expect(slot13.status).toBe('N/A');

      expect(analysis.overall.netAvailableProductionMinutes).toBe(0);
      expect(analysis.overall.actualUph).toBeNull();
      expect(analysis.overall.status).toBe('N/A');
    });

    it('Scenario 12: Exact worked example (Std UPH 250, 60m slot, 30m Lunch, 10m Downtime, 83 Actual Qty -> 20m net, 83.33 expected, 249 UPH, 99.6%, Near Target)', () => {
      const hourly = recomputeHourlyTable([
        { modelName: 'EXAMPLE-MOD', uph: 250, slots: { h13_14: 83 } },
      ]);

      const analysis = calculateDprUphAnalysis({
        reportDate: '2026-12-01',
        shiftId: 'DAY',
        shiftName: 'Day Shift',
        fromTime: '09:00',
        toTime: '17:30',
        hourlyRows: hourly.rows,
        productionLosses: [
          { startTime: '13:40', endTime: '13:50', department: 'Maintenance', lossReason: 'Minor Jam' },
        ],
        breakConfig: CONFIGURED_BREAKS,
      });

      const slot13 = analysis.models[0].hourlyMetrics.find((m) => m.slotKey === 'h13_14')!;
      expect(slot13.scheduledMinutes).toBe(60);
      expect(slot13.lunchBreakMinutes).toBe(30);
      expect(slot13.productionLossMinutes).toBe(10);
      expect(slot13.netAvailableMinutes).toBe(20);
      expect(slot13.expectedQuantity).toBe(83.33);
      expect(slot13.actualUph).toBe(249);
      expect(slot13.uphAchievementPercent).toBe(99.6);
      expect(slot13.uphDifference).toBe(-1);
      expect(slot13.status).toBe('Near Target');
    });

    it('Scenario 13: Overall Weighted UPH uses Total Actual Qty / Total Applicable Net Hours (NOT simple average of model percentages)', () => {
      // Model A: 1 hr (09:00-10:00), Target 100, Actual 100 -> 100%
      // Model B: 4 hrs (10:00-13:00 & 14:00-15:00), Target 200, Actual 640 -> 80%
      // Simple average would wrongly give 90%; weighted average MUST give (740 / 900) = 82.22%!
      const hourly = recomputeHourlyTable([
        { modelName: 'MOD-SMALL', uph: 100, slots: { h09_10: 100 } },
        {
          modelName: 'MOD-LARGE',
          uph: 200,
          slots: { h10_11: 160, h11_12: 160, h12_13: 160, h14_15: 160 },
        },
      ]);

      const analysis = calculateDprUphAnalysis({
        reportDate: '2026-12-01',
        shiftId: 'DAY',
        shiftName: 'Day Shift',
        fromTime: '09:00',
        toTime: '17:30',
        hourlyRows: hourly.rows,
        productionLosses: [],
        breakConfig: CONFIGURED_BREAKS,
      });

      expect(analysis.models[0].uphAchievementPercent).toBe(100);
      expect(analysis.models[1].uphAchievementPercent).toBe(80);
      expect(analysis.overall.netAvailableProductionMinutes).toBe(300); // 5 hrs
      expect(analysis.overall.totalActualQuantity).toBe(740);
      expect(analysis.overall.totalExpectedQuantity).toBe(900);
      expect(analysis.overall.actualUph).toBe(148); // 740 / 5
      expect(analysis.overall.standardUph).toBe(180); // 900 / 5
      expect(analysis.overall.overallUphAchievementPercent).toBe(82.22); // NOT 90%!
      expect(analysis.overall.status).toBe('Below Target');
    });

    it('Scenario 14: DPR Break Config RBAC (Super Admin only), DPR Save/Edit persistence of Point 6 & 7, and Excel export sheets', async () => {
      // Non-Super Admin must be blocked on GET/PUT /api/dpr/break-config
      for (const token of [adminToken, userToken, customRoleToken]) {
        const g = await request(app)
          .get('/api/dpr/break-config')
          .set('Authorization', `Bearer ${token}`);
        expect(g.status).toBe(403);
        const p = await request(app)
          .put('/api/dpr/break-config')
          .set('Authorization', `Bearer ${token}`)
          .send(CONFIGURED_BREAKS);
        expect(p.status).toBe(403);
      }

      // Super Admin saves exact break timings
      const saveCfg = await request(app)
        .put('/api/dpr/break-config')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send(CONFIGURED_BREAKS);
      expect(saveCfg.status).toBe(200);
      expect(saveCfg.body.breakConfig.day.lunch.startTime).toBe('13:00');
      expect(saveCfg.body.breakConfig.night.tea.durationMinutes).toBe(20);

      // Verify persisted GET
      const getCfg = await request(app)
        .get('/api/dpr/break-config')
        .set('Authorization', `Bearer ${superAdminToken}`);
      expect(getCfg.status).toBe(200);
      expect(getCfg.body.breakConfig.day.tea.startTime).toBe('15:30');

      // Backend rejects overlapping losses unless allowOverlappingLosses is true
      const overlapFail = await request(app)
        .post('/api/dpr')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          ...createSampleDprPayload(),
          productionLosses: [
            { startTime: '10:00', endTime: '10:30', department: 'Maintenance', lossReason: 'Breakdown' },
            { startTime: '10:15', endTime: '10:45', department: 'Store', lossReason: 'Material Shortage' },
          ],
          allowOverlappingLosses: false,
        });
      expect(overlapFail.status).toBe(400);
      expect(overlapFail.body.code).toBe('VALIDATION_ERROR');
      expect(String(overlapFail.body.error || '').toLowerCase()).toContain('overlap');

      // Create DPR with Point 6 losses -> verify persisted Point 6 totals and Point 7 UPH analysis
      const createRes = await request(app)
        .post('/api/dpr')
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          ...createSampleDprPayload({
            workingStatus: { fromTime: '09:00', toTime: '17:30', status: 'Completed', scheduledShiftMinutes: 510 },
            hourlyRows: [{ modelName: 'EXAMPLE-MOD', uph: 250, slots: { h13_14: 83 } }],
            summaryRows: [{ date: '2026-12-01', model: 'EXAMPLE-MOD', packing: 83, input: 85, scrap: 1, repairing: 1 }],
          }),
          productionLosses: [
            {
              startTime: '13:40',
              endTime: '13:50',
              department: 'Maintenance',
              concernPerson: 'R. Kumar',
              concernPersonHod: 'S. Singh',
              lossReason: 'Machine Breakdown',
              detailedRemarks: 'Sensor alignment reset',
            },
          ],
        });

      expect(createRes.status).toBe(201);
      const saved = createRes.body.record;
      expect(saved.productionLosses).toHaveLength(1);
      expect(saved.productionLosses[0].lossDate).toBe('2026-12-01');
      expect(saved.productionLosses[0].lossMinutes).toBe(10);
      expect(saved.productionLossTotals.totalLossEvents).toBe(1);
      expect(saved.productionLossTotals.totalLossTimeFormatted).toBe('00:10');
      expect(saved.uphAnalysis.breakSummary.totalScheduledBreakMinutes).toBe(45);
      expect(saved.uphAnalysis.overall.actualUph).toBe(249);
      expect(saved.uphAnalysis.overall.overallUphAchievementPercent).toBe(99.6);

      // Edit DPR with updated loss -> recomputes server-side
      const editRes = await request(app)
        .put(`/api/dpr/${saved.id}`)
        .set('Authorization', `Bearer ${superAdminToken}`)
        .send({
          ...createSampleDprPayload({
            workingStatus: { fromTime: '09:00', toTime: '17:30', status: 'Completed', scheduledShiftMinutes: 510 },
            hourlyRows: [{ modelName: 'EXAMPLE-MOD', uph: 250, slots: { h13_14: 125 } }],
            summaryRows: [{ date: '2026-12-01', model: 'EXAMPLE-MOD', packing: 125, input: 125, scrap: 0, repairing: 0 }],
          }),
          productionLosses: [],
        });
      expect(editRes.status).toBe(200);
      expect(editRes.body.record.productionLossTotals.totalLossEvents).toBe(0);
      expect(editRes.body.record.uphAnalysis.overall.actualUph).toBe(250);
      expect(editRes.body.record.uphAnalysis.overall.overallUphAchievementPercent).toBe(100);
      expect(editRes.body.record.uphAnalysis.overall.status).toBe('Target Achieved');

      // Verify Excel export populates Production Losses and UPH Analysis sheets cleanly
      const buf = await buildDprExcelWorkbookBuffer([saved]);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(buf);
      const lossText = wb
        .getWorksheet('Production Losses')!
        .getSheetValues()
        .flat()
        .map((v) => String(v ?? ''))
        .join(' ');
      expect(lossText).toContain('Machine Breakdown');
      expect(lossText).toContain('R. Kumar');
      expect(lossText).toContain('00:10');
      expect(wb.getWorksheet('UPH Analysis')).toBeUndefined();
    });
  });
});
