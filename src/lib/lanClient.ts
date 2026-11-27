import type {
  ActiveSessionInfo,
  AppDatabaseState,
  AuditLogEntry,
  SchoolConfig,
  SchoolYearArchiveMeta,
  SchoolYearArchiveRecord,
  SqliteDbStats,
  TeacherAccount,
} from '../types';

export interface ServerBackupMeta {
  filename: string;
  createdAt: string;
  sizeBytes: number;
  kind?: 'json' | 'sqlite';
}

export interface BootstrapPayload {
  schoolConfig: SchoolConfig;
  classes: { id: string; name: string; gradeLevelId: string }[];
  subjects: { id: string; name: string; code: string }[];
  lanMode: boolean;
  dbEngine?: string;
  revision: number;
  serverTime: string;
}

export interface LanAuthSuccess {
  token: string;
  user: TeacherAccount;
  state: AppDatabaseState;
  revision: number;
  dbStats?: SqliteDbStats;
}

export interface LanRegisterResult {
  ok: true;
  autoApproved: boolean;
  token?: string;
  user?: TeacherAccount;
  state?: AppDatabaseState;
  revision: number;
}

export class LanApiError extends Error {
  public readonly status?: number;
  public readonly isNetworkError: boolean;

  constructor(message: string, opts?: { status?: number; isNetworkError?: boolean }) {
    super(message);
    this.name = 'LanApiError';
    this.status = opts?.status;
    this.isNetworkError = Boolean(opts?.isNetworkError);
  }
}

// Session token stored strictly in JS memory (never localStorage or sessionStorage)
let authTokenInMemory: string | null = null;

export function setAuthToken(token: string | null): void {
  authTokenInMemory = token;
}

export function getAuthToken(): string | null {
  return authTokenInMemory;
}

function authHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (authTokenInMemory) {
    headers.Authorization = `Bearer ${authTokenInMemory}`;
  }
  return headers;
}

async function safeFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(input, init);
  } catch {
    throw new LanApiError('Mất kết nối tạm thời tới máy chủ Wi-Fi nội bộ của nhà trường.', {
      isNetworkError: true,
    });
  }
}

async function parseApiResponse<T>(res: Response): Promise<T> {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new LanApiError(data.error || `Lỗi máy chủ nội bộ (${res.status})`, {
      status: res.status,
      isNetworkError: false,
    });
  }
  return data as T;
}

export async function fetchBootstrap(): Promise<BootstrapPayload> {
  const res = await safeFetch('/api/bootstrap', { cache: 'no-store' });
  return parseApiResponse<BootstrapPayload>(res);
}

export async function loginLan(username: string, password: string): Promise<LanAuthSuccess> {
  const res = await safeFetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  return parseApiResponse<LanAuthSuccess>(res);
}

export async function registerLan(payload: {
  fullName: string;
  username: string;
  password: string;
  role: 'GVCN' | 'GVBM';
  classId: string;
  subjectId: string;
  phone: string;
  email: string;
  inviteCode: string;
}): Promise<LanRegisterResult> {
  const res = await safeFetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseApiResponse<LanRegisterResult>(res);
}

export async function logoutLan(): Promise<void> {
  if (!authTokenInMemory) return;
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      headers: authHeaders(),
    });
  } catch {
    // ignore network errors on logout
  } finally {
    authTokenInMemory = null;
  }
}

export async function verifyUnlockLan(password: string): Promise<void> {
  const res = await safeFetch('/api/auth/verify-unlock', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ password }),
  });
  await parseApiResponse<{ ok: boolean }>(res);
}

export async function requestSoloAiSession(): Promise<string | null> {
  try {
    const res = await fetch('/api/auth/solo-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { token?: string };
    if (data.token) {
      authTokenInMemory = data.token;
      return data.token;
    }
    return null;
  } catch {
    return null;
  }
}

export async function changePasswordLan(oldPassword: string, newPassword: string): Promise<void> {
  const res = await safeFetch('/api/auth/change-password', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ oldPassword, newPassword }),
  });
  await parseApiResponse<{ ok: boolean }>(res);
}

export async function fetchLanState(): Promise<{
  user: TeacherAccount;
  state: AppDatabaseState;
  revision: number;
  backups: ServerBackupMeta[];
  dbStats?: SqliteDbStats;
}> {
  const res = await safeFetch('/api/state', {
    headers: authHeaders(),
    cache: 'no-store',
  });
  return parseApiResponse(res);
}

export async function mutateLan(
  type: string,
  payload?: Record<string, unknown>,
): Promise<{ state: AppDatabaseState; revision: number; dbStats?: SqliteDbStats }> {
  const res = await safeFetch('/api/sync/mutate', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ type, payload }),
  });
  return parseApiResponse(res);
}

export async function createServerBackupLan(): Promise<{
  backup: ServerBackupMeta;
  backups: ServerBackupMeta[];
}> {
  const res = await safeFetch('/api/backups', {
    method: 'POST',
    headers: authHeaders(),
  });
  return parseApiResponse(res);
}

export async function restoreServerBackupLan(filename: string): Promise<{
  state: AppDatabaseState;
  revision: number;
  backups: ServerBackupMeta[];
  dbStats?: SqliteDbStats;
}> {
  const res = await safeFetch('/api/backups/restore', {
    method: 'POST',
    headers: authHeaders(),
    body: JSON.stringify({ filename }),
  });
  return parseApiResponse(res);
}

export async function fetchAuditLogsLan(params?: {
  search?: string;
  action?: string;
  limit?: number;
}): Promise<AuditLogEntry[]> {
  const qs = new URLSearchParams();
  if (params?.search) qs.set('search', params.search);
  if (params?.action && params.action !== 'ALL') qs.set('action', params.action);
  if (params?.limit) qs.set('limit', String(params.limit));
  const res = await safeFetch(`/api/audit-logs?${qs.toString()}`, {
    headers: authHeaders(),
    cache: 'no-store',
  });
  const data = await parseApiResponse<{ logs: AuditLogEntry[] }>(res);
  return data.logs || [];
}

export async function fetchArchivesLan(): Promise<SchoolYearArchiveMeta[]> {
  const res = await safeFetch('/api/archives', {
    headers: authHeaders(),
    cache: 'no-store',
  });
  const data = await parseApiResponse<{ archives: SchoolYearArchiveMeta[] }>(res);
  return data.archives || [];
}

export async function fetchArchiveDetailLan(archiveId: string): Promise<SchoolYearArchiveRecord> {
  const res = await safeFetch(`/api/archives/${encodeURIComponent(archiveId)}`, {
    headers: authHeaders(),
    cache: 'no-store',
  });
  const data = await parseApiResponse<{ archive: SchoolYearArchiveRecord }>(res);
  return data.archive;
}

export async function fetchActiveSessionsLan(): Promise<ActiveSessionInfo[]> {
  const res = await safeFetch('/api/sessions', {
    headers: authHeaders(),
    cache: 'no-store',
  });
  const data = await parseApiResponse<{ sessions: ActiveSessionInfo[] }>(res);
  return data.sessions || [];
}

export async function revokeSessionLan(sessionId: string): Promise<ActiveSessionInfo[]> {
  const res = await safeFetch(`/api/sessions/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
    headers: authHeaders(),
  });
  const data = await parseApiResponse<{ sessions: ActiveSessionInfo[] }>(res);
  return data.sessions || [];
}

export async function revokeOtherSessionsLan(): Promise<{
  revokedCount: number;
  sessions: ActiveSessionInfo[];
}> {
  const res = await safeFetch('/api/sessions/revoke-others', {
    method: 'POST',
    headers: authHeaders(),
  });
  return parseApiResponse(res);
}

/**
 * Authenticated real-time SSE subscription over fetch ReadableStream
 * (keeps Bearer token out of URL query strings & server logs)
 */
export function subscribeLanEvents(
  onUpdate: (event: { type: string; revision?: number; action?: string; actorId?: string }) => void,
  onConnectionChange?: (connected: boolean) => void,
): () => void {
  let stopped = false;
  let controller: AbortController | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;

  const connect = async () => {
    if (stopped || !authTokenInMemory) return;
    controller = new AbortController();
    try {
      const res = await fetch('/api/events', {
        headers: { Authorization: `Bearer ${authTokenInMemory}` },
        signal: controller.signal,
        cache: 'no-store',
      });
      if (!res.ok || !res.body) {
        onConnectionChange?.(false);
        throw new Error('SSE unavailable');
      }
      onConnectionChange?.(true);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!stopped) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split('\n\n');
        buffer = parts.pop() || '';
        for (const chunk of parts) {
          const line = chunk
            .split('\n')
            .find((l) => l.startsWith('data: '));
          if (!line) continue;
          try {
            const parsed = JSON.parse(line.slice(6));
            onUpdate(parsed);
          } catch {
            // ignore malformed event
          }
        }
      }
    } catch {
      onConnectionChange?.(false);
    }

    if (!stopped && authTokenInMemory) {
      retryTimer = setTimeout(() => {
        void connect();
      }, 3000);
    }
  };

  void connect();

  return () => {
    stopped = true;
    if (retryTimer) clearTimeout(retryTimer);
    controller?.abort();
  };
}
