import type { AdminFirestoreLike } from './serverSecurityAudit.ts';

// ============================================================================
// Scoped, Invalidatable Server Cache & Performance Timing Helper
// ============================================================================
// CRITICAL: All cache buckets are strictly scoped per Firestore `db` instance via
// WeakMap so isolated test doubles (InMemoryFirestore) never leak state across
// test cases while production Express / Vercel containers reuse warm config.
//
// SECURITY INVARIANT:
// - NEVER cache employee active status, QR tokens, attendance records,
//   user account lock/revocation state, or passwords.
// - Cache ONLY low-churn role/config metadata with short TTLs + explicit
//   write-path invalidation.
// ============================================================================

interface CachedDocSnapshotLike {
  exists: boolean;
  data: Record<string, any> | undefined;
  expiresAt: number;
}

interface CachedListEntry<T> {
  value: T;
  expiresAt: number;
}

interface CachedUidRolePointer {
  roleDocId: string;
  lastRole: string;
  expiresAt: number;
}

interface DbCacheStore {
  shifts?: CachedListEntry<any[]>;
  shiftsInFlight?: Promise<any[]>;
  rawShifts?: CachedListEntry<any[]>;
  rawShiftsInFlight?: Promise<any[]>;
  floors?: CachedListEntry<any[]>;
  floorsInFlight?: Promise<any[]>;
  sections?: CachedListEntry<any[]>;
  sectionsInFlight?: Promise<any[]>;
  departments?: CachedListEntry<any[]>;
  departmentsInFlight?: Promise<any[]>;
  holidays?: CachedListEntry<any[]>;
  holidaysInFlight?: Promise<any[]>;
  leaves?: CachedListEntry<any[]>;
  leavesInFlight?: Promise<any[]>;
  systemSettings?: CachedDocSnapshotLike;
  systemSettingsInFlight?: Promise<Record<string, any>>;
  roleDefs: Map<string, CachedDocSnapshotLike>;
  roleDefsInFlight: Map<string, Promise<CachedDocSnapshotLike>>;
  rolePerms: Map<string, CachedDocSnapshotLike>;
  rolePermsInFlight: Map<string, Promise<CachedDocSnapshotLike>>;
  uidRolePointers: Map<string, CachedUidRolePointer>;
  inFlightRequests: Map<string, Promise<any>>;
  recentIdempotentResponses: Map<string, { value: any; expiresAt: number }>;
}

const dbCacheWeakMap = new WeakMap<object, DbCacheStore>();

function getStore(db: AdminFirestoreLike): DbCacheStore {
  let store = dbCacheWeakMap.get(db as object);
  if (!store) {
    store = {
      roleDefs: new Map(),
      roleDefsInFlight: new Map(),
      rolePerms: new Map(),
      rolePermsInFlight: new Map(),
      uidRolePointers: new Map(),
      inFlightRequests: new Map(),
      recentIdempotentResponses: new Map(),
    };
    dbCacheWeakMap.set(db as object, store);
  }
  return store;
}

// Low-churn metadata TTLs (all invalidated immediately on write paths;
// employee status, QR tokens, attendance state, and user_roles/user_permissions are NEVER cached).
const CONFIG_TTL_MS = 120_000;
const ROLE_TTL_MS = 60_000;
const UID_POINTER_TTL_MS = 300_000;

/**
 * Non-authoritative structural routing hint (uid -> roleDocId) only.
 * Callers MUST STILL read `user_roles/{roleDocId}` live from Firestore to verify
 * active status, lock state, session revocation, and UID ownership on every request.
 */
export function getCachedUidRolePointer(
  db: AdminFirestoreLike,
  uid: string
): { roleDocId: string; lastRole: string } | null {
  const cleanUid = String(uid || '').trim();
  if (!cleanUid) return null;
  const store = getStore(db);
  const entry = store.uidRolePointers.get(cleanUid);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    store.uidRolePointers.delete(cleanUid);
    return null;
  }
  return { roleDocId: entry.roleDocId, lastRole: entry.lastRole };
}

export function setCachedUidRolePointer(
  db: AdminFirestoreLike,
  uid: string,
  roleDocId: string,
  lastRole: string
): void {
  const cleanUid = String(uid || '').trim();
  const cleanDocId = String(roleDocId || '').trim();
  if (!cleanUid || !cleanDocId) return;
  const store = getStore(db);
  if (store.uidRolePointers.size > 500) {
    const now = Date.now();
    for (const [k, v] of store.uidRolePointers.entries()) {
      if (v.expiresAt <= now) store.uidRolePointers.delete(k);
    }
  }
  store.uidRolePointers.set(cleanUid, {
    roleDocId: cleanDocId,
    lastRole: String(lastRole || '').trim().toLowerCase(),
    expiresAt: Date.now() + UID_POINTER_TTL_MS,
  });
}

export function invalidateUidRolePointer(db: AdminFirestoreLike, uid?: string): void {
  const store = getStore(db);
  if (uid) {
    store.uidRolePointers.delete(String(uid).trim());
  } else {
    store.uidRolePointers.clear();
  }
}

export async function getCachedShifts(
  db: AdminFirestoreLike,
  defaultShifts: any[]
): Promise<{ shifts: any[]; cacheHit: boolean }> {
  const store = getStore(db);
  const now = Date.now();
  if (store.shifts && store.shifts.expiresAt > now) {
    return { shifts: store.shifts.value, cacheHit: true };
  }
  if (!store.shiftsInFlight) {
    store.shiftsInFlight = db
      .collection('shifts')
      .get()
      .then((snap) => {
        const list = snap.empty ? defaultShifts : snap.docs.map((d) => d.data()!);
        store.shifts = { value: list, expiresAt: Date.now() + CONFIG_TTL_MS };
        return list;
      })
      .finally(() => {
        store.shiftsInFlight = undefined;
      });
  }
  const shifts = await store.shiftsInFlight;
  return { shifts, cacheHit: false };
}

export async function getCachedSystemSettings(
  db: AdminFirestoreLike,
  defaultSettings: Record<string, any> = {}
): Promise<{ exists: boolean; data: Record<string, any>; cacheHit: boolean }> {
  const store = getStore(db);
  const now = Date.now();
  if (store.systemSettings && store.systemSettings.expiresAt > now) {
    return {
      exists: store.systemSettings.exists,
      data: store.systemSettings.data || defaultSettings,
      cacheHit: true,
    };
  }
  if (!store.systemSettingsInFlight) {
    store.systemSettingsInFlight = db
      .collection('system_settings')
      .doc('global')
      .get()
      .then((snap) => {
        const exists = snap.exists;
        const data = exists ? snap.data() || defaultSettings : defaultSettings;
        store.systemSettings = {
          exists,
          data,
          expiresAt: Date.now() + CONFIG_TTL_MS,
        };
        return data;
      })
      .finally(() => {
        store.systemSettingsInFlight = undefined;
      });
  }
  const data = await store.systemSettingsInFlight;
  return {
    exists: store.systemSettings?.exists ?? true,
    data,
    cacheHit: false,
  };
}

export async function getCachedFloors(
  db: AdminFirestoreLike
): Promise<{ floors: any[]; cacheHit: boolean }> {
  const store = getStore(db);
  const now = Date.now();
  if (store.floors && store.floors.expiresAt > now) {
    return { floors: store.floors.value, cacheHit: true };
  }
  if (!store.floorsInFlight) {
    store.floorsInFlight = db
      .collection('floors')
      .get()
      .then((snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() || {}) }))
          .sort((a: any, b: any) => (Number(a.order) || 0) - (Number(b.order) || 0));
        store.floors = { value: list, expiresAt: Date.now() + CONFIG_TTL_MS };
        return list;
      })
      .finally(() => {
        store.floorsInFlight = undefined;
      });
  }
  const floors = await store.floorsInFlight;
  return { floors, cacheHit: false };
}

export async function getCachedSections(
  db: AdminFirestoreLike
): Promise<{ sections: any[]; cacheHit: boolean }> {
  const store = getStore(db);
  const now = Date.now();
  if (store.sections && store.sections.expiresAt > now) {
    return { sections: store.sections.value, cacheHit: true };
  }
  if (!store.sectionsInFlight) {
    store.sectionsInFlight = db
      .collection('sections')
      .get()
      .then((snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
        store.sections = { value: list, expiresAt: Date.now() + CONFIG_TTL_MS };
        return list;
      })
      .finally(() => {
        store.sectionsInFlight = undefined;
      });
  }
  const sections = await store.sectionsInFlight;
  return { sections, cacheHit: false };
}

export async function getCachedDepartments(
  db: AdminFirestoreLike
): Promise<{ departments: any[]; cacheHit: boolean }> {
  const store = getStore(db);
  const now = Date.now();
  if (store.departments && store.departments.expiresAt > now) {
    return { departments: store.departments.value, cacheHit: true };
  }
  if (!store.departmentsInFlight) {
    store.departmentsInFlight = db
      .collection('departments')
      .get()
      .then((snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
        store.departments = { value: list, expiresAt: Date.now() + CONFIG_TTL_MS };
        return list;
      })
      .finally(() => {
        store.departmentsInFlight = undefined;
      });
  }
  const departments = await store.departmentsInFlight;
  return { departments, cacheHit: false };
}

export async function getCachedRawShifts(
  db: AdminFirestoreLike
): Promise<{ shifts: any[]; cacheHit: boolean }> {
  const store = getStore(db);
  const now = Date.now();
  if (store.rawShifts && store.rawShifts.expiresAt > now) {
    return { shifts: store.rawShifts.value, cacheHit: true };
  }
  if (!store.rawShiftsInFlight) {
    store.rawShiftsInFlight = db
      .collection('shifts')
      .get()
      .then((snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
        store.rawShifts = { value: list, expiresAt: Date.now() + CONFIG_TTL_MS };
        return list;
      })
      .finally(() => {
        store.rawShiftsInFlight = undefined;
      });
  }
  const shifts = await store.rawShiftsInFlight;
  return { shifts, cacheHit: false };
}

export async function getCachedHolidays(
  db: AdminFirestoreLike
): Promise<{ holidays: any[]; cacheHit: boolean }> {
  const store = getStore(db);
  const now = Date.now();
  if (store.holidays && store.holidays.expiresAt > now) {
    return { holidays: store.holidays.value, cacheHit: true };
  }
  if (!store.holidaysInFlight) {
    store.holidaysInFlight = db
      .collection('holidays')
      .get()
      .then((snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
        store.holidays = { value: list, expiresAt: Date.now() + ROLE_TTL_MS };
        return list;
      })
      .catch(() => [])
      .finally(() => {
        store.holidaysInFlight = undefined;
      });
  }
  const holidays = await store.holidaysInFlight;
  return { holidays, cacheHit: false };
}

export async function getCachedLeaves(
  db: AdminFirestoreLike
): Promise<{ leaves: any[]; cacheHit: boolean }> {
  const store = getStore(db);
  const now = Date.now();
  if (store.leaves && store.leaves.expiresAt > now) {
    return { leaves: store.leaves.value, cacheHit: true };
  }
  if (!store.leavesInFlight) {
    store.leavesInFlight = db
      .collection('leaves')
      .get()
      .then((snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
        store.leaves = { value: list, expiresAt: Date.now() + ROLE_TTL_MS };
        return list;
      })
      .catch(() => [])
      .finally(() => {
        store.leavesInFlight = undefined;
      });
  }
  const leaves = await store.leavesInFlight;
  return { leaves, cacheHit: false };
}

export async function getCachedRoleDefDoc(
  db: AdminFirestoreLike,
  roleId: string
): Promise<{ exists: boolean; data: Record<string, any> | undefined; cacheHit: boolean }> {
  const cleanRole = String(roleId || '').trim().toLowerCase();
  if (!cleanRole) return { exists: false, data: undefined, cacheHit: false };

  const store = getStore(db);
  const now = Date.now();
  const cached = store.roleDefs.get(cleanRole);
  if (cached && cached.expiresAt > now) {
    return { exists: cached.exists, data: cached.data, cacheHit: true };
  }

  let inFlight = store.roleDefsInFlight.get(cleanRole);
  if (!inFlight) {
    inFlight = db
      .collection('roles')
      .doc(cleanRole)
      .get()
      .then((snap) => {
        const entry: CachedDocSnapshotLike = {
          exists: snap.exists,
          data: snap.exists ? snap.data() || {} : undefined,
          expiresAt: Date.now() + ROLE_TTL_MS,
        };
        store.roleDefs.set(cleanRole, entry);
        return entry;
      })
      .finally(() => {
        store.roleDefsInFlight.delete(cleanRole);
      });
    store.roleDefsInFlight.set(cleanRole, inFlight);
  }

  const entry = await inFlight;
  return { exists: entry.exists, data: entry.data, cacheHit: false };
}

export async function getCachedRolePermissionsDoc(
  db: AdminFirestoreLike,
  roleId: string
): Promise<{ exists: boolean; data: Record<string, any> | undefined; cacheHit: boolean }> {
  const cleanRole = String(roleId || '').trim().toLowerCase();
  if (!cleanRole) return { exists: false, data: undefined, cacheHit: false };

  const store = getStore(db);
  const now = Date.now();
  const cached = store.rolePerms.get(cleanRole);
  if (cached && cached.expiresAt > now) {
    return { exists: cached.exists, data: cached.data, cacheHit: true };
  }

  let inFlight = store.rolePermsInFlight.get(cleanRole);
  if (!inFlight) {
    inFlight = db
      .collection('role_permissions')
      .doc(cleanRole)
      .get()
      .then((snap) => {
        const entry: CachedDocSnapshotLike = {
          exists: snap.exists,
          data: snap.exists ? snap.data() || {} : undefined,
          expiresAt: Date.now() + ROLE_TTL_MS,
        };
        store.rolePerms.set(cleanRole, entry);
        return entry;
      })
      .finally(() => {
        store.rolePermsInFlight.delete(cleanRole);
      });
    store.rolePermsInFlight.set(cleanRole, inFlight);
  }

  const entry = await inFlight;
  return { exists: entry.exists, data: entry.data, cacheHit: false };
}

export function invalidateRoleCaches(db: AdminFirestoreLike, roleId?: string): void {
  const store = getStore(db);
  if (roleId) {
    const clean = String(roleId).trim().toLowerCase();
    store.roleDefs.delete(clean);
    store.rolePerms.delete(clean);
  } else {
    store.roleDefs.clear();
    store.rolePerms.clear();
    store.uidRolePointers.clear();
  }
}

export function invalidateConfigCaches(db: AdminFirestoreLike): void {
  const store = getStore(db);
  store.shifts = undefined;
  store.rawShifts = undefined;
  store.floors = undefined;
  store.sections = undefined;
  store.departments = undefined;
  store.holidays = undefined;
  store.leaves = undefined;
  store.systemSettings = undefined;
}

/**
 * Deduplicates accidental double-submits sharing the exact same clientRequestId
 * while in-flight (and within a 1.5s replay guard), without interfering with
 * distinct requests or server-side 409/429 duplicate/bounce enforcement.
 */
export async function runWithOptionalClientRequestDedup<T>(
  db: AdminFirestoreLike,
  dedupKey: string | null | undefined,
  task: () => Promise<T>
): Promise<T> {
  if (!dedupKey) {
    return task();
  }
  const store = getStore(db);
  const now = Date.now();
  const recent = store.recentIdempotentResponses.get(dedupKey);
  if (recent && recent.expiresAt > now) {
    return recent.value as T;
  }
  const existing = store.inFlightRequests.get(dedupKey);
  if (existing) {
    return (await existing) as T;
  }

  const promise = task()
    .then((result) => {
      if (store.recentIdempotentResponses.size > 200) {
        const cutoff = Date.now();
        for (const [k, v] of store.recentIdempotentResponses.entries()) {
          if (v.expiresAt <= cutoff) store.recentIdempotentResponses.delete(k);
        }
      }
      store.recentIdempotentResponses.set(dedupKey, {
        value: result,
        expiresAt: Date.now() + 1500,
      });
      return result;
    })
    .finally(() => {
      store.inFlightRequests.delete(dedupKey);
    });

  store.inFlightRequests.set(dedupKey, promise);
  return promise;
}

// ============================================================================
// Non-Sensitive Pipeline Performance Instrumentation
// ============================================================================
export interface AttendancePerfMetrics {
  qrParseMs?: number;
  tokenVerifyMs?: number;
  callerLookupMs?: number;
  authMs: number;
  permissionMs: number;
  employeeLookupMs?: number;
  attendanceLookupMs?: number;
  configLookupMs?: number;
  lookupAndQueryMs: number;
  tokenValidationMs?: number;
  txMs: number;
  firestoreOpMs?: number;
  auditMs?: number;
  totalServerMs: number;
  firestoreReads?: number;
  firestoreWrites?: number;
  parallelPrefetchUsed?: boolean;
  cacheHitRolePerms?: boolean;
  cacheHitConfig?: boolean;
  cacheHitUidRoute?: boolean;
}

export function roundMs(val: number): number {
  return Math.round(val * 10) / 10;
}

export function emitNonSensitivePerfLog(
  operation: string,
  metrics: Record<string, number | boolean | string>
): void {
  if (process.env.VITEST) return;
  if (process.env.PERF_LOG === '1' || Number(metrics.totalServerMs || 0) > 1000) {
    // Only non-sensitive numeric timings and operation name — zero tokens, secrets, or PII.
    console.info(`[PERF] ${operation}`, JSON.stringify(metrics));
  }
}
