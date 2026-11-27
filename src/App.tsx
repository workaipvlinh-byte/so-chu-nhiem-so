import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import type {
  AcademicTerm,
  AppDatabaseState,
  AttendanceRecord,
  ClassHandoverPackage,
  Classroom,
  DailyLog,
  GradeLevel,
  GradeRecord,
  LogSentiment,
  NavTabId,
  ParentMessageRecord,
  QueuedMutation,
  SchoolConfig,
  SqliteDbStats,
  Student,
  Subject,
  TeacherAccount,
  ToastItem,
  WorkspaceMode,
} from './types';
import { loadDatabaseState, saveDatabaseState } from './lib/db';
import {
  createSoloDatabase,
  getSoloWorkspaceSummary,
  saveSoloDatabase,
  updateSoloPassword,
  verifySoloUnlock,
  type SoloWorkspaceSummary,
} from './lib/soloDb';
import { generateId } from './lib/crypto';
import { computeWeightedAverage } from './lib/grades';
import { getAccessibleClasses } from './lib/rbac';
import { mergeClassHandoverIntoSoloState } from './lib/handover';
import {
  enqueueOfflineMutation,
  getOfflineQueue,
  removeOfflineMutation,
} from './lib/offlineQueue';
import {
  createDefaultPrefs,
  createQuickPreset,
  createReminder,
  loadTeacherPrefs,
  saveTeacherPrefs,
  type ClassSeatingConfig,
  type TeacherWorkspacePrefs,
  type TimetableSlot,
} from './lib/teacherPrefs';
import {
  createServerBackupLan,
  fetchBootstrap,
  fetchLanState,
  LanApiError,
  logoutLan,
  mutateLan,
  requestSoloAiSession,
  restoreServerBackupLan,
  setAuthToken,
  subscribeLanEvents,
  verifyUnlockLan,
  type BootstrapPayload,
  type LanAuthSuccess,
  type ServerBackupMeta,
} from './lib/lanClient';
import { LoginView } from './components/LoginView';
import { Layout } from './components/Layout';
import { IdleLockOverlay } from './components/IdleLockOverlay';
import { StudentQuickSearch } from './components/StudentQuickSearch';
import { Student360Drawer } from './components/Student360Drawer';
import { TimetableModal } from './components/TimetableModal';
import { OverviewDashboard } from './components/OverviewDashboard';
import { DailyLogsView } from './components/DailyLogsView';

const GradebookView = lazy(() =>
  import('./components/GradebookView').then((m) => ({ default: m.GradebookView })),
);
const ReportsAndParentView = lazy(() =>
  import('./components/ReportsAndParentView').then((m) => ({
    default: m.ReportsAndParentView,
  })),
);
const ClassesAndStudentsView = lazy(() =>
  import('./components/ClassesAndStudentsView').then((m) => ({
    default: m.ClassesAndStudentsView,
  })),
);
const AdminAndBrandingView = lazy(() =>
  import('./components/AdminAndBrandingView').then((m) => ({
    default: m.AdminAndBrandingView,
  })),
);

function SectionFallback() {
  return (
    <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-12 flex items-center justify-center gap-2.5 text-sm text-stone-500 dark:text-slate-400">
      <Loader2 className="w-4 h-4 animate-spin" />
      <span>Đang tải phân hệ...</span>
    </div>
  );
}

const EMPTY_SOLO_SUMMARY: SoloWorkspaceSummary = {
  exists: false,
  teacherName: '',
  workspaceName: '',
  classCount: 0,
  studentCount: 0,
};

const OFFLINE_QUEUEABLE_TYPES: Record<string, string> = {
  ADD_LOG: 'Ghi nhận nhật ký ngày',
  ADD_LOGS_BATCH: 'Ghi nhận nhật ký hàng loạt',
  UPDATE_LOG: 'Cập nhật nhật ký ngày',
  RESOLVE_LOG: 'Xử lý sự vụ ưu tiên',
  UPSERT_ATTENDANCE: 'Điểm danh chuyên cần',
  UPSERT_GRADES: 'Lưu điểm sổ điểm',
  ADD_PARENT_MESSAGE: 'Lưu tin nhắn phụ huynh',
};

export default function App() {
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>('solo');
  const [bootstrap, setBootstrap] = useState<BootstrapPayload | null>(null);
  const [soloSummary, setSoloSummary] = useState<SoloWorkspaceSummary>(EMPTY_SOLO_SUMMARY);
  const [db, setDb] = useState<AppDatabaseState | null>(null);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [lanRevision, setLanRevision] = useState<number>(1);
  const [lanLiveConnected, setLanLiveConnected] = useState<boolean>(false);
  const [serverBackups, setServerBackups] = useState<ServerBackupMeta[]>([]);
  const [dbStats, setDbStats] = useState<SqliteDbStats | null>(null);
  const [offlineQueue, setOfflineQueue] = useState<QueuedMutation[]>([]);
  const [flushingOfflineQueue, setFlushingOfflineQueue] = useState<boolean>(false);
  const [idleLockMinutes, setIdleLockMinutes] = useState<number>(() => {
    try {
      const saved = window.localStorage.getItem('edupulse_idle_lock_minutes');
      if (saved !== null) {
        const parsed = Number(saved);
        if ([0, 5, 10, 15, 30].includes(parsed)) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return 15;
  });
  const [isScreenLocked, setIsScreenLocked] = useState<boolean>(false);
  const [passwordBannerDismissed, setPasswordBannerDismissed] = useState<boolean>(false);
  const [adminPreferredSubTab, setAdminPreferredSubTab] = useState<
    'teachers' | 'branding' | 'sync' | 'security' | null
  >(null);
  const [activeTab, setActiveTab] = useState<NavTabId>('overview');
  const [focusedReportStudentId, setFocusedReportStudentId] = useState<string | null>(null);
  const [quickSearchOpen, setQuickSearchOpen] = useState<boolean>(false);
  const [student360Id, setStudent360Id] = useState<string | null>(null);
  const [timetableOpen, setTimetableOpen] = useState<boolean>(false);
  const [logsInitialSubTab, setLogsInitialSubTab] = useState<'logs' | 'attendance' | 'seating'>('logs');
  const [teacherPrefs, setTeacherPrefs] = useState<TeacherWorkspacePrefs>(() => createDefaultPrefs());
  const [fontScale, setFontScale] = useState<'normal' | 'large'>(() => {
    try {
      return window.localStorage.getItem('edupulse_font_scale') === 'large' ? 'large' : 'normal';
    } catch {
      return 'normal';
    }
  });
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [deviceTheme, setDeviceTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = window.localStorage.getItem('edupulse_device_theme');
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      // ignore storage errors
    }
    return 'light';
  });

  const lanRevisionRef = useRef<number>(1);
  const flushingQueueRef = useRef<boolean>(false);
  useEffect(() => {
    lanRevisionRef.current = lanRevision;
  }, [lanRevision]);

  // Apply accessible font scale globally
  useEffect(() => {
    document.documentElement.classList.toggle('text-scale-large', fontScale === 'large');
  }, [fontScale]);

  // Load personal teacher preferences whenever workspaceMode or logged-in user changes
  useEffect(() => {
    if (!currentUserId) {
      setTeacherPrefs(createDefaultPrefs());
      return;
    }
    setTeacherPrefs(loadTeacherPrefs(workspaceMode, currentUserId));
  }, [workspaceMode, currentUserId]);

  const updateTeacherPrefs = useCallback(
    (updater: (prev: TeacherWorkspacePrefs) => TeacherWorkspacePrefs) => {
      setTeacherPrefs((prev) => {
        const next = updater(prev);
        if (currentUserId) {
          saveTeacherPrefs(workspaceMode, currentUserId, next);
        }
        return next;
      });
    },
    [workspaceMode, currentUserId],
  );

  // Global Ctrl+K / Cmd+K shortcut for instant student search
  useEffect(() => {
    if (!currentUserId || isScreenLocked) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickSearchOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentUserId, isScreenLocked]);

  const notify = useCallback((type: ToastItem['type'], message: string) => {
    const id = generateId('toast');
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const refreshSoloSummary = useCallback(async () => {
    const summary = await getSoloWorkspaceSummary();
    setSoloSummary(summary);
  }, []);

  // Load public school branding & solo summary on boot
  const loadPublicBootstrap = useCallback(async () => {
    try {
      const data = await fetchBootstrap();
      setBootstrap(data);
      setLanRevision(data.revision);
    } catch {
      const cached = await loadDatabaseState();
      setBootstrap({
        schoolConfig: cached.schoolConfig,
        classes: cached.classes.map((c) => ({
          id: c.id,
          name: c.name,
          gradeLevelId: c.gradeLevelId,
        })),
        subjects: cached.subjects.map((s) => ({
          id: s.id,
          name: s.name,
          code: s.code,
        })),
        lanMode: true,
        revision: 1,
        serverTime: new Date().toISOString(),
      });
    }
  }, []);

  useEffect(() => {
    void Promise.all([
      loadPublicBootstrap(),
      refreshSoloSummary(),
      getOfflineQueue().then((items) => setOfflineQueue(items)),
    ]);
  }, [loadPublicBootstrap, refreshSoloSummary]);

  const currentUser = useMemo(() => {
    if (!db || !currentUserId) return null;
    return db.teachers.find((t) => t.id === currentUserId && t.active) || null;
  }, [db, currentUserId]);

  const activeSchoolConfig: SchoolConfig | null = useMemo(() => {
    const base = db?.schoolConfig || bootstrap?.schoolConfig || null;
    if (!base) return null;
    return { ...base, themeMode: deviceTheme };
  }, [db?.schoolConfig, bootstrap?.schoolConfig, deviceTheme]);

  // Apply Dark Mode & Dynamic Brand Color globally
  useEffect(() => {
    if (!activeSchoolConfig) return;
    const isDark = activeSchoolConfig.themeMode === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    document.documentElement.style.setProperty('--brand-primary', activeSchoolConfig.primaryColor);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', isDark ? '#0B1120' : activeSchoolConfig.primaryColor);
    }
    document.title = `${activeSchoolConfig.schoolName} — ${activeSchoolConfig.shortName}`;
  }, [
    activeSchoolConfig?.themeMode,
    activeSchoolConfig?.primaryColor,
    activeSchoolConfig?.schoolName,
    activeSchoolConfig?.shortName,
  ]);

  const refreshFromServer = useCallback(
    async (silent = false) => {
      if (workspaceMode !== 'school') return;
      try {
        const res = await fetchLanState();
        setDb(res.state);
        setLanRevision(res.revision);
        setServerBackups(res.backups || []);
        if (res.dbStats) setDbStats(res.dbStats);
        void saveDatabaseState(res.state);
        if (!silent) {
          notify('success', `Đã đồng bộ dữ liệu mới nhất từ máy chủ trường (Phiên bản #${res.revision}).`);
        }
      } catch (err) {
        if (!silent) {
          notify(
            'error',
            err instanceof Error ? err.message : 'Không thể đồng bộ dữ liệu từ máy chủ nội bộ.',
          );
        }
      }
    },
    [workspaceMode, notify],
  );

  // Replay queued offline mutations sequentially when Wi-Fi / LAN reconnects
  const flushOfflineQueue = useCallback(
    async (silent = false) => {
      if (workspaceMode !== 'school' || !currentUserId || flushingQueueRef.current) return;
      const items = await getOfflineQueue();
      if (items.length === 0) {
        setOfflineQueue([]);
        return;
      }

      flushingQueueRef.current = true;
      setFlushingOfflineQueue(true);
      let syncedCount = 0;
      let droppedCount = 0;
      let latestList = items;

      try {
        for (const item of items) {
          try {
            const res = await mutateLan(item.type, item.payload);
            setDb(res.state);
            setLanRevision(res.revision);
            if (res.dbStats) setDbStats(res.dbStats);
            void saveDatabaseState(res.state);
            latestList = await removeOfflineMutation(item.id);
            setOfflineQueue(latestList);
            syncedCount += 1;
          } catch (err) {
            if (err instanceof LanApiError && err.isNetworkError) {
              // Still offline — keep remaining items in queue
              break;
            }
            // Authoritative server rejection (e.g., Grade Lock 403 or RBAC 403) — drop & warn
            latestList = await removeOfflineMutation(item.id);
            setOfflineQueue(latestList);
            droppedCount += 1;
            notify(
              'warning',
              `Không thể đồng bộ mục "${item.label}": ${
                err instanceof Error ? err.message : 'Máy chủ từ chối.'
              }`,
            );
          }
        }
        if (syncedCount > 0) {
          notify(
            'success',
            `Đã tự đồng bộ bù ${syncedCount} thay đổi ngoại tuyến lên máy chủ SQLite nhà trường.`,
          );
        } else if (!silent && droppedCount === 0 && latestList.length > 0) {
          notify('warning', 'Máy chủ nội bộ vẫn chưa phản hồi. Hàng đợi sẽ tự thử lại khi có Wi-Fi.');
        }
        if (droppedCount > 0) {
          void refreshFromServer(true);
        }
      } finally {
        flushingQueueRef.current = false;
        setFlushingOfflineQueue(false);
      }
    },
    [workspaceMode, currentUserId, notify, refreshFromServer],
  );

  // Real-time multi-device LAN sync ONLY in School mode (Solo mode stays 100% private on-device)
  useEffect(() => {
    if (workspaceMode !== 'school' || !currentUserId) {
      setLanLiveConnected(false);
      return;
    }
    const unsubscribe = subscribeLanEvents(
      (evt) => {
        if (evt.type === 'state:updated' && evt.revision && evt.revision > lanRevisionRef.current) {
          void refreshFromServer(true);
        }
      },
      (connected) => {
        setLanLiveConnected(connected);
      },
    );
    return unsubscribe;
  }, [workspaceMode, currentUserId, refreshFromServer]);

  // Auto-replay offline queue when browser goes online or LAN SSE reconnects
  useEffect(() => {
    if (workspaceMode !== 'school' || !currentUserId) return;
    if (lanLiveConnected && offlineQueue.length > 0) {
      void flushOfflineQueue(true);
    }
  }, [workspaceMode, currentUserId, lanLiveConnected, offlineQueue.length, flushOfflineQueue]);

  useEffect(() => {
    if (workspaceMode !== 'school' || !currentUserId) return;
    const handleOnline = () => {
      void flushOfflineQueue(true);
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [workspaceMode, currentUserId, flushOfflineQueue]);

  // Idle Auto-Lock Timer (protects student data when teacher steps away from classroom PC)
  useEffect(() => {
    if (!currentUser || !db || idleLockMinutes <= 0 || isScreenLocked) return;
    let timerId: number | null = null;

    const resetTimer = () => {
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        setIsScreenLocked(true);
      }, idleLockMinutes * 60_000);
    };

    const events: (keyof WindowEventMap)[] = [
      'mousemove',
      'keydown',
      'mousedown',
      'touchstart',
      'scroll',
    ];
    events.forEach((evt) => window.addEventListener(evt, resetTimer, { passive: true }));
    resetTimer();

    return () => {
      if (timerId !== null) window.clearTimeout(timerId);
      events.forEach((evt) => window.removeEventListener(evt, resetTimer));
    };
  }, [currentUser, db, idleLockMinutes, isScreenLocked]);

  // Enter Model 2: School LAN Mode
  const handleAuthSuccess = useCallback(
    (auth: LanAuthSuccess) => {
      setWorkspaceMode('school');
      setAuthToken(auth.token);
      setDb(auth.state);
      setCurrentUserId(auth.user.id);
      setLanRevision(auth.revision);
      setDbStats(auth.dbStats || null);
      setIsScreenLocked(false);
      setPasswordBannerDismissed(false);
      setAdminPreferredSubTab(null);
      setActiveTab('overview');
      void saveDatabaseState(auth.state);
      if (auth.user.role === 'ADMIN_BGH') {
        void fetchLanState()
          .then((res) => {
            setServerBackups(res.backups || []);
            if (res.dbStats) setDbStats(res.dbStats);
          })
          .catch(() => {
            // non-fatal
          });
      } else {
        setServerBackups([]);
      }
      notify('success', `Chào mừng ${auth.user.fullName} — đang dùng Mô hình Toàn trường (LAN).`);
    },
    [notify],
  );

  // Enter Model 1: Solo Private Teacher Mode (zero school server sync)
  const handleSoloAuthSuccess = useCallback(
    (soloDb: AppDatabaseState) => {
      setWorkspaceMode('solo');
      setAuthToken(null);
      setServerBackups([]);
      setDbStats(null);
      setLanLiveConnected(false);
      setIsScreenLocked(false);
      setPasswordBannerDismissed(false);
      setAdminPreferredSubTab(null);
      setDb(soloDb);
      setCurrentUserId(soloDb.teachers[0]?.id || null);
      setActiveTab('overview');
      void saveSoloDatabase(soloDb);
      // Acquire ephemeral scoped AI helper token in background (never grants school DB access; safe to fail offline)
      void requestSoloAiSession();
      notify(
        'success',
        `Đã mở sổ cá nhân của ${soloDb.teachers[0]?.fullName || 'giáo viên'} (lưu riêng trên thiết bị này).`,
      );
    },
    [notify],
  );

  const handleLogout = useCallback(() => {
    void logoutLan();
    setCurrentUserId(null);
    setDb(null);
    setServerBackups([]);
    setDbStats(null);
    setLanLiveConnected(false);
    setIsScreenLocked(false);
    setFocusedReportStudentId(null);
    setAdminPreferredSubTab(null);
    void Promise.all([loadPublicBootstrap(), refreshSoloSummary()]);
  }, [loadPublicBootstrap, refreshSoloSummary]);

  // Dual-mode mutation dispatcher:
  // - Solo mode: commits privately to isolated IndexedDB (zero traffic to school server)
  // - School mode: commits authoritatively to School LAN server + SSE broadcast
  //   (automatically queues operational writes into IndexedDB if school Wi-Fi drops)
  const sendMutation = useCallback(
    async (
      type: string,
      payload?: Record<string, unknown>,
      optimisticUpdater?: (prev: AppDatabaseState) => AppDatabaseState,
      soloAudit?: { action: string; target: string; detail: string },
    ): Promise<boolean> => {
      if (workspaceMode === 'solo') {
        setDb((prev) => {
          if (!prev || !optimisticUpdater) return prev;
          let next = optimisticUpdater(prev);
          const owner = next.teachers[0];
          if (soloAudit && owner) {
            next = {
              ...next,
              auditLogs: [
                ...next.auditLogs.slice(-199),
                {
                  id: generateId('aud'),
                  timestamp: new Date().toISOString(),
                  actorId: owner.id,
                  actorName: owner.fullName,
                  actorRole: owner.role,
                  action: soloAudit.action,
                  target: soloAudit.target,
                  detail: soloAudit.detail,
                },
              ],
            };
          }
          void saveSoloDatabase(next);
          return next;
        });
        return true;
      }

      if (optimisticUpdater) {
        setDb((prev) => (prev ? optimisticUpdater(prev) : prev));
      }
      try {
        const res = await mutateLan(type, payload);
        setDb(res.state);
        setLanRevision(res.revision);
        if (res.dbStats) setDbStats(res.dbStats);
        void saveDatabaseState(res.state);
        return true;
      } catch (err) {
        if (
          err instanceof LanApiError &&
          err.isNetworkError &&
          type in OFFLINE_QUEUEABLE_TYPES
        ) {
          const updatedQueue = await enqueueOfflineMutation(
            type,
            payload,
            OFFLINE_QUEUEABLE_TYPES[type],
          );
          setOfflineQueue(updatedQueue);
          notify(
            'warning',
            `Mất Wi-Fi nội bộ — đã lưu "${OFFLINE_QUEUEABLE_TYPES[type]}" vào Hàng đợi ngoại tuyến (${updatedQueue.length} mục) để tự đồng bộ bù.`,
          );
          return true;
        }
        notify(
          'error',
          err instanceof Error ? err.message : 'Thao tác chưa được máy chủ chấp nhận.',
        );
        void refreshFromServer(true);
        return false;
      }
    },
    [workspaceMode, notify, refreshFromServer],
  );

  const handleToggleTheme = useCallback(() => {
    setDeviceTheme((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      try {
        window.localStorage.setItem('edupulse_device_theme', next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  // Derived counters for layout indicators
  const { urgentOpenCount, pendingOfflineAiCount } = useMemo(() => {
    if (!db || !currentUser) return { urgentOpenCount: 0, pendingOfflineAiCount: 0 };
    const accessibleIds = new Set(getAccessibleClasses(currentUser, db.classes).map((c) => c.id));
    const activeStudentIds = new Set(
      db.students.filter((s) => s.status === 'active').map((s) => s.id),
    );
    const scoped = db.dailyLogs.filter(
      (l) => accessibleIds.has(l.classId) && activeStudentIds.has(l.studentId),
    );
    return {
      urgentOpenCount: scoped.filter((l) => l.urgentAction && l.resolutionStatus === 'open').length,
      pendingOfflineAiCount: scoped.filter((l) => l.aiStatus === 'pending_offline').length,
    };
  }, [db, currentUser]);

  // Domain handlers (automatically route to Solo Private DB or School LAN Server)
  const handleAddLog = useCallback(
    (log: DailyLog) => {
      void sendMutation(
        'ADD_LOG',
        { log },
        (prev) => ({
          ...prev,
          dailyLogs: [log, ...prev.dailyLogs],
        }),
        {
          action: 'GHI NHẬN NGÀY',
          target: log.subjectName,
          detail: `Thêm nhật ký (${log.sentiment}${log.urgentAction ? ', xử lý ngay' : ''}).`,
        },
      );
    },
    [sendMutation],
  );

  const handleAddLogsBatch = useCallback(
    (logs: DailyLog[]) => {
      if (logs.length === 0) return;
      void sendMutation(
        'ADD_LOGS_BATCH',
        { logs },
        (prev) => ({
          ...prev,
          dailyLogs: [...logs, ...prev.dailyLogs],
        }),
        {
          action: 'GHI NHẬN HÀNG LOẠT',
          target: `${logs.length} học sinh`,
          detail: `Lưu đồng loạt ${logs.length} ghi nhận trong ngày.`,
        },
      );
    },
    [sendMutation],
  );

  const handleUpsertAttendance = useCallback(
    (records: AttendanceRecord[]) => {
      if (records.length === 0) return;
      void sendMutation(
        'UPSERT_ATTENDANCE',
        { records },
        (prev) => {
          const map = new Map(
            (prev.attendance || []).map((a) => [`${a.studentId}__${a.date}`, a]),
          );
          for (const rec of records) {
            const key = `${rec.studentId}__${rec.date}`;
            const existing = map.get(key);
            map.set(key, existing ? { ...rec, id: existing.id } : rec);
          }
          return { ...prev, attendance: Array.from(map.values()) };
        },
        records.length > 1
          ? {
              action: 'ĐIỂM DANH LỚP',
              target: records[0].date,
              detail: `Cập nhật chuyên cần cho ${records.length} học sinh.`,
            }
          : undefined,
      );
    },
    [sendMutation],
  );

  const handleUpdateLog = useCallback(
    (updated: DailyLog) => {
      void sendMutation('UPDATE_LOG', { log: updated }, (prev) => ({
        ...prev,
        dailyLogs: prev.dailyLogs.map((l) => (l.id === updated.id ? updated : l)),
      }));
    },
    [sendMutation],
  );

  const handleResolveLog = useCallback(
    (logId: string, note: string) => {
      void sendMutation(
        'RESOLVE_LOG',
        { logId, note },
        (prev) => ({
          ...prev,
          dailyLogs: prev.dailyLogs.map((l) =>
            l.id === logId ? { ...l, resolutionStatus: 'resolved', resolvedNote: note } : l,
          ),
        }),
        { action: 'XỬ LÝ CẢNH BÁO', target: logId, detail: note },
      ).then((ok) => {
        if (ok) notify('success', 'Đã đánh dấu xử lý xong sự vụ ưu tiên.');
      });
    },
    [sendMutation, notify],
  );

  const handleDeleteLog = useCallback(
    (logId: string) => {
      void sendMutation('DELETE_LOG', { logId }, (prev) => ({
        ...prev,
        dailyLogs: prev.dailyLogs.filter((l) => l.id !== logId),
      })).then((ok) => {
        if (ok) notify('info', 'Đã xóa bản ghi nhật ký.');
      });
    },
    [sendMutation, notify],
  );

  const handleUpsertGrades = useCallback(
    (records: GradeRecord[]) => {
      if (records.length === 0) return;
      void sendMutation(
        'UPSERT_GRADES',
        { records },
        (prev) => {
          const map = new Map(
            prev.grades.map((g) => [`${g.studentId}__${g.subjectId}__${g.term}`, g]),
          );
          for (const rec of records) {
            const key = `${rec.studentId}__${rec.subjectId}__${rec.term}`;
            const existing = map.get(key);
            map.set(key, existing ? { ...rec, id: existing.id } : rec);
          }
          return { ...prev, grades: Array.from(map.values()) };
        },
        records.length > 1
          ? {
              action: 'ĐỒNG BỘ ĐIỂM',
              target: `${records.length} học sinh`,
              detail: 'Cập nhật sổ điểm hàng loạt.',
            }
          : undefined,
      );
    },
    [sendMutation],
  );

  const handleUpdateSubject = useCallback(
    (subject: Subject) => {
      void sendMutation(
        'UPDATE_SUBJECT',
        { subject },
        (prev) => ({
          ...prev,
          subjects: prev.subjects.map((s) => (s.id === subject.id ? subject : s)),
          grades: prev.grades.map((g) => {
            if (g.subjectId !== subject.id) return g;
            if (subject.evaluationType === 'qualitative') {
              return {
                ...g,
                average: null,
                qualitativeResult: g.qualitativeResult || 'Đạt',
              };
            }
            return {
              ...g,
              average: computeWeightedAverage(g.scores || {}, subject),
            };
          }),
        }),
        {
          action: 'CẬP NHẬT TIÊU CHÍ',
          target: subject.name,
          detail: `Tùy chỉnh ${subject.criteria.length} tiêu chí đánh giá.`,
        },
      );
    },
    [sendMutation],
  );

  const handleAddSubject = useCallback(
    (subject: Subject) => {
      void sendMutation(
        'ADD_SUBJECT',
        { subject },
        (prev) => ({
          ...prev,
          subjects: [...prev.subjects, subject],
        }),
        { action: 'THÊM MÔN HỌC', target: subject.name, detail: `Tạo môn ${subject.name}.` },
      );
    },
    [sendMutation],
  );

  const handleAddParentMessage = useCallback(
    (record: ParentMessageRecord) => {
      void sendMutation(
        'ADD_PARENT_MESSAGE',
        { record },
        (prev) => ({
          ...prev,
          parentMessages: [record, ...prev.parentMessages],
        }),
        {
          action: 'LIÊN HỆ PHỤ HUYNH',
          target: record.channel.toUpperCase(),
          detail: record.subject,
        },
      );
    },
    [sendMutation],
  );

  const handleAddGradeLevel = useCallback(
    (gl: GradeLevel) => {
      void sendMutation(
        'ADD_GRADE_LEVEL',
        { gradeLevel: gl },
        (prev) => ({
          ...prev,
          gradeLevels: [...prev.gradeLevels, gl],
        }),
        { action: 'THÊM KHỐI HỌC', target: gl.name, detail: `Cấp học: ${gl.stage}` },
      );
    },
    [sendMutation],
  );

  const handleDeleteGradeLevel = useCallback(
    (id: string) => {
      void sendMutation('DELETE_GRADE_LEVEL', { id }, (prev) => ({
        ...prev,
        gradeLevels: prev.gradeLevels.filter((g) => g.id !== id),
      }));
    },
    [sendMutation],
  );

  const handleAddClass = useCallback(
    (cls: Classroom) => {
      void sendMutation(
        'ADD_CLASS',
        { classroom: cls },
        (prev) => ({
          ...prev,
          classes: [...prev.classes, cls],
          teachers: cls.homeroomTeacherId
            ? prev.teachers.map((t) =>
                t.id === cls.homeroomTeacherId ? { ...t, homeroomClassId: cls.id } : t,
              )
            : prev.teachers,
        }),
        { action: 'THÊM LỚP HỌC', target: cls.name, detail: `Tạo lớp ${cls.name}` },
      );
    },
    [sendMutation],
  );

  const handleUpdateClass = useCallback(
    (cls: Classroom) => {
      void sendMutation('UPDATE_CLASS', { classroom: cls }, (prev) => ({
        ...prev,
        classes: prev.classes.map((c) => (c.id === cls.id ? cls : c)),
        teachers: prev.teachers.map((t) => {
          if (t.id === cls.homeroomTeacherId) return { ...t, homeroomClassId: cls.id };
          if (t.homeroomClassId === cls.id && t.id !== cls.homeroomTeacherId) {
            return { ...t, homeroomClassId: null };
          }
          return t;
        }),
      }));
    },
    [sendMutation],
  );

  const handleDeleteClass = useCallback(
    (id: string) => {
      void sendMutation('DELETE_CLASS', { id }, (prev) => {
        const removedStudentIds = new Set(
          prev.students.filter((s) => s.classId === id).map((s) => s.id),
        );
        return {
          ...prev,
          classes: prev.classes.filter((c) => c.id !== id),
          students: prev.students.filter((s) => s.classId !== id),
          grades: prev.grades.filter((g) => g.classId !== id && !removedStudentIds.has(g.studentId)),
          attendance: (prev.attendance || []).filter(
            (a) => a.classId !== id && !removedStudentIds.has(a.studentId),
          ),
          dailyLogs: prev.dailyLogs.filter(
            (l) => l.classId !== id && !removedStudentIds.has(l.studentId),
          ),
          parentMessages: prev.parentMessages.filter(
            (m) => m.classId !== id && !removedStudentIds.has(m.studentId),
          ),
          teachers: prev.teachers.map((t) => ({
            ...t,
            homeroomClassId: t.homeroomClassId === id ? null : t.homeroomClassId,
            assignments: t.assignments.filter((a) => a.classId !== id),
          })),
        };
      });
    },
    [sendMutation],
  );

  const handleUpsertStudent = useCallback(
    (student: Student) => {
      void sendMutation('UPSERT_STUDENT', { student }, (prev) => {
        const exists = prev.students.some((s) => s.id === student.id);
        return {
          ...prev,
          students: exists
            ? prev.students.map((s) => (s.id === student.id ? student : s))
            : [...prev.students, student],
        };
      });
    },
    [sendMutation],
  );

  const handleBulkAddStudents = useCallback(
    (newStudents: Student[], classId: string) => {
      void sendMutation(
        'BULK_ADD_STUDENTS',
        { students: newStudents, classId },
        (prev) => {
          const existingCodes = new Set(
            prev.students.filter((s) => s.classId === classId).map((s) => s.code.toLowerCase()),
          );
          const merged = [...prev.students];
          for (const ns of newStudents) {
            if (existingCodes.has(ns.code.toLowerCase())) {
              const idx = merged.findIndex(
                (s) => s.classId === classId && s.code.toLowerCase() === ns.code.toLowerCase(),
              );
              if (idx >= 0) {
                merged[idx] = { ...merged[idx], ...ns, id: merged[idx].id };
              }
            } else {
              merged.push(ns);
            }
          }
          return { ...prev, students: merged };
        },
        {
          action: 'NHẬP EXCEL HỌC SINH',
          target: classId,
          detail: `Đồng bộ ${newStudents.length} hồ sơ học sinh từ Excel.`,
        },
      );
    },
    [sendMutation],
  );

  const handleDeleteStudent = useCallback(
    (studentId: string) => {
      void sendMutation('DELETE_STUDENT', { studentId }, (prev) => ({
        ...prev,
        students: prev.students.filter((s) => s.id !== studentId),
        grades: prev.grades.filter((g) => g.studentId !== studentId),
        attendance: (prev.attendance || []).filter((a) => a.studentId !== studentId),
        dailyLogs: prev.dailyLogs.filter((l) => l.studentId !== studentId),
        parentMessages: prev.parentMessages.filter((m) => m.studentId !== studentId),
      }));
    },
    [sendMutation],
  );

  const handleUpdateSchoolConfig = useCallback(
    (config: SchoolConfig) => {
      void sendMutation(
        'UPDATE_SCHOOL_CONFIG',
        { config },
        (prev) => ({
          ...prev,
          schoolConfig: config,
        }),
        {
          action: 'TÙY BIẾN GIAO DIỆN',
          target: config.schoolName,
          detail: `Cập nhật tên sổ & màu chủ đạo ${config.primaryColor}.`,
        },
      );
    },
    [sendMutation],
  );

  const handleUpsertTeacher = useCallback(
    (teacher: TeacherAccount, newPassword?: string) => {
      void sendMutation('UPSERT_TEACHER', { teacher, newPassword }, (prev) => {
        const exists = prev.teachers.some((t) => t.id === teacher.id);
        const nextTeachers = (exists
          ? prev.teachers.map((t) => (t.id === teacher.id ? teacher : t))
          : [...prev.teachers, teacher]
        ).map((t) => {
          if (
            teacher.homeroomClassId &&
            t.id !== teacher.id &&
            t.homeroomClassId === teacher.homeroomClassId
          ) {
            return { ...t, homeroomClassId: null };
          }
          return t;
        });
        const nextClasses = prev.classes.map((c) => {
          if (teacher.homeroomClassId && c.id === teacher.homeroomClassId) {
            return { ...c, homeroomTeacherId: teacher.id };
          }
          if (c.homeroomTeacherId === teacher.id && c.id !== teacher.homeroomClassId) {
            return { ...c, homeroomTeacherId: null };
          }
          return c;
        });
        return {
          ...prev,
          teachers: nextTeachers,
          classes: nextClasses,
        };
      });
    },
    [sendMutation],
  );

  const handleReplaceDatabase = useCallback(
    (nextState: AppDatabaseState) => {
      if (workspaceMode === 'solo') {
        const currentOwner = db?.teachers[0];
        const safeOwner: TeacherAccount = currentOwner
          ? {
              ...currentOwner,
              role: 'ADMIN_BGH',
              active: true,
            }
          : {
              ...(nextState.teachers[0] || {
                id: 'gv_solo_owner',
                code: 'CANHAN',
                fullName: 'Giáo viên',
                username: 'canhan',
                passwordHash: '',
                passwordSalt: '',
                role: 'ADMIN_BGH',
                active: true,
                homeroomClassId: null,
                assignments: [],
                phone: '',
                email: '',
                createdAt: new Date().toISOString(),
                lastLoginAt: new Date().toISOString(),
              }),
              role: 'ADMIN_BGH',
              active: true,
            };
        const soloNext: AppDatabaseState = {
          ...nextState,
          teachers: [safeOwner],
          attendance: Array.isArray(nextState.attendance) ? nextState.attendance : [],
        };
        setDb(soloNext);
        setCurrentUserId(safeOwner.id);
        void saveSoloDatabase(soloNext);
        return;
      }

      void sendMutation('REPLACE_DATABASE', { state: nextState }).then((ok) => {
        if (ok) {
          void refreshFromServer(true);
        }
      });
    },
    [workspaceMode, db, sendMutation, refreshFromServer],
  );

  const handleResetDemoData = useCallback(async () => {
    if (workspaceMode === 'solo' && db) {
      const owner = db.teachers[0];
      const fresh = await createSoloDatabase({
        fullName: owner?.fullName || 'Cô Trần Thị Lan Anh',
        workspaceName: db.schoolConfig.schoolName,
        password: 'temp',
        includeSampleData: true,
      });
      // Preserve existing solo password hash/salt
      if (owner?.passwordHash && owner?.passwordSalt) {
        fresh.teachers[0].passwordHash = owner.passwordHash;
        fresh.teachers[0].passwordSalt = owner.passwordSalt;
      }
      await saveSoloDatabase(fresh);
      setDb(fresh);
      setCurrentUserId(fresh.teachers[0].id);
      notify('success', 'Đã nạp lại 3 lớp mẫu vào sổ cá nhân của bạn.');
      return;
    }

    const ok = await sendMutation('RESET_DEMO_DATA');
    if (ok) {
      await refreshFromServer(true);
      notify('success', 'Đã khôi phục toàn bộ dữ liệu mẫu năm học mới trên máy chủ trường.');
    }
  }, [workspaceMode, db, sendMutation, refreshFromServer, notify]);

  const handleCreateEmptySoloWorkspace = useCallback(async () => {
    if (workspaceMode !== 'solo' || !db) return;
    const owner = db.teachers[0];
    const fresh = await createSoloDatabase({
      fullName: owner?.fullName || 'Giáo viên',
      workspaceName: db.schoolConfig.schoolName,
      password: 'temp',
      includeSampleData: false,
    });
    if (owner?.passwordHash && owner?.passwordSalt) {
      fresh.teachers[0].passwordHash = owner.passwordHash;
      fresh.teachers[0].passwordSalt = owner.passwordSalt;
    }
    await saveSoloDatabase(fresh);
    setDb(fresh);
    setCurrentUserId(fresh.teachers[0].id);
    notify('success', 'Đã tạo sổ cá nhân trống sạch, sẵn sàng nhập danh sách lớp của bạn.');
  }, [workspaceMode, db, notify]);

  const handleChangeSoloPassword = useCallback(
    async (oldPassword: string, newPassword: string) => {
      if (!db) return;
      const updated = await updateSoloPassword(db, oldPassword, newPassword);
      setDb(updated);
    },
    [db],
  );

  const handleCreateServerBackup = useCallback(async () => {
    try {
      const res = await createServerBackupLan();
      setServerBackups(res.backups);
      notify('success', `Đã tạo bản sao lưu trên máy chủ: ${res.backup.filename}`);
    } catch (err) {
      notify(
        'error',
        err instanceof Error ? err.message : 'Không thể tạo bản sao lưu trên máy chủ.',
      );
    }
  }, [notify]);

  const handleRestoreServerBackup = useCallback(
    async (filename: string) => {
      try {
        const res = await restoreServerBackupLan(filename);
        setDb(res.state);
        setLanRevision(res.revision);
        setServerBackups(res.backups);
        if (res.dbStats) setDbStats(res.dbStats);
        void saveDatabaseState(res.state);
        notify('success', `Đã khôi phục dữ liệu toàn trường từ bản sao lưu ${filename}.`);
      } catch (err) {
        notify(
          'error',
          err instanceof Error ? err.message : 'Không thể khôi phục bản sao lưu này.',
        );
      }
    },
    [notify],
  );

  const handleToggleGradeLock = useCallback(
    (term: AcademicTerm, locked: boolean, reason: string) => {
      const actorName = currentUser?.fullName || 'Ban Giám Hiệu';
      void sendMutation(
        'TOGGLE_GRADE_LOCK',
        { term, locked, reason },
        (prev) => ({
          ...prev,
          schoolConfig: {
            ...prev.schoolConfig,
            gradeLocks: {
              ...(prev.schoolConfig.gradeLocks || {}),
              [term]: {
                locked,
                lockedBy: actorName,
                lockedAt: new Date().toISOString(),
                reason: reason.trim(),
              },
            },
          },
        }),
        {
          action: locked ? 'KHÓA SỔ ĐIỂM' : 'MỞ KHÓA SỔ ĐIỂM',
          target: term === 'HK1' ? 'Học kỳ 1' : 'Học kỳ 2',
          detail: reason.trim() || (locked ? 'Chốt điểm học kỳ.' : 'Mở khóa cập nhật điểm.'),
        },
      ).then((ok) => {
        if (ok) {
          notify(
            locked ? 'info' : 'success',
            locked
              ? `Đã khóa sổ điểm ${term === 'HK1' ? 'Học kỳ 1' : 'Học kỳ 2'} (chỉ đọc).`
              : `Đã mở khóa sổ điểm ${term === 'HK1' ? 'Học kỳ 1' : 'Học kỳ 2'}.`,
          );
        }
      });
    },
    [currentUser, sendMutation, notify],
  );

  const handleImportClassHandover = useCallback(
    async (pkg: ClassHandoverPackage) => {
      if (workspaceMode === 'solo') {
        if (!db) return;
        const { nextState, summary } = mergeClassHandoverIntoSoloState(db, pkg);
        const owner = nextState.teachers[0];
        const withAudit: AppDatabaseState = owner
          ? {
              ...nextState,
              auditLogs: [
                ...nextState.auditLogs.slice(-199),
                {
                  id: generateId('aud'),
                  timestamp: new Date().toISOString(),
                  actorId: owner.id,
                  actorName: owner.fullName,
                  actorRole: owner.role,
                  action: 'NHẬP BÀN GIAO LỚP',
                  target: pkg.classroom.name,
                  detail: summary,
                },
              ],
            }
          : nextState;
        await saveSoloDatabase(withAudit);
        setDb(withAudit);
        notify('success', summary);
        return;
      }

      const ok = await sendMutation('IMPORT_CLASS_HANDOVER', { pkg });
      if (ok) {
        notify(
          'success',
          `Đã nhập gói bàn giao lớp ${pkg.classroom.name} (${pkg.students.length} học sinh) vào máy chủ trường.`,
        );
      }
    },
    [workspaceMode, db, sendMutation, notify],
  );

  const handleArchiveAndPromote = useCallback(
    async (payload: {
      nextAcademicYear: string;
      note: string;
      resetYearData: boolean;
      promotionMap: Record<string, string>;
    }) => {
      if (workspaceMode !== 'school') return;
      const ok = await sendMutation('ARCHIVE_AND_PROMOTE_YEAR', payload);
      if (ok) {
        notify(
          'success',
          `Đã đóng sổ lưu trữ năm học cũ và chuyển sang năm học mới ${payload.nextAcademicYear}.`,
        );
      }
    },
    [workspaceMode, sendMutation, notify],
  );

  const handleChangeIdleLockMinutes = useCallback((mins: number) => {
    setIdleLockMinutes(mins);
    try {
      window.localStorage.setItem('edupulse_idle_lock_minutes', String(mins));
    } catch {
      // ignore storage errors
    }
  }, []);

  const handleVerifyUnlockPassword = useCallback(
    async (password: string) => {
      if (workspaceMode === 'solo') {
        if (!db) throw new Error('Không tìm thấy dữ liệu sổ cá nhân.');
        const ok = await verifySoloUnlock(db, password);
        if (!ok) {
          throw new Error('Mật khẩu mở khóa sổ cá nhân chưa chính xác.');
        }
        return;
      }
      await verifyUnlockLan(password);
    },
    [workspaceMode, db],
  );

  const handleGoToChangePassword = useCallback(() => {
    setAdminPreferredSubTab('security');
    setActiveTab('admin');
  }, []);

  const handlePasswordChanged = useCallback(() => {
    setPasswordBannerDismissed(true);
    setDb((prev) =>
      prev && currentUserId
        ? {
            ...prev,
            teachers: prev.teachers.map((t) =>
              t.id === currentUserId ? { ...t, mustChangePassword: false } : t,
            ),
          }
        : prev,
    );
    if (workspaceMode === 'school') {
      void refreshFromServer(true);
    }
  }, [currentUserId, workspaceMode, refreshFromServer]);

  const handleOpenStudentReport = useCallback((studentId: string) => {
    setFocusedReportStudentId(studentId);
    setActiveTab('reports');
  }, []);

  const handleToggleFontScale = useCallback(() => {
    setFontScale((prev) => {
      const next = prev === 'large' ? 'normal' : 'large';
      try {
        window.localStorage.setItem('edupulse_font_scale', next);
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleSelectActiveClassId = useCallback(
    (classId: string) => {
      updateTeacherPrefs((prev) => ({ ...prev, lastClassId: classId }));
    },
    [updateTeacherPrefs],
  );

  const handleJumpToClassView = useCallback(
    (tab: NavTabId, classId: string, logsSubTab?: 'logs' | 'attendance' | 'seating') => {
      if (classId) {
        updateTeacherPrefs((prev) => ({ ...prev, lastClassId: classId }));
      }
      if (tab === 'logs' && logsSubTab) {
        setLogsInitialSubTab(logsSubTab);
      }
      setActiveTab(tab);
    },
    [updateTeacherPrefs],
  );

  const handleAddQuickPreset = useCallback(
    (label: string, template: string, sentiment: LogSentiment) => {
      updateTeacherPrefs((prev) => ({
        ...prev,
        quickPresets: [...prev.quickPresets, createQuickPreset(label, template, sentiment)],
      }));
    },
    [updateTeacherPrefs],
  );

  const handleDeleteQuickPreset = useCallback(
    (id: string) => {
      updateTeacherPrefs((prev) => ({
        ...prev,
        quickPresets: prev.quickPresets.filter((p) => p.id !== id),
      }));
    },
    [updateTeacherPrefs],
  );

  const handleSaveSeatingConfig = useCallback(
    (classId: string, config: ClassSeatingConfig) => {
      updateTeacherPrefs((prev) => ({
        ...prev,
        seatingByClass: { ...prev.seatingByClass, [classId]: config },
      }));
    },
    [updateTeacherPrefs],
  );

  const handleSaveTimetable = useCallback(
    (slots: TimetableSlot[]) => {
      updateTeacherPrefs((prev) => ({ ...prev, timetable: slots }));
    },
    [updateTeacherPrefs],
  );

  const handleAddReminder = useCallback(
    (text: string) => {
      updateTeacherPrefs((prev) => ({
        ...prev,
        reminders: [createReminder(text), ...prev.reminders].slice(0, 30),
      }));
    },
    [updateTeacherPrefs],
  );

  const handleToggleReminder = useCallback(
    (id: string) => {
      updateTeacherPrefs((prev) => ({
        ...prev,
        reminders: prev.reminders.map((r) => (r.id === id ? { ...r, done: !r.done } : r)),
      }));
    },
    [updateTeacherPrefs],
  );

  const handleDeleteReminder = useCallback(
    (id: string) => {
      updateTeacherPrefs((prev) => ({
        ...prev,
        reminders: prev.reminders.filter((r) => r.id !== id),
      }));
    },
    [updateTeacherPrefs],
  );

  const handleSaveReportComment = useCallback(
    (studentId: string, comment: string) => {
      updateTeacherPrefs((prev) => ({
        ...prev,
        reportComments: { ...prev.reportComments, [studentId]: comment },
      }));
    },
    [updateTeacherPrefs],
  );

  const handleResetReportComments = useCallback(
    (studentIds: string[]) => {
      updateTeacherPrefs((prev) => {
        const next = { ...prev.reportComments };
        for (const id of studentIds) {
          delete next[id];
        }
        return { ...prev, reportComments: next };
      });
    },
    [updateTeacherPrefs],
  );

  const handleSelectTab = useCallback((tab: NavTabId) => {
    setFocusedReportStudentId(null);
    setActiveTab(tab);
  }, []);

  const activeStudent360: Student | null = useMemo(() => {
    if (!db || !student360Id) return null;
    return db.students.find((s) => s.id === student360Id) || null;
  }, [db, student360Id]);

  const accessibleClassesForModal = useMemo(() => {
    if (!db || !currentUser) return [];
    return getAccessibleClasses(currentUser, db.classes);
  }, [db, currentUser]);

  if (!bootstrap && !db) {
    return (
      <div className="min-h-screen bg-[#FAF9F6] dark:bg-[#0B1120] flex items-center justify-center gap-3 text-sm text-stone-600 dark:text-slate-300">
        <Loader2 className="w-5 h-5 animate-spin text-indigo-700 dark:text-indigo-400" />
        <span>Đang khởi tạo ứng dụng...</span>
      </div>
    );
  }

  return (
    <>
      {!currentUser || !db ? (
        <LoginView
          schoolConfig={{ ...bootstrap!.schoolConfig, themeMode: deviceTheme }}
          classes={bootstrap!.classes}
          subjects={bootstrap!.subjects}
          soloSummary={soloSummary}
          initialMode={workspaceMode}
          onAuthSuccess={handleAuthSuccess}
          onSoloAuthSuccess={handleSoloAuthSuccess}
          onToggleTheme={handleToggleTheme}
        />
      ) : (
        <Layout
          workspaceMode={workspaceMode}
          schoolConfig={{ ...db.schoolConfig, themeMode: deviceTheme }}
          currentUser={currentUser}
          activeTab={activeTab}
          urgentOpenCount={urgentOpenCount}
          pendingOfflineAiCount={pendingOfflineAiCount}
          offlineQueueCount={workspaceMode === 'school' ? offlineQueue.length : 0}
          flushingOfflineQueue={flushingOfflineQueue}
          showDefaultPasswordBanner={
            workspaceMode === 'school' &&
            Boolean(currentUser.mustChangePassword) &&
            !passwordBannerDismissed
          }
          onFlushOfflineQueue={() => void flushOfflineQueue(false)}
          onDismissPasswordBanner={() => setPasswordBannerDismissed(true)}
          onGoToChangePassword={handleGoToChangePassword}
          onLockScreen={() => setIsScreenLocked(true)}
          fontScale={fontScale}
          onOpenQuickSearch={() => setQuickSearchOpen(true)}
          onToggleFontScale={handleToggleFontScale}
          onSelectTab={handleSelectTab}
          onToggleTheme={handleToggleTheme}
          onLogout={handleLogout}
        >
          {activeTab === 'overview' && (
            <OverviewDashboard
              workspaceMode={workspaceMode}
              db={db}
              currentUser={currentUser}
              timetable={teacherPrefs.timetable}
              reminders={teacherPrefs.reminders}
              onNavigate={handleSelectTab}
              onJumpToClassView={handleJumpToClassView}
              onOpenStudentReport={handleOpenStudentReport}
              onOpenStudent360={(stu) => setStudent360Id(stu.id)}
              onOpenTimetable={() => setTimetableOpen(true)}
              onAddReminder={handleAddReminder}
              onToggleReminder={handleToggleReminder}
              onDeleteReminder={handleDeleteReminder}
              onResolveLog={handleResolveLog}
            />
          )}

          {activeTab === 'logs' && (
            <DailyLogsView
              db={db}
              currentUser={currentUser}
              controlledClassId={teacherPrefs.lastClassId || undefined}
              initialViewMode={logsInitialSubTab}
              quickPresets={teacherPrefs.quickPresets}
              seatingByClass={teacherPrefs.seatingByClass}
              onSelectClassId={handleSelectActiveClassId}
              onAddQuickPreset={handleAddQuickPreset}
              onDeleteQuickPreset={handleDeleteQuickPreset}
              onSaveSeatingConfig={handleSaveSeatingConfig}
              onOpenStudent360={(stu) => setStudent360Id(stu.id)}
              onAddLog={handleAddLog}
              onAddLogsBatch={handleAddLogsBatch}
              onUpdateLog={handleUpdateLog}
              onDeleteLog={handleDeleteLog}
              onUpsertAttendance={handleUpsertAttendance}
              onOpenStudentReport={handleOpenStudentReport}
              onNotify={notify}
            />
          )}

          {activeTab === 'grades' && (
            <Suspense fallback={<SectionFallback />}>
              <GradebookView
                db={db}
                currentUser={currentUser}
                controlledClassId={teacherPrefs.lastClassId || undefined}
                onSelectClassId={handleSelectActiveClassId}
                savedReportComments={teacherPrefs.reportComments}
                onSaveReportComment={handleSaveReportComment}
                onResetReportComments={handleResetReportComments}
                onOpenStudent360={(stu) => setStudent360Id(stu.id)}
                onUpsertGrades={handleUpsertGrades}
                onUpdateSubject={handleUpdateSubject}
                onAddSubject={handleAddSubject}
                onToggleGradeLock={handleToggleGradeLock}
                onNotify={notify}
              />
            </Suspense>
          )}

          {activeTab === 'reports' && (
            <Suspense fallback={<SectionFallback />}>
              <ReportsAndParentView
                db={db}
                currentUser={currentUser}
                controlledClassId={teacherPrefs.lastClassId || undefined}
                onSelectClassId={handleSelectActiveClassId}
                initialStudentId={focusedReportStudentId}
                savedReportComments={teacherPrefs.reportComments}
                onAddParentMessage={handleAddParentMessage}
                onNotify={notify}
              />
            </Suspense>
          )}

          {activeTab === 'classes' && (
            <Suspense fallback={<SectionFallback />}>
              <ClassesAndStudentsView
                db={db}
                currentUser={currentUser}
                controlledClassId={teacherPrefs.lastClassId || undefined}
                onSelectClassId={handleSelectActiveClassId}
                onOpenStudent360={(stu) => setStudent360Id(stu.id)}
                onAddGradeLevel={handleAddGradeLevel}
                onDeleteGradeLevel={handleDeleteGradeLevel}
                onAddClass={handleAddClass}
                onUpdateClass={handleUpdateClass}
                onDeleteClass={handleDeleteClass}
                onUpsertStudent={handleUpsertStudent}
                onBulkAddStudents={handleBulkAddStudents}
                onDeleteStudent={handleDeleteStudent}
                onNotify={notify}
              />
            </Suspense>
          )}

          {activeTab === 'admin' && (
            <Suspense fallback={<SectionFallback />}>
              <AdminAndBrandingView
                workspaceMode={workspaceMode}
                db={db}
                currentUser={currentUser}
                serverBackups={serverBackups}
                dbStats={dbStats}
                lanRevision={lanRevision}
                lanLiveConnected={lanLiveConnected}
                idleLockMinutes={idleLockMinutes}
                preferredSubTab={adminPreferredSubTab}
                onChangeIdleLockMinutes={handleChangeIdleLockMinutes}
                onLockScreenNow={() => setIsScreenLocked(true)}
                onUpdateSchoolConfig={handleUpdateSchoolConfig}
                onUpsertTeacher={handleUpsertTeacher}
                onReplaceDatabase={handleReplaceDatabase}
                onImportClassHandover={handleImportClassHandover}
                onArchiveAndPromote={handleArchiveAndPromote}
                onResetDemoData={handleResetDemoData}
                onCreateEmptySoloWorkspace={handleCreateEmptySoloWorkspace}
                onChangeSoloPassword={handleChangeSoloPassword}
                onRefreshFromServer={() => refreshFromServer(false)}
                onCreateServerBackup={handleCreateServerBackup}
                onRestoreServerBackup={handleRestoreServerBackup}
                onPasswordChanged={handlePasswordChanged}
                onNotify={notify}
              />
            </Suspense>
          )}
        </Layout>
      )}

      {/* Global Quick Student Search (Ctrl+K) */}
      {currentUser && db && (
        <StudentQuickSearch
          open={quickSearchOpen && !isScreenLocked}
          db={db}
          currentUser={currentUser}
          onClose={() => setQuickSearchOpen(false)}
          onSelectStudent={(stu) => setStudent360Id(stu.id)}
        />
      )}

      {/* Student 360° Slide-Over Profile Drawer */}
      {currentUser && db && (
        <Student360Drawer
          student={activeStudent360}
          db={db}
          currentUser={currentUser}
          quickPresets={teacherPrefs.quickPresets}
          onClose={() => setStudent360Id(null)}
          onAddLog={handleAddLog}
          onOpenStudentReport={handleOpenStudentReport}
          onNotify={notify}
        />
      )}

      {/* Weekly Teaching Timetable Modal */}
      {currentUser && db && (
        <TimetableModal
          open={timetableOpen && !isScreenLocked}
          classes={accessibleClassesForModal}
          subjects={db.subjects}
          primaryColor={db.schoolConfig.primaryColor || '#3730A3'}
          timetable={teacherPrefs.timetable}
          onSaveTimetable={handleSaveTimetable}
          onClose={() => setTimetableOpen(false)}
        />
      )}

      {/* Idle Privacy Lock Screen */}
      {isScreenLocked && currentUser && db && (
        <IdleLockOverlay
          workspaceMode={workspaceMode}
          schoolConfig={{ ...db.schoolConfig, themeMode: deviceTheme }}
          currentUser={currentUser}
          onVerifyPassword={handleVerifyUnlockPassword}
          onUnlocked={() => setIsScreenLocked(false)}
          onLogout={handleLogout}
        />
      )}

      {/* Toast Stack */}
      {toasts.length > 0 && (
        <div
          aria-live="polite"
          className="fixed top-4 right-4 z-50 flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)]"
        >
          {toasts.map((toast) => (
            <div
              key={toast.id}
              className={`rounded-xl border px-4 py-3 text-xs sm:text-sm font-medium shadow-md flex items-start justify-between gap-3 ${
                toast.type === 'success'
                  ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/95 text-emerald-900 dark:text-emerald-200'
                  : toast.type === 'error'
                    ? 'border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/95 text-red-900 dark:text-red-200'
                    : toast.type === 'warning'
                      ? 'border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/95 text-amber-900 dark:text-amber-200'
                      : 'border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100'
              }`}
            >
              <span className="leading-snug">{toast.message}</span>
              <button
                type="button"
                onClick={() => setToasts((prev) => prev.filter((t) => t.id !== toast.id))}
                aria-label="Đóng thông báo"
                className="shrink-0 opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
