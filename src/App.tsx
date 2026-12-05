import React, { useState, useEffect, useCallback, useMemo, useRef, Suspense } from 'react';
import { onAuthStateChanged, User as FirebaseUser } from 'firebase/auth';
import { auth } from './firebase';
import { 
  initializeMasterData, 
  getAllMasters,
} from './services/masterService';
import { getEmployees } from './services/employeeService';
import { 
  getUserProfileByEmail, 
  getStoredActiveUser,
  logoutUser, 
  getDefaultTabForRole, 
  isModuleAllowedForUser, 
} from './services/authService';
import {
  apiUrl,
  executeApiFetch,
  isApiBaseUsableForCurrentOrigin,
  safeParseJsonResponse,
} from './config/api';
import { getAuthHeaders } from './services/auditService';
import { Employee, Floor, Section, Department, Shift, UserRoleRecord } from './types';

// Core Entry Components (loaded eagerly for instant initial render)
import { Sidebar, NavItem } from './components/Sidebar';
import { Header } from './components/Header';
import { Login } from './components/Login';
import { PasswordChangeModal } from './components/PasswordChangeModal';
import { Dashboard } from './components/Dashboard';
import { Scanner } from './components/Scanner';
import {
  RolePermissionRecord,
  UserPermissionRecordWithOverride,
  subscribeToAllRolePermissions,
  subscribeToCurrentUserPermission,
} from './services/permissionService';

import { lazyWithRetry, ModuleErrorBoundary } from './components/LazyModuleBoundary';
import { ModuleSkeleton } from './components/Skeletons';
import { MODULE_LOADERS, prefetchTabModule, scheduleIdleModulePrefetch } from './config/moduleRegistry';
import {
  installGlobalErrorMonitoring,
  recordPerfMetric,
  reportUiActivity,
  startPerfTimer,
  TAB_TO_MODULE_NAME,
} from './utils/perfMonitor';
import { startClientTelemetryFlushLoop } from './services/monitoringService';
import { startBackgroundNetworkMonitoring } from './services/networkMonitorService';
import {
  type CompanyWifiBlockedState,
  checkMyCompanyWifiAccess,
  clearCompanyWifiBlocked,
  subscribeCompanyWifiBlocked,
} from './services/companyWifiService';
import {
  COMPANY_WIFI_DENIED_CODE,
  COMPANY_WIFI_DENIED_MESSAGE,
} from './utils/companyWifiUtils';
import { GlobalErrorToastStack } from './components/SafeErrorBanner';
import { getSafeErrorText, handleAppError } from './services/errorHandlingService';

// Secondary Modules (code-split via resilient lazyWithRetry + moduleRegistry prefetching)
const EmployeeMaster = lazyWithRetry(() => import('./components/EmployeeMaster'), m => m.EmployeeMaster, 'employees');
const ExcelImport = lazyWithRetry(() => import('./components/ExcelImport'), m => m.ExcelImport, 'excel_import');
const QrManagement = lazyWithRetry(() => import('./components/QrManagement'), m => m.QrManagement, 'qr_codes');
const FloorManagement = lazyWithRetry(() => import('./components/FloorManagement'), m => m.FloorManagement, 'floors');
const SectionManagement = lazyWithRetry(() => import('./components/SectionManagement'), m => m.SectionManagement, 'sections');
const DepartmentManagement = lazyWithRetry(() => import('./components/DepartmentManagement'), m => m.DepartmentManagement, 'departments');
const ShiftManagement = lazyWithRetry(() => import('./components/ShiftManagement'), m => m.ShiftManagement, 'shifts');
const AttendanceHistory = lazyWithRetry(() => import('./components/AttendanceHistory'), m => m.AttendanceHistory, 'history');
const Reports = lazyWithRetry(() => import('./components/Reports'), m => m.Reports, 'reports');
const ProductionReportDPR = lazyWithRetry(() => import('./components/ProductionReportDPR'), m => m.ProductionReportDPR, 'production_dpr');
const UserRights = lazyWithRetry(() => import('./components/UserRights'), m => m.UserRights, 'user_rights');
const AuditLogsManagement = lazyWithRetry(() => import('./components/AuditLogsManagement'), m => m.AuditLogsManagement, 'audit_logs');
const SecurityManagement = lazyWithRetry(() => import('./components/SecurityManagement'), m => m.SecurityManagement, 'security_management');
const CompanyWifiAccessControl = lazyWithRetry(() => import('./components/CompanyWifiAccessControl'), m => m.CompanyWifiAccessControl, 'company_wifi_access');
const CompanyWifiBlockedScreen = lazyWithRetry(() => import('./components/CompanyWifiBlockedScreen'), m => m.CompanyWifiBlockedScreen, 'company_wifi_blocked');
const SystemPerformance = lazyWithRetry(() => import('./components/SystemPerformance'), m => m.SystemPerformance, 'system_performance');
const UnauthorizedAccess = lazyWithRetry(() => import('./components/UnauthorizedAccess'), m => m.UnauthorizedAccess, 'unauthorized');

const VALID_TABS: NavItem[] = [
  'dashboard',
  'scanner',
  'employees',
  'excel_import',
  'qr_codes',
  'floors',
  'sections',
  'departments',
  'shifts',
  'history',
  'reports',
  'production_dpr',
  'user_rights',
  'audit_logs',
  'security_management',
  'company_wifi_access',
  'system_performance',
];

function normalizeTabCandidate(raw: string | null | undefined): NavItem | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/^\/+|\/+$/g, '').replace(/-/g, '_').toLowerCase();
  if (VALID_TABS.includes(cleaned as NavItem)) {
    return cleaned as NavItem;
  }
  return null;
}

function getTabFromLocation(): NavItem | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  const queryTab = normalizeTabCandidate(params.get('tab'));
  if (queryTab) return queryTab;

  const hashTab = normalizeTabCandidate(window.location.hash.replace(/^#/, ''));
  if (hashTab) return hashTab;

  const pathTab = normalizeTabCandidate(window.location.pathname.split('/')[1]);
  if (pathTab) return pathTab;

  return null;
}

export default function App() {
  const [currentUser, setCurrentUser] = useState<FirebaseUser | null>(null);
  const [currentUserRole, setCurrentUserRole] = useState<UserRoleRecord | null>(null);
  const [isAuthChecking, setIsAuthChecking] = useState<boolean>(true);

  const [currentTab, setCurrentTab] = useState<NavItem>(() => getTabFromLocation() || 'dashboard');
  const [isMobileNavOpen, setIsMobileNavOpen] = useState<boolean>(false);
  const [fullscreenTab, setFullscreenTab] = useState<'dashboard' | 'scanner' | null>(null);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [floors, setFloors] = useState<Floor[]>([]);
  const [sections, setSections] = useState<Section[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [isLoadingMasterData, setIsLoadingMasterData] = useState<boolean>(false);
  const [masterDataError, setMasterDataError] = useState<string | null>(null);
  const [rolePermissions, setRolePermissions] = useState<Record<string, RolePermissionRecord>>({});
  const [currentUserPermOverride, setCurrentUserPermOverride] = useState<UserPermissionRecordWithOverride | null>(null);
  const [wifiBlockedState, setWifiBlockedState] = useState<CompanyWifiBlockedState | null>(null);
  const [isCheckingWifiAccess, setIsCheckingWifiAccess] = useState<boolean>(false);
  const navTimerRef = useRef<(() => number) | null>(null);
  const appBootTimerRef = useRef<(() => number) | null>(startPerfTimer());
  const currentTabRef = useRef<NavItem>(currentTab);
  currentTabRef.current = currentTab;
  const wifiCheckInFlightRef = useRef<{ uid: string; promise: Promise<boolean> } | null>(null);
  const lastWifiCheckRef = useRef<{ uid: string; allowed: boolean; atMs: number } | null>(null);
  const masterLoadInFlightRef = useRef<Promise<void> | null>(null);
  const lastMasterLoadRef = useRef<{ uid: string; atMs: number } | null>(null);

  // Immediate Cross-Request Enforcement Listener:
  // If ANY protected backend API returns HTTP 403 COMPANY_WIFI_ACCESS_DENIED, immediately clear protected
  // in-memory data and display the Company Wi-Fi Required screen. Super Admin is never restricted.
  useEffect(() => {
    return subscribeCompanyWifiBlocked((nextState) => {
      if (currentUserRole?.role?.toUpperCase() === 'SUPER_ADMIN') {
        setWifiBlockedState(null);
        return;
      }
      if (nextState) {
        setEmployees([]);
        setFullscreenTab(null);
      }
      setWifiBlockedState(nextState);
    });
  }, [currentUserRole?.role]);

  const verifyCompanyWifiForProfile = useCallback(async (profile: UserRoleRecord): Promise<boolean> => {
    if (profile.role?.toUpperCase() === 'SUPER_ADMIN' || profile.loginId?.toLowerCase() === 'superadmin') {
      clearCompanyWifiBlocked();
      setWifiBlockedState(null);
      return true;
    }

    const uid = auth.currentUser?.uid || profile.id || profile.loginId || 'anon';
    const inFlight = wifiCheckInFlightRef.current;
    if (inFlight && inFlight.uid === uid) {
      return inFlight.promise;
    }
    const recent = lastWifiCheckRef.current;
    if (recent && recent.uid === uid && Date.now() - recent.atMs < 2000) {
      return recent.allowed;
    }

    const runCheck = (async (): Promise<boolean> => {
      setIsCheckingWifiAccess(true);
      try {
        const result = await checkMyCompanyWifiAccess();
        if (result.allowed) {
          clearCompanyWifiBlocked();
          setWifiBlockedState(null);
          lastWifiCheckRef.current = { uid, allowed: true, atMs: Date.now() };
          return true;
        }
        setEmployees([]);
        setWifiBlockedState({
          code: result.code || COMPANY_WIFI_DENIED_CODE,
          message: result.error || COMPANY_WIFI_DENIED_MESSAGE,
          receivedAtMs: Date.now(),
        });
        lastWifiCheckRef.current = { uid, allowed: false, atMs: Date.now() };
        return false;
      } catch {
        // Fail-safe: protected APIs still enforce authoritatively on every call
        return true;
      } finally {
        setIsCheckingWifiAccess(false);
        if (wifiCheckInFlightRef.current?.uid === uid) {
          wifiCheckInFlightRef.current = null;
        }
      }
    })();

    wifiCheckInFlightRef.current = { uid, promise: runCheck };
    return runCheck;
  }, []);

  // Real-time synchronization of Role Permissions matrix (only when authenticated)
  useEffect(() => {
    if (!currentUser || !auth.currentUser) return;
    const unsub = subscribeToAllRolePermissions(setRolePermissions);
    return () => unsub();
  }, [currentUser]);

  // Real-time synchronization of signed-in user's individual permission overrides
  useEffect(() => {
    if (!currentUser || !auth.currentUser || !currentUserRole?.id) {
      setCurrentUserPermOverride(null);
      return;
    }
    const unsub = subscribeToCurrentUserPermission(currentUserRole.id, setCurrentUserPermOverride);
    return () => unsub();
  }, [currentUser, currentUserRole?.id]);

  // Synchronize direct URL navigation / browser Back-Forward
  useEffect(() => {
    const syncFromUrl = () => {
      const targetTab = getTabFromLocation();
      if (targetTab) {
        setCurrentTab(targetTab);
      } else {
        setCurrentTab('dashboard');
      }
    };
    window.addEventListener('popstate', syncFromUrl);
    window.addEventListener('hashchange', syncFromUrl);
    return () => {
      window.removeEventListener('popstate', syncFromUrl);
      window.removeEventListener('hashchange', syncFromUrl);
    };
  }, []);

  // Load all master collections (only when authenticated in Firebase Auth)
  // Uses combined /api/masters/all + /api/employees (2 requests instead of 5) and deduplicates
  // overlapping boot calls fired by onAuthStateChanged + handleLoginSuccess.
  const loadAllMasterData = useCallback(
    async (allowSeed: boolean = false, options?: { force?: boolean }) => {
      const uid = auth.currentUser?.uid;
      if (!uid) return;
      const force = Boolean(options?.force);

      if (!force) {
        if (masterLoadInFlightRef.current) {
          return masterLoadInFlightRef.current;
        }
        const recent = lastMasterLoadRef.current;
        if (recent && recent.uid === uid && Date.now() - recent.atMs < 2000) {
          return;
        }
      }

      const runLoad = (async () => {
        const stopTimer = startPerfTimer();
        setIsLoadingMasterData(true);
        setMasterDataError(null);
        try {
          if (allowSeed) {
            await initializeMasterData();
          }

          const [empsData, masters] = await Promise.all([
            getEmployees(),
            getAllMasters(),
          ]);

          setEmployees(empsData);
          setFloors(masters.floors);
          setSections(masters.sections);
          setDepartments(masters.departments);
          setShifts(masters.shifts);
          lastMasterLoadRef.current = { uid, atMs: Date.now() };
          recordPerfMetric('background_refresh_ms', stopTimer());
        } catch (err: any) {
          console.error('Failed to load initial data:', err);
          setMasterDataError(
            getSafeErrorText(err, {
              moduleName: 'Master Data',
              endpoint: '/api/masters/all',
            })
          );
        } finally {
          setIsLoadingMasterData(false);
          masterLoadInFlightRef.current = null;
        }
      })();

      masterLoadInFlightRef.current = runLoad;
      return runLoad;
    },
    []
  );

  // Idle module prefetching for high-frequency routes after authentication
  useEffect(() => {
    if (!currentUser || !currentUserRole) return;
    const allowedTabs = VALID_TABS.filter((tab) => isModuleAllowedForUser(currentUserRole, tab));
    return scheduleIdleModulePrefetch(allowedTabs);
  }, [currentUser, currentUserRole]);

  // Record initial app load latency once auth + first render settle
  useEffect(() => {
    if (!isAuthChecking && appBootTimerRef.current) {
      recordPerfMetric('app_initial_load_ms', appBootTimerRef.current());
      appBootTimerRef.current = null;
    }
  }, [isAuthChecking]);

  // Global frontend error monitoring + centralized diagnostic capture + periodic telemetry flush (authenticated only)
  useEffect(() => {
    if (!currentUser || !currentUserRole) return;
    const stopErrors = installGlobalErrorMonitoring(
      () => TAB_TO_MODULE_NAME[currentTabRef.current] || currentTabRef.current
    );
    const stopFlush = startClientTelemetryFlushLoop(15_000);
    const stopNetworkProbes = startBackgroundNetworkMonitoring(30_000);

    const onWindowError = (event: ErrorEvent) => {
      try {
        handleAppError(event.error || event.message || 'Unhandled frontend runtime error', {
          moduleName: TAB_TO_MODULE_NAME[currentTabRef.current] || currentTabRef.current || 'Application',
          reportToBackend: true,
          notifyGlobalToast: false,
        });
      } catch {
        // Non-fatal
      }
    };

    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      try {
        handleAppError(event.reason || 'Unhandled promise rejection', {
          moduleName: TAB_TO_MODULE_NAME[currentTabRef.current] || currentTabRef.current || 'Application',
          reportToBackend: true,
          notifyGlobalToast: false,
        });
      } catch {
        // Non-fatal
      }
    };

    window.addEventListener('error', onWindowError);
    window.addEventListener('unhandledrejection', onUnhandledRejection);

    return () => {
      stopErrors();
      stopFlush();
      stopNetworkProbes();
      window.removeEventListener('error', onWindowError);
      window.removeEventListener('unhandledrejection', onUnhandledRejection);
    };
  }, [currentUser, currentUserRole]);

  // Record navigation time across module switches + report module view activity
  useEffect(() => {
    if (navTimerRef.current) {
      const elapsed = navTimerRef.current();
      navTimerRef.current = null;
      const modName = TAB_TO_MODULE_NAME[currentTab] || currentTab;
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => recordPerfMetric('navigation_ms', elapsed, modName));
      } else {
        recordPerfMetric('navigation_ms', elapsed, modName);
      }
    }
    if (currentUser && currentUserRole) {
      reportUiActivity('MODULE_OPENED', TAB_TO_MODULE_NAME[currentTab] || currentTab);
    }
  }, [currentTab, currentUser, currentUserRole]);

  // Initialize and observe Authentication Session
  useEffect(() => {
    let isMounted = true;

    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!isMounted) return;

      if (fbUser && fbUser.email) {
        try {
          const profile = await getUserProfileByEmail(fbUser.email);
          if (profile && profile.status === 'Active') {
            try {
              if (localStorage.getItem('narid_active_user')) {
                localStorage.setItem('narid_active_user', JSON.stringify(profile));
              }
              if (sessionStorage.getItem('narid_active_user')) {
                sessionStorage.setItem('narid_active_user', JSON.stringify(profile));
              }
            } catch {}
            setCurrentUser(fbUser);
            setCurrentUserRole(profile);
            const wifiOk = await verifyCompanyWifiForProfile(profile);
            if (wifiOk) {
              const isPrivileged = profile.role === 'super_admin' || profile.role === 'admin';
              loadAllMasterData(isPrivileged);
            }
          } else {
            logoutUser();
            clearCompanyWifiBlocked();
            setWifiBlockedState(null);
            setCurrentUser(null);
            setCurrentUserRole(null);
          }
        } catch (err) {
          console.error('Error fetching user profile:', err);
        }
        setIsAuthChecking(false);
      } else {
        // Firebase Auth is not signed in — do NOT issue automatic password-guessing retries.
        // Clear any stale cached browser metadata and cleanly render the Login screen.
        const stored = getStoredActiveUser();
        if (stored) {
          try {
            localStorage.removeItem('narid_active_user');
            sessionStorage.removeItem('narid_active_user');
            localStorage.removeItem('narid_session_id');
            sessionStorage.removeItem('narid_session_id');
          } catch {}
        }
        clearCompanyWifiBlocked();
        setWifiBlockedState(null);
        setCurrentUser(null);
        setCurrentUserRole(null);
        setIsAuthChecking(false);
      }
    });

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [loadAllMasterData, verifyCompanyWifiForProfile]);

  // Handle successful login
  const handleLoginSuccess = async (profile: UserRoleRecord) => {
    const fbUser = auth.currentUser || ({ uid: profile.id, email: profile.email } as any);
    setCurrentUser(fbUser);
    setCurrentUserRole(profile);
    const requestedUrlTab = getTabFromLocation();
    const destinationTab = requestedUrlTab || getDefaultTabForRole(profile.role, profile);
    setCurrentTab(destinationTab);
    try {
      window.history.replaceState(null, '', `/${destinationTab}`);
    } catch {}
    if (auth.currentUser) {
      const wifiOk = await verifyCompanyWifiForProfile(profile);
      if (wifiOk) {
        const isPrivileged = profile.role === 'super_admin' || profile.role === 'admin';
        loadAllMasterData(isPrivileged);
      }
    }
  };

  // Full Screen Handlers (Native Fullscreen API with in-app fallback support)
  const handleEnterFullscreen = useCallback(async (target: 'dashboard' | 'scanner') => {
    setFullscreenTab(target);
    try {
      if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      } else if ((document.documentElement as any).webkitRequestFullscreen) {
        await (document.documentElement as any).webkitRequestFullscreen();
      } else if ((document.documentElement as any).msRequestFullscreen) {
        await (document.documentElement as any).msRequestFullscreen();
      }
    } catch (err) {
      // In-app full screen works seamlessly even if browser fullscreen is blocked (e.g. inside iframe)
      console.info('[Fullscreen] In-app fullscreen active (native API fallback):', err);
    }
  }, []);

  const handleExitFullscreen = useCallback(async () => {
    setFullscreenTab(null);
    try {
      if (
        document.fullscreenElement ||
        (document as any).webkitFullscreenElement ||
        (document as any).mozFullScreenElement ||
        (document as any).msFullscreenElement
      ) {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if ((document as any).webkitExitFullscreen) {
          await (document as any).webkitExitFullscreen();
        } else if ((document as any).msExitFullscreen) {
          await (document as any).msExitFullscreen();
        }
      }
    } catch (err) {
      console.info('[Fullscreen] Exit notice:', err);
    }
  }, []);

  const handleToggleFullscreen = useCallback((target: 'dashboard' | 'scanner') => {
    if (fullscreenTab === target) {
      handleExitFullscreen();
    } else {
      handleEnterFullscreen(target);
    }
  }, [fullscreenTab, handleEnterFullscreen, handleExitFullscreen]);

  // Handle logout
  const handleLogout = useCallback(async (reason: 'logout' | 'session_expired' = 'logout') => {
    const safeReason = reason === 'session_expired' ? 'session_expired' : 'logout';
    await handleExitFullscreen();
    try {
      await logoutUser(safeReason);
    } catch (err) {
      console.error('Logout error:', err);
    } finally {
      wifiCheckInFlightRef.current = null;
      lastWifiCheckRef.current = null;
      masterLoadInFlightRef.current = null;
      lastMasterLoadRef.current = null;
      clearCompanyWifiBlocked();
      setWifiBlockedState(null);
      setCurrentUser(null);
      setCurrentUserRole(null);
      try {
        window.history.replaceState(null, '', '/');
      } catch {}
    }
  }, [handleExitFullscreen]);

  // Handle safe tab navigation with RBAC permission enforcement
  const handleSelectTab = (tab: NavItem) => {
    if (!currentUserRole) return;
    if (!isModuleAllowedForUser(currentUserRole, tab)) {
      console.warn(`Access denied for role ${currentUserRole.role} to module ${tab}`);
      return;
    }
    if (tab !== currentTab) {
      navTimerRef.current = startPerfTimer();
      prefetchTabModule(tab);
    }
    setCurrentTab(tab);
    setIsMobileNavOpen(false);
    try {
      if (window.location.pathname !== `/${tab}`) {
        window.history.pushState(null, '', `/${tab}`);
      }
    } catch {}
  };

  // Synchronize layout with browser fullscreenchange and ESC key
  useEffect(() => {
    const onFullscreenChange = () => {
      const isNativeFs = !!(
        document.fullscreenElement ||
        (document as any).webkitFullscreenElement ||
        (document as any).mozFullScreenElement ||
        (document as any).msFullscreenElement
      );
      if (!isNativeFs && fullscreenTab !== null) {
        setFullscreenTab(null);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && fullscreenTab !== null) {
        handleExitFullscreen();
      }
    };

    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);
    document.addEventListener('mozfullscreenchange', onFullscreenChange);
    document.addEventListener('MSFullscreenChange', onFullscreenChange);
    window.addEventListener('keydown', onKeyDown);

    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', onFullscreenChange);
      document.removeEventListener('mozfullscreenchange', onFullscreenChange);
      document.removeEventListener('MSFullscreenChange', onFullscreenChange);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [fullscreenTab, handleExitFullscreen]);

  // Restore sidebar and exit fullscreen if user navigates away from the fullscreen tab
  useEffect(() => {
    if (fullscreenTab && currentTab !== fullscreenTab) {
      handleExitFullscreen();
    }
  }, [currentTab, fullscreenTab, handleExitFullscreen]);

  // Periodic account status and session validity verification
  useEffect(() => {
    if (!currentUserRole?.loginId || !auth.currentUser) return;
    const checkSession = async () => {
      if (!auth.currentUser || !isApiBaseUsableForCurrentOrigin()) return;
      try {
        const headers = await getAuthHeaders();
        const res = await executeApiFetch(
          apiUrl('/api/auth/verify-session'),
          {
            method: 'POST',
            headers,
            body: JSON.stringify({ loginId: currentUserRole.loginId, userId: currentUserRole.id }),
          },
          'POST /api/auth/verify-session',
          { preferSameOriginInPreview: true }
        );
        if (res.status === 401) {
          console.warn('[Session Guard] Token rejected or revoked.');
          handleLogout('session_expired');
          return;
        }
        const parsed = await safeParseJsonResponse<{ success?: boolean; code?: string }>(
          res,
          'POST /api/auth/verify-session'
        );
        // Company Wi-Fi 403 is handled by the global blocked listener (do NOT force sign-out so user sees the Wi-Fi access notice)
        if (res.status === 403 && parsed.data?.code === COMPANY_WIFI_DENIED_CODE) {
          return;
        }
        if (!parsed.isHtmlOrNonJson && parsed.data && parsed.data.success === false) {
          console.warn('[Session Guard] Session revoked or account deactivated.');
          handleLogout('session_expired');
        }
      } catch {
        // Transient network hiccup ignored until next check
      }
    };
    const timer = setInterval(checkSession, 30000);
    return () => clearInterval(timer);
  }, [currentUserRole, handleLogout]);

  const activeEmployeeCount = useMemo(
    () => employees.filter(e => e.employeeStatus === 'Active').length,
    [employees]
  );

  // 1. Initial Authentication Check Loader (Instant, clean, no 5s splash screen)
  if (isAuthChecking) {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center bg-[#00183b] text-white">
        <div className="w-10 h-10 border-3 border-blue-500 border-t-transparent rounded-full animate-spin mb-4" />
        <p className="text-xs font-mono tracking-widest text-blue-200 uppercase">
          INITIALIZING NARID ATDC TRACKER...
        </p>
      </div>
    );
  }

  // 2. Unauthenticated State -> Immediately show Reference Login Page
  if (!currentUser || !currentUserRole || !auth.currentUser) {
    return <Login onLoginSuccess={handleLoginSuccess} />;
  }

  // 2.1 First-Time / Temporary Password Login Check -> Require individual password change when flagged
  if (currentUserRole.mustChangePassword === true || currentUserRole.forcePasswordChange === true) {
    return (
      <PasswordChangeModal 
        userProfile={currentUserRole}
        onPasswordChanged={(updatedProfile) => {
          const cleanProfile: UserRoleRecord = {
            ...updatedProfile,
            mustChangePassword: false,
            forcePasswordChange: false,
          };
          localStorage.setItem('narid_active_user', JSON.stringify(cleanProfile));
          sessionStorage.setItem('narid_active_user', JSON.stringify(cleanProfile));
          setCurrentUserRole(cleanProfile);
          const nextTab = getDefaultTabForRole(cleanProfile.role, cleanProfile);
          setCurrentTab(nextTab);
          try {
            window.history.replaceState(null, '', `/${nextTab}`);
          } catch {}
          loadAllMasterData(cleanProfile.role === 'super_admin' || cleanProfile.role === 'admin', { force: true });
        }}
        onCancelLogout={handleLogout}
      />
    );
  }

  // 2.2 Company Wi-Fi Access Verification Gate (Non-Super-Admin Only)
  if (isCheckingWifiAccess && currentUserRole.role?.toUpperCase() !== 'SUPER_ADMIN') {
    return (
      <div className="h-screen w-screen flex flex-col items-center justify-center bg-[#00183b] text-white">
        <div className="w-10 h-10 border-3 border-blue-500 border-t-transparent rounded-full animate-spin mb-4" />
        <p className="text-xs font-mono tracking-widest text-blue-200 uppercase">
          VERIFYING AUTHORIZED COMPANY WI-FI...
        </p>
      </div>
    );
  }

  if (wifiBlockedState && currentUserRole.role?.toUpperCase() !== 'SUPER_ADMIN') {
    return (
      <Suspense fallback={<div className="h-screen w-screen bg-slate-100" />}>
        <CompanyWifiBlockedScreen
          currentUserRole={currentUserRole}
          blockedState={wifiBlockedState}
          onAccessRestored={() => {
            clearCompanyWifiBlocked();
            setWifiBlockedState(null);
            const isPrivileged = currentUserRole.role === 'super_admin' || currentUserRole.role === 'admin';
            loadAllMasterData(isPrivileged, { force: true });
          }}
          onLogout={() => handleLogout('logout')}
        />
      </Suspense>
    );
  }

  // 3. Authenticated State -> Display authorized application
  const isFullscreenDashboard = fullscreenTab === 'dashboard' && currentTab === 'dashboard';
  const isFullscreenScanner = fullscreenTab === 'scanner' && currentTab === 'scanner';
  const isFullscreenAny = isFullscreenDashboard || isFullscreenScanner;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-slate-100 font-sans antialiased text-slate-800 print:block print:h-auto print:w-auto print:overflow-visible print:bg-white">
      {/* Industrial Left Sidebar (Filtered by Role, hides completely in Full Screen Mode and Print Mode) */}
      <div 
        className={`transition-all duration-200 ease-in-out shrink-0 print:hidden ${
          isFullscreenAny
            ? 'w-0 -translate-x-full opacity-0 pointer-events-none hidden' 
            : 'w-64 translate-x-0 opacity-100 block'
        }`}
      >
        <Sidebar 
          currentTab={currentTab} 
          onSelectTab={handleSelectTab} 
          onPrefetchTab={prefetchTabModule}
          activeEmployeeCount={activeEmployeeCount}
          currentUserRole={currentUserRole}
          onLogout={() => handleLogout('logout')}
          isMobileOpen={isMobileNavOpen}
          onCloseMobile={() => setIsMobileNavOpen(false)}
        />
      </div>

      {/* Main Workspace (Expands to 100% full width smoothly) */}
      <div className="flex-1 flex flex-col h-full overflow-hidden min-w-0 transition-all duration-200 ease-in-out w-full print:block print:h-auto print:overflow-visible">
        {/* Top Header Bar (Hidden completely in Attendance Scanner Full Screen Mode and Print Mode) */}
        {!isFullscreenScanner && (
          <div className="print:hidden">
            <Header 
              shifts={shifts}
              onOpenScanner={() => handleSelectTab('scanner')}
              onRefreshData={() => loadAllMasterData(false, { force: true })}
              currentUserRole={currentUserRole}
              onLogout={() => handleLogout('logout')}
              onToggleMobileNav={() => setIsMobileNavOpen(prev => !prev)}
            />
          </div>
        )}

        {/* Active Page View Body */}
        <main className="flex-1 overflow-y-auto transition-all duration-200 ease-in-out print:overflow-visible">
          {!isModuleAllowedForUser(currentUserRole, currentTab) ? (
            <UnauthorizedAccess 
              currentTab={currentTab} 
              currentUserRole={currentUserRole} 
              onGoHome={() => handleSelectTab(getDefaultTabForRole(currentUserRole.role, currentUserRole))} 
            />
          ) : (
            <ModuleErrorBoundary resetKey={currentTab}>
              <Suspense fallback={<ModuleSkeleton tab={currentTab} />}>
              {currentTab === 'dashboard' && (
                <Dashboard
                  employees={employees}
                  shifts={shifts}
                  floors={floors}
                  sections={sections}
                  departments={departments}
                  isLoadingMasterData={isLoadingMasterData}
                  masterDataError={masterDataError}
                  onNavigateToScanner={() => handleSelectTab('scanner')}
                  onNavigateToReports={() => handleSelectTab('reports')}
                  onRefreshData={() => loadAllMasterData(false, { force: true })}
                  currentUserRole={currentUserRole}
                  rolePermissions={rolePermissions}
                  userPermissionOverride={currentUserPermOverride}
                  isFullscreen={isFullscreenDashboard}
                  onToggleFullscreen={() => handleToggleFullscreen('dashboard')}
                  onExitFullscreen={handleExitFullscreen}
                />
              )}

              {currentTab === 'scanner' && isModuleAllowedForUser(currentUserRole, 'scanner') && (
                <Scanner
                  isFullscreen={isFullscreenScanner}
                  onToggleFullscreen={() => handleToggleFullscreen('scanner')}
                  onExitFullscreen={handleExitFullscreen}
                  currentUserRole={currentUserRole}
                  rolePermissions={rolePermissions}
                  userPermissionOverride={currentUserPermOverride}
                />
              )}

              {currentTab === 'employees' && isModuleAllowedForUser(currentUserRole, 'employees') && (
                <EmployeeMaster
                  employees={employees}
                  floors={floors}
                  sections={sections}
                  departments={departments}
                  isLoading={isLoadingMasterData}
                  loadError={masterDataError}
                  onRefresh={() => loadAllMasterData(false, { force: true })}
                  currentUserRole={currentUserRole}
                  rolePermissions={rolePermissions}
                />
              )}

              {currentTab === 'excel_import' && isModuleAllowedForUser(currentUserRole, 'excel_import') && (
                <ExcelImport
                  floors={floors}
                  sections={sections}
                  departments={departments}
                  onImportComplete={() => loadAllMasterData(false, { force: true })}
                />
              )}

              {currentTab === 'qr_codes' && isModuleAllowedForUser(currentUserRole, 'qr_codes') && (
                <QrManagement
                  employees={employees}
                  floors={floors}
                  departments={departments}
                  isLoading={isLoadingMasterData}
                  loadError={masterDataError}
                  onRefresh={() => loadAllMasterData(false, { force: true })}
                  currentUserRole={currentUserRole}
                  rolePermissions={rolePermissions}
                />
              )}

              {currentTab === 'floors' && isModuleAllowedForUser(currentUserRole, 'floors') && (
                <FloorManagement
                  floors={floors}
                  onRefresh={() => loadAllMasterData(false, { force: true })}
                  currentUserRole={currentUserRole}
                  rolePermissions={rolePermissions}
                />
              )}

              {currentTab === 'sections' && isModuleAllowedForUser(currentUserRole, 'sections') && (
                <SectionManagement
                  sections={sections}
                  floors={floors}
                  onRefresh={() => loadAllMasterData(false, { force: true })}
                  currentUserRole={currentUserRole}
                  rolePermissions={rolePermissions}
                />
              )}

              {currentTab === 'departments' && isModuleAllowedForUser(currentUserRole, 'departments') && (
                <DepartmentManagement
                  departments={departments}
                  onRefresh={() => loadAllMasterData(false, { force: true })}
                  currentUserRole={currentUserRole}
                  rolePermissions={rolePermissions}
                />
              )}

              {currentTab === 'shifts' && isModuleAllowedForUser(currentUserRole, 'shifts') && (
                <ShiftManagement
                  shifts={shifts}
                  isLoading={isLoadingMasterData}
                  loadError={masterDataError}
                  onRefresh={() => loadAllMasterData(false, { force: true })}
                  currentUserRole={currentUserRole}
                  rolePermissions={rolePermissions}
                  onOpenAuditConsole={() => handleSelectTab('audit_logs')}
                />
              )}

              {currentTab === 'history' && isModuleAllowedForUser(currentUserRole, 'history') && (
                <AttendanceHistory
                  floors={floors}
                  sections={sections}
                  departments={departments}
                  shifts={shifts}
                  currentUserRole={currentUserRole}
                  rolePermissions={rolePermissions}
                />
              )}

              {currentTab === 'reports' && isModuleAllowedForUser(currentUserRole, 'reports') && (
                <Reports
                  employees={employees}
                  floors={floors}
                  sections={sections}
                  departments={departments}
                  shifts={shifts}
                  currentUserRole={currentUserRole}
                  rolePermissions={rolePermissions}
                />
              )}

              {currentTab === 'production_dpr' && isModuleAllowedForUser(currentUserRole, 'production_dpr') && (
                currentUserRole.role?.toUpperCase() === 'SUPER_ADMIN' ? (
                  <div className="p-4 sm:p-6 max-w-[1600px] mx-auto print:p-0 print:max-w-none">
                    <ProductionReportDPR
                      floors={floors}
                      shifts={shifts}
                      departments={departments}
                      currentUserRole={currentUserRole}
                    />
                  </div>
                ) : (
                  <UnauthorizedAccess
                    currentTab={currentTab}
                    currentUserRole={currentUserRole}
                    onGoHome={() => setCurrentTab(getDefaultTabForRole(currentUserRole.role, currentUserRole))}
                  />
                )
              )}

              {currentTab === 'user_rights' && isModuleAllowedForUser(currentUserRole, 'user_rights') && (
                <UserRights 
                  currentUserRole={currentUserRole}
                  onRoleProfileUpdated={(updatedProfile: UserRoleRecord) => {
                    if (updatedProfile.id === currentUserRole.id) {
                      setCurrentUserRole(updatedProfile);
                    }
                  }}
                />
              )}

              {currentTab === 'audit_logs' && isModuleAllowedForUser(currentUserRole, 'audit_logs') && (
                (currentUserRole.role?.toUpperCase() === 'SUPER_ADMIN' ||
                  currentUserRole.role?.toUpperCase() === 'ADMIN') ? (
                  <AuditLogsManagement currentUserRole={currentUserRole} />
                ) : (
                  <UnauthorizedAccess
                    currentTab={currentTab}
                    currentUserRole={currentUserRole}
                    onGoHome={() => setCurrentTab(getDefaultTabForRole(currentUserRole.role, currentUserRole))}
                  />
                )
              )}

              {currentTab === 'security_management' && isModuleAllowedForUser(currentUserRole, 'security_management') && (
                currentUserRole.role?.toUpperCase() === 'SUPER_ADMIN' ? (
                  <SecurityManagement currentUserRole={currentUserRole} />
                ) : (
                  <UnauthorizedAccess
                    currentTab={currentTab}
                    currentUserRole={currentUserRole}
                    onGoHome={() => setCurrentTab(getDefaultTabForRole(currentUserRole.role, currentUserRole))}
                  />
                )
              )}

              {currentTab === 'company_wifi_access' && isModuleAllowedForUser(currentUserRole, 'company_wifi_access') && (
                currentUserRole.role?.toUpperCase() === 'SUPER_ADMIN' ? (
                  <CompanyWifiAccessControl currentUserRole={currentUserRole} />
                ) : (
                  <UnauthorizedAccess
                    currentTab={currentTab}
                    currentUserRole={currentUserRole}
                    onGoHome={() => setCurrentTab(getDefaultTabForRole(currentUserRole.role, currentUserRole))}
                  />
                )
              )}

              {currentTab === 'system_performance' && isModuleAllowedForUser(currentUserRole, 'system_performance') && (
                currentUserRole.role?.toUpperCase() === 'SUPER_ADMIN' ? (
                  <SystemPerformance />
                ) : (
                  <UnauthorizedAccess
                    currentTab={currentTab}
                    currentUserRole={currentUserRole}
                    onGoHome={() => setCurrentTab(getDefaultTabForRole(currentUserRole.role, currentUserRole))}
                  />
                )
              )}

            </Suspense>
            </ModuleErrorBoundary>
          )}
        </main>
      </div>
      <GlobalErrorToastStack />
    </div>
  );
}
