import request from 'supertest';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createApp } from '../server.ts';
import {
  AdminFirestoreLike,
  AdminAuthLike,
  AdminCollectionRefLike,
  AdminDocRefLike,
  AdminQueryLike,
} from '../serverSecurityAudit.ts';
import {
  InMemoryAdminAuth,
  InMemoryFirestore,
  TEST_CANONICAL_ACCOUNTS,
  seedIsolatedTestEnvironment,
} from './helpers/inMemoryAdmin.ts';
import { apiUrlForPreviewAwareFetch, resolveApiUrl } from '../src/config/api';

function delay(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

function wrapDbWithCountersAndLatency(
  inner: InMemoryFirestore,
  latencies: { readMs: number; queryMs: number; txMs: number }
): {
  db: AdminFirestoreLike;
  counts: { reads: number; queries: number; writes: number; txs: number; byCollection: Record<string, number> };
  resetCounts: () => void;
} {
  const counts = {
    reads: 0,
    queries: 0,
    writes: 0,
    txs: 0,
    byCollection: {} as Record<string, number>,
  };

  const bumpCol = (colName: string) => {
    counts.byCollection[colName] = (counts.byCollection[colName] || 0) + 1;
  };

  const wrapDocRef = (colName: string, ref: AdminDocRefLike): AdminDocRefLike => ({
    id: ref.id,
    get: async () => {
      counts.reads++;
      bumpCol(colName);
      await delay(latencies.readMs);
      return ref.get();
    },
    set: async (data, opts) => {
      counts.writes++;
      await delay(latencies.readMs);
      return ref.set(data, opts);
    },
    update: async (data) => {
      counts.writes++;
      await delay(latencies.readMs);
      return ref.update(data);
    },
    delete: async () => {
      counts.writes++;
      await delay(latencies.readMs);
      return ref.delete();
    },
  });

  const wrapQuery = (colName: string, q: AdminQueryLike): AdminQueryLike => ({
    where: (f, op, v) => wrapQuery(colName, q.where(f, op, v)),
    orderBy: (f, dir) => wrapQuery(colName, q.orderBy ? q.orderBy(f, dir) : q),
    limit: (n) => wrapQuery(colName, q.limit ? q.limit(n) : q),
    get: async () => {
      counts.queries++;
      bumpCol(colName);
      await delay(latencies.queryMs);
      return q.get();
    },
  });

  const db: AdminFirestoreLike = {
    collection: (path: string): AdminCollectionRefLike => {
      const col = inner.collection(path);
      const wrappedQ = wrapQuery(path, col);
      return {
        ...wrappedQ,
        doc: (id: string) => wrapDocRef(path, col.doc(id)),
      };
    },
    runTransaction: async <T>(fn: (tx: any) => Promise<T>): Promise<T> => {
      counts.txs++;
      await delay(latencies.txMs);
      return inner.runTransaction(fn);
    },
  };

  return {
    db,
    counts,
    resetCounts: () => {
      counts.reads = 0;
      counts.queries = 0;
      counts.writes = 0;
      counts.txs = 0;
      counts.byCollection = {};
    },
  };
}

function wrapAuthWithCounter(inner: InMemoryAdminAuth, verifyMs: number) {
  let verifyCalls = 0;
  let lastCheckRevoked: boolean | undefined;

  const auth: AdminAuthLike = {
    verifyIdToken: async (token, checkRevoked) => {
      verifyCalls++;
      lastCheckRevoked = checkRevoked;
      await delay(verifyMs);
      return inner.verifyIdToken(token, checkRevoked);
    },
    getUser: (uid) => inner.getUser(uid),
    getUserByEmail: (email) => inner.getUserByEmail(email),
    createUser: (props) => inner.createUser(props),
    updateUser: (uid, props) => inner.updateUser(uid, props),
    deleteUser: (uid) => inner.deleteUser(uid),
    revokeRefreshTokens: (uid) => inner.revokeRefreshTokens(uid),
    listUsers: (max) => inner.listUsers(max),
  };

  return {
    auth,
    getVerifyCalls: () => verifyCalls,
    getLastCheckRevoked: () => lastCheckRevoked,
    resetVerifyCalls: () => {
      verifyCalls = 0;
    },
  };
}

describe('Website Data Loading & Performance Root Cause Fixes (Isolated Verification)', () => {
  let rawDb: InMemoryFirestore;
  let rawAuth: InMemoryAdminAuth;

  beforeEach(async () => {
    rawDb = new InMemoryFirestore();
    rawAuth = new InMemoryAdminAuth();
    await seedIsolatedTestEnvironment(rawDb, rawAuth);

    await rawDb.collection('floors').doc('line_mi_01').set({
      id: 'line_mi_01',
      name: 'MI-01',
      code: 'MI-01',
      order: 1,
      status: 'Active',
      legacyCreatedBy: 'plant-setup-2025',
    });
    await rawDb.collection('sections').doc('sec_mi').set({
      id: 'sec_mi',
      name: 'MI',
      code: 'MI',
      floorId: 'line_mi_01',
      status: 'Active',
    });
    await rawDb.collection('departments').doc('dept_prod').set({
      id: 'dept_prod',
      name: 'Production',
      code: 'PROD',
      status: 'Active',
    });
    await rawDb.collection('shifts').doc('DAY').set({
      id: 'DAY',
      name: 'DAY SHIFT',
      startTime: '09:00',
      endTime: '17:30',
      scheduledDurationMinutes: 510,
      punchInWindowStart: '06:00',
      punchInWindowEnd: '18:00',
      isOvernight: false,
      gracePeriodMinutes: 15,
      status: 'Active',
    });
    await rawDb.collection('system_settings').doc('global').set({
      id: 'global',
      companyName: 'NARID PLANT A',
      websiteName: 'Narid ATDC Tracker',
      timezone: 'Asia/Kolkata',
      lateGraceMinutes: 15,
      scheduledDurationMinutes: 510,
      overtimeThresholdMinutes: 510,
    });
    await rawDb.collection('holidays').doc('2026-01-26').set({
      id: '2026-01-26',
      date: '2026-01-26',
      name: 'Republic Day',
      status: 'Active',
    });
    await rawDb.collection('leaves').doc('lv_001').set({
      id: 'lv_001',
      employeeId: 'EMP001',
      startDate: '2026-04-02',
      endDate: '2026-04-02',
      status: 'Approved',
      leaveType: 'Casual Leave',
    });
    await rawDb.collection('employees').doc('EMP001').set({
      id: 'EMP001',
      employeeId: 'EMP001',
      employeeName: 'RAHUL SHARMA',
      employeeType: 'Permanent',
      section: 'MI',
      department: 'Production',
      floor: 'MI-01',
      designation: 'Operator',
      employeeStatus: 'Active',
      qrCodeToken: 'QR_TOKEN_EMP001_SECRET',
      joiningDate: '2025-01-01',
    });
    await rawDb.collection('role_permissions').doc('admin').set({
      roleId: 'admin',
      roleName: 'Admin',
      modulePermissions: {
        dashboard: { view: true, add: false, edit: false, delete: false },
        scanner: { view: true, add: true, edit: true, delete: false },
        'attendance.qr.scan': { view: true, add: true, edit: false, delete: false },
        'attendance.manual.entry': { view: true, add: true, edit: false, delete: false },
        history: { view: true, add: false, edit: true, delete: false },
        floors: { view: true, add: true, edit: true, delete: true },
        sections: { view: true, add: true, edit: true, delete: true },
        departments: { view: true, add: true, edit: true, delete: true },
        shifts: { view: true, add: true, edit: true, delete: true },
      },
      updatedAt: new Date().toISOString(),
      updatedBy: 'superadmin',
    });
  });

  it('1. GET /api/masters/all caches master collections on warm reads (0 master reads) and invalidates immediately on save & bulk-status', async () => {
    const wrapped = wrapDbWithCountersAndLatency(rawDb, { readMs: 15, queryMs: 20, txMs: 25 });
    const { app } = createApp({
      db: wrapped.db,
      auth: rawAuth,
      projectId: 'narid-atdc-tracker',
      databaseId: 'ai-studio-manpowertracker-9b87a863-5c0d-4126-accb-7a3be802b10b',
      credentialMode: 'ADC',
      disableBackgroundBoot: true,
    });
    const token = rawAuth.issueToken(TEST_CANONICAL_ACCOUNTS.superadmin.uid);

    // Cold read
    wrapped.resetCounts();
    const coldStart = performance.now();
    const res1 = await request(app)
      .get('/api/masters/all')
      .set('Authorization', `Bearer ${token}`);
    const coldMs = performance.now() - coldStart;

    expect(res1.status).toBe(200);
    expect(res1.body.success).toBe(true);
    expect(res1.body.floors).toHaveLength(1);
    expect(res1.body.sections).toHaveLength(1);
    expect(res1.body.departments).toHaveLength(1);
    expect(res1.body.shifts).toHaveLength(2);
    expect(res1.body.settings?.companyName).toBe('NARID PLANT A');

    // Warm read — MUST perform 0 Firestore reads on floors/sections/departments/shifts/system_settings
    wrapped.resetCounts();
    const warmStart = performance.now();
    const res2 = await request(app)
      .get('/api/masters/all')
      .set('Authorization', `Bearer ${token}`);
    const warmMs = performance.now() - warmStart;

    expect(res2.status).toBe(200);
    expect(wrapped.counts.byCollection['floors'] || 0).toBe(0);
    expect(wrapped.counts.byCollection['sections'] || 0).toBe(0);
    expect(wrapped.counts.byCollection['departments'] || 0).toBe(0);
    expect(wrapped.counts.byCollection['shifts'] || 0).toBe(0);
    expect(wrapped.counts.byCollection['system_settings'] || 0).toBe(0);
    expect(warmMs).toBeLessThan(coldMs);

    // Write new floor -> cache MUST invalidate immediately
    const saveRes = await request(app)
      .post('/api/masters/floors')
      .set('Authorization', `Bearer ${token}`)
      .send({ id: 'line_mi_02', name: 'MI-02', code: 'MI-02', order: 2, status: 'Active' });
    expect(saveRes.status).toBe(200);

    const resAfterSave = await request(app)
      .get('/api/masters/all')
      .set('Authorization', `Bearer ${token}`);
    expect(resAfterSave.status).toBe(200);
    expect(resAfterSave.body.floors).toHaveLength(2);

    // Bulk status update on floors -> cache MUST invalidate immediately (previously only invalidated shifts)
    const bulkRes = await request(app)
      .post('/api/masters/bulk-status')
      .set('Authorization', `Bearer ${token}`)
      .send({ resource: 'floors', ids: ['line_mi_02'], status: 'Inactive', confirmed: true });
    expect(bulkRes.status).toBe(200);

    const resAfterBulk = await request(app)
      .get('/api/masters/all')
      .set('Authorization', `Bearer ${token}`);
    expect(resAfterBulk.status).toBe(200);
    const updatedLine = resAfterBulk.body.floors.find((f: any) => f.id === 'line_mi_02');
    expect(updatedLine?.status).toBe('Inactive');
  });

  it('2. Master upsert preserves existing legacy document fields via { merge: true }', async () => {
    const { app } = createApp({
      db: rawDb,
      auth: rawAuth,
      projectId: 'narid-atdc-tracker',
      databaseId: 'ai-studio-manpowertracker-9b87a863-5c0d-4126-accb-7a3be802b10b',
      credentialMode: 'ADC',
      disableBackgroundBoot: true,
    });
    const token = rawAuth.issueToken(TEST_CANONICAL_ACCOUNTS.superadmin.uid);

    const res = await request(app)
      .post('/api/masters/floors')
      .set('Authorization', `Bearer ${token}`)
      .send({ id: 'line_mi_01', name: 'MI-01', code: 'MI-01', order: 1, status: 'Active' });
    expect(res.status).toBe(200);

    const stored = await rawDb.collection('floors').doc('line_mi_01').get();
    expect(stored.data()?.legacyCreatedBy).toBe('plant-setup-2025');
  });

  it('3. verifyIdTokenCoalesced shares 1 live verifyIdToken(token, true) across concurrent boot calls and NEVER caches sequentially (0 ms TTL)', async () => {
    const wrappedAuth = wrapAuthWithCounter(rawAuth, 30);
    const { app } = createApp({
      db: rawDb,
      auth: wrappedAuth.auth,
      projectId: 'narid-atdc-tracker',
      databaseId: 'ai-studio-manpowertracker-9b87a863-5c0d-4126-accb-7a3be802b10b',
      credentialMode: 'ADC',
      disableBackgroundBoot: true,
    });
    const token = rawAuth.issueToken(TEST_CANONICAL_ACCOUNTS.superadmin.uid);

    // 4 simultaneous concurrent requests with the identical token
    wrappedAuth.resetVerifyCalls();
    const responses = await Promise.all([
      request(app).get('/api/masters/all').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/employees').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/masters/floors').set('Authorization', `Bearer ${token}`),
      request(app).get('/api/masters/shifts').set('Authorization', `Bearer ${token}`),
    ]);
    for (const r of responses) {
      expect(r.status).toBe(200);
    }
    expect(wrappedAuth.getVerifyCalls()).toBe(1);
    expect(wrappedAuth.getLastCheckRevoked()).toBe(true);

    // Sequential request immediately afterwards MUST call verifyIdToken(token, true) fresh (0 ms TTL)
    const seqRes = await request(app)
      .get('/api/masters/all')
      .set('Authorization', `Bearer ${token}`);
    expect(seqRes.status).toBe(200);
    expect(wrappedAuth.getVerifyCalls()).toBe(2);
    expect(wrappedAuth.getLastCheckRevoked()).toBe(true);
  });

  it('4. Attendance History caches holidays & leaves reads and returns accurate overview + calendar data', async () => {
    await rawDb.collection('attendance').doc('EMP001_2026-04-06_DAY').set({
      id: 'EMP001_2026-04-06_DAY',
      employeeId: 'EMP001',
      employeeName: 'RAHUL SHARMA',
      employeeType: 'Permanent',
      section: 'MI',
      department: 'Production',
      floor: 'MI-01',
      shiftId: 'DAY',
      shiftName: 'DAY SHIFT',
      shiftDate: '2026-04-06',
      punchInTime: '2026-04-06T09:05:00+05:30',
      punchOutTime: '2026-04-06T17:35:00+05:30',
      status: 'PRESENT',
      lateMinutes: 0,
      workingMinutes: 510,
      overtimeMinutes: 0,
    });

    const wrapped = wrapDbWithCountersAndLatency(rawDb, { readMs: 10, queryMs: 15, txMs: 20 });
    const { app } = createApp({
      db: wrapped.db,
      auth: rawAuth,
      projectId: 'narid-atdc-tracker',
      databaseId: 'ai-studio-manpowertracker-9b87a863-5c0d-4126-accb-7a3be802b10b',
      credentialMode: 'ADC',
      disableBackgroundBoot: true,
    });
    const token = rawAuth.issueToken(TEST_CANONICAL_ACCOUNTS.admin.uid);

    // First overview call warms holidays & leaves caches
    const ov1 = await request(app)
      .get('/api/attendance-history/overview?date=2026-04-06')
      .set('Authorization', `Bearer ${token}`);
    expect(ov1.status).toBe(200);
    expect(ov1.body.success).toBe(true);
    expect(ov1.body.kpis.totalActiveEmployees).toBe(1);
    expect(ov1.body.kpis.presentToday).toBe(1);

    // Second overview + calendar calls reuse cached holidays & leaves (0 extra reads on holidays/leaves)
    wrapped.resetCounts();
    const ov2 = await request(app)
      .get('/api/attendance-history/overview?date=2026-04-06')
      .set('Authorization', `Bearer ${token}`);
    expect(ov2.status).toBe(200);
    expect(wrapped.counts.byCollection['holidays'] || 0).toBe(0);
    expect(wrapped.counts.byCollection['leaves'] || 0).toBe(0);

    wrapped.resetCounts();
    const cal = await request(app)
      .get('/api/attendance-history/employee/EMP001/calendar?year=2026&month=4')
      .set('Authorization', `Bearer ${token}`);
    expect(cal.status).toBe(200);
    expect(cal.body.success).toBe(true);
    expect(cal.body.employee?.employeeId).toBe('EMP001');
    expect(wrapped.counts.byCollection['holidays'] || 0).toBe(0);
    expect(wrapped.counts.byCollection['leaves'] || 0).toBe(0);
  });

  it('5. QR Attendance Punch-In, duplicate-IN protection (409), Punch-Out, and re-entry preserve business rules & bounded warm Firestore reads', async () => {
    const wrapped = wrapDbWithCountersAndLatency(rawDb, { readMs: 20, queryMs: 25, txMs: 30 });
    const { app } = createApp({
      db: wrapped.db,
      auth: rawAuth,
      projectId: 'narid-atdc-tracker',
      databaseId: 'ai-studio-manpowertracker-9b87a863-5c0d-4126-accb-7a3be802b10b',
      credentialMode: 'ADC',
      disableBackgroundBoot: true,
    });
    const token = rawAuth.issueToken(TEST_CANONICAL_ACCOUNTS.admin.uid);

    // Warm shift/settings cache via first scan
    const punchIn = await request(app)
      .post('/api/attendance/scan')
      .set('Authorization', `Bearer ${token}`)
      .send({
        rawPayload: JSON.stringify({ employeeId: 'EMP001', token: 'QR_TOKEN_EMP001_SECRET' }),
        scannerType: 'IN',
        customScanTime: '2026-05-12T09:05:00+05:30',
        clientRequestId: 'req-in-1',
      });
    expect(punchIn.status).toBe(200);
    expect(punchIn.body.action).toBe('PUNCH_IN');
    expect(punchIn.body.perf).toBeDefined();
    // F-01 check: raw QR token must NEVER appear in attendance response
    expect(JSON.stringify(punchIn.body)).not.toContain('QR_TOKEN_EMP001_SECRET');

    // Duplicate IN must be rejected with 409
    const dupIn = await request(app)
      .post('/api/attendance/scan')
      .set('Authorization', `Bearer ${token}`)
      .send({
        rawPayload: JSON.stringify({ employeeId: 'EMP001', token: 'QR_TOKEN_EMP001_SECRET' }),
        scannerType: 'IN',
        customScanTime: '2026-05-12T09:10:00+05:30',
        clientRequestId: 'req-in-dup',
      });
    expect(dupIn.status).toBe(409);

    // Warm Punch-Out (shifts & system_settings are warm in cache)
    wrapped.resetCounts();
    const punchOut = await request(app)
      .post('/api/attendance/scan')
      .set('Authorization', `Bearer ${token}`)
      .send({
        rawPayload: JSON.stringify({ employeeId: 'EMP001', token: 'QR_TOKEN_EMP001_SECRET' }),
        scannerType: 'OUT',
        customScanTime: '2026-05-12T18:05:00+05:30',
        clientRequestId: 'req-out-1',
      });
    expect(punchOut.status).toBe(200);
    expect(punchOut.body.action).toBe('PUNCH_OUT');
    expect(punchOut.body.attendance?.totalDutyMinutes).toBe(540);
    expect(punchOut.body.attendance?.overtimeMinutes).toBe(35);
    expect(wrapped.counts.byCollection['shifts'] || 0).toBe(0);
    expect(wrapped.counts.byCollection['system_settings'] || 0).toBe(0);
    expect(JSON.stringify(punchOut.body)).not.toContain('QR_TOKEN_EMP001_SECRET');
  });

  it('6. apiUrlForPreviewAwareFetch routes AI Studio Preview hosts to same-origin /api/* while preserving Production resolveApiUrl behavior', () => {
    const previewUrl = apiUrlForPreviewAwareFetch(
      '/api/network/ping',
      'https://narid-atdc-tracker.vercel.app',
      'ais-dev-ffrnx5p5324ee4aajyzxbj-356936239657.asia-southeast1.run.app'
    );
    expect(previewUrl).toBe('/api/network/ping');

    const prodUrl = apiUrlForPreviewAwareFetch(
      '/api/network/ping',
      'https://narid-atdc-tracker.vercel.app',
      'narid-atdc-tracker.vercel.app'
    );
    expect(prodUrl).toBe('https://narid-atdc-tracker.vercel.app/api/network/ping');

    // Legacy resolveApiUrl contract stays unchanged
    const legacy = resolveApiUrl(
      '/api/network/ping',
      'https://narid-atdc-tracker.vercel.app',
      'ais-dev-ffrnx5p5324ee4aajyzxbj-356936239657.asia-southeast1.run.app'
    );
    expect(legacy).toBe('https://narid-atdc-tracker.vercel.app/api/network/ping');
  });

  it('7. masterService never substitutes fake DEFAULT_* arrays when backend returns errors or empty collections', async () => {
    const originalFetch = globalThis.fetch;
    try {
      // Mock Firebase auth currentUser indirectly via module import + global fetch returning HTTP 500
      vi.resetModules();
      vi.doMock('../src/services/auditService', () => ({
        getAuthHeaders: async () => ({ Authorization: 'Bearer fake-token', 'Content-Type': 'application/json' }),
        sendServerAuditEvent: async () => {},
        fetchAuditLogs: async () => ({ logs: [] }),
      }));

      const masterSvc = await import('../src/services/masterService');

      globalThis.fetch = (async () =>
        new Response(JSON.stringify({ success: false, error: 'Database unavailable' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        })) as any;

      await expect(masterSvc.getAllMasters()).rejects.toThrow();
      await expect(masterSvc.getFloors()).rejects.toThrow();
      await expect(masterSvc.getShifts()).rejects.toThrow();
      await expect(masterSvc.getSystemSettings()).rejects.toThrow();

      // Empty backend arrays MUST remain empty (never silently replaced by DEFAULT_FLOORS/DEFAULT_SHIFTS)
      globalThis.fetch = (async () =>
        new Response(
          JSON.stringify({
            success: true,
            floors: [],
            sections: [],
            departments: [],
            shifts: [],
            settings: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )) as any;

      const emptyAll = await masterSvc.getAllMasters();
      expect(emptyAll.floors).toEqual([]);
      expect(emptyAll.sections).toEqual([]);
      expect(emptyAll.departments).toEqual([]);
      expect(emptyAll.shifts).toEqual([]);
      expect(emptyAll.settings).toBeNull();

      const emptyFloors = await masterSvc.getFloors();
      expect(emptyFloors).toEqual([]);
    } finally {
      globalThis.fetch = originalFetch;
      vi.doUnmock('../src/services/auditService');
    }
  });
});
