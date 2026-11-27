import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import type {
  AppDatabaseState,
  AttendanceRecord,
  AuditLogEntry,
  Classroom,
  DailyLog,
  GradeLevel,
  GradeRecord,
  ParentMessageRecord,
  SchoolConfig,
  SchoolYearArchiveMeta,
  SchoolYearArchiveRecord,
  SqliteDbStats,
  Student,
  Subject,
  TeacherAccount,
} from '../src/types/index.ts';

interface SqliteStatementLike {
  get: (...params: unknown[]) => unknown;
  all: (...params: unknown[]) => unknown[];
  run: (...params: unknown[]) => unknown;
}

interface DatabaseSyncLike {
  exec: (sql: string) => void;
  prepare: (sql: string) => SqliteStatementLike;
}

type DatabaseSyncCtor = new (filename: string) => DatabaseSyncLike;

function tryLoadDatabaseSync(): DatabaseSyncCtor | null {
  try {
    const req = createRequire(import.meta.url);
    const mod = req('node:sqlite') as { DatabaseSync?: DatabaseSyncCtor };
    if (typeof mod?.DatabaseSync === 'function') {
      return mod.DatabaseSync;
    }
  } catch {
    // node:sqlite unavailable on Node 18/20 or Node 22.0-22.12 without flag
  }
  return null;
}

function writeFileAtomic(filePath: string, content: string): void {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf-8');
  fs.renameSync(tmpPath, filePath);
}

interface JsonMetaEnvelope {
  revision: number;
  updatedAt: string;
}

export class SqliteSchoolStorage {
  private db: DatabaseSyncLike | null = null;
  private dbPath: string;
  private legacyJsonPath: string;
  private jsonMetaPath: string;
  private jsonAuditPath: string;
  private jsonArchivesPath: string;
  private backupsDir: string;

  constructor(dataDir: string, backupsDir: string) {
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    if (!fs.existsSync(backupsDir)) {
      fs.mkdirSync(backupsDir, { recursive: true });
    }
    this.dbPath = path.join(dataDir, 'school-lan.db');
    this.legacyJsonPath = path.join(dataDir, 'school-db.json');
    this.jsonMetaPath = path.join(dataDir, 'school-meta.json');
    this.jsonAuditPath = path.join(dataDir, 'school-audit.json');
    this.jsonArchivesPath = path.join(dataDir, 'school-archives.json');
    this.backupsDir = backupsDir;

    const DatabaseSyncCtorRef = tryLoadDatabaseSync();
    if (DatabaseSyncCtorRef) {
      try {
        this.db = new DatabaseSyncCtorRef(this.dbPath);
        this.initSchema();
      } catch (err) {
        console.warn('[SchoolStore] Không thể khởi tạo SQLite, chuyển sang chế độ lưu tệp JSON an toàn:', err);
        this.db = null;
      }
    } else {
      console.log(
        '[SchoolStore] Phiên bản Node.js hiện tại chưa bật node:sqlite — đang chạy chế độ lưu trữ JSON Atomic cục bộ (tương thích đầy đủ).',
      );
    }
  }

  public isSqliteActive(): boolean {
    return this.db !== null;
  }

  private initSchema(): void {
    if (!this.db) return;
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
      PRAGMA temp_store = MEMORY;

      CREATE TABLE IF NOT EXISTS school_meta (
        key TEXT PRIMARY KEY,
        value_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS teachers (
        id TEXT PRIMARY KEY,
        username TEXT UNIQUE NOT NULL,
        role TEXT NOT NULL,
        active INTEGER NOT NULL,
        approval_status TEXT NOT NULL,
        data_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS grade_levels (
        id TEXT PRIMARY KEY,
        sort_order INTEGER NOT NULL,
        data_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS classes (
        id TEXT PRIMARY KEY,
        grade_level_id TEXT NOT NULL,
        name TEXT NOT NULL,
        data_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS students (
        id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL,
        code TEXT NOT NULL,
        full_name TEXT NOT NULL,
        status TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_students_class ON students(class_id);
      CREATE INDEX IF NOT EXISTS idx_students_code ON students(code);

      CREATE TABLE IF NOT EXISTS subjects (
        id TEXT PRIMARY KEY,
        code TEXT NOT NULL,
        name TEXT NOT NULL,
        data_json TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS grades (
        id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL,
        class_id TEXT NOT NULL,
        subject_id TEXT NOT NULL,
        term TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_grades_lookup ON grades(class_id, subject_id, term);
      CREATE INDEX IF NOT EXISTS idx_grades_student ON grades(student_id);

      CREATE TABLE IF NOT EXISTS attendance (
        id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL,
        class_id TEXT NOT NULL,
        date TEXT NOT NULL,
        status TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_att_class_date ON attendance(class_id, date);

      CREATE TABLE IF NOT EXISTS daily_logs (
        id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL,
        class_id TEXT NOT NULL,
        teacher_id TEXT NOT NULL,
        date TEXT NOT NULL,
        urgent INTEGER NOT NULL,
        resolution_status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_logs_class_date ON daily_logs(class_id, date);
      CREATE INDEX IF NOT EXISTS idx_logs_created ON daily_logs(created_at DESC);

      CREATE TABLE IF NOT EXISTS parent_messages (
        id TEXT PRIMARY KEY,
        student_id TEXT NOT NULL,
        class_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        data_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_pm_created ON parent_messages(created_at DESC);

      CREATE TABLE IF NOT EXISTS audit_logs (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        id TEXT UNIQUE NOT NULL,
        timestamp TEXT NOT NULL,
        actor_id TEXT NOT NULL,
        actor_name TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        target TEXT NOT NULL,
        detail TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_logs(seq DESC);

      CREATE TABLE IF NOT EXISTS school_year_archives (
        id TEXT PRIMARY KEY,
        academic_year TEXT NOT NULL,
        archived_at TEXT NOT NULL,
        archived_by TEXT NOT NULL,
        summary_json TEXT NOT NULL,
        snapshot_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_archives_at ON school_year_archives(archived_at DESC);
    `);
  }

  private readJsonAuditLogs(): AuditLogEntry[] {
    try {
      if (!fs.existsSync(this.jsonAuditPath)) return [];
      const raw = fs.readFileSync(this.jsonAuditPath, 'utf-8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as AuditLogEntry[]) : [];
    } catch {
      return [];
    }
  }

  private writeJsonAuditLogs(entries: AuditLogEntry[]): void {
    writeFileAtomic(this.jsonAuditPath, JSON.stringify(entries, null, 2));
  }

  private readJsonArchives(): SchoolYearArchiveRecord[] {
    try {
      if (!fs.existsSync(this.jsonArchivesPath)) return [];
      const raw = fs.readFileSync(this.jsonArchivesPath, 'utf-8');
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as SchoolYearArchiveRecord[]) : [];
    } catch {
      return [];
    }
  }

  private writeJsonArchives(records: SchoolYearArchiveRecord[]): void {
    writeFileAtomic(this.jsonArchivesPath, JSON.stringify(records, null, 2));
  }

  public hasInitializedData(): boolean {
    if (!this.db) {
      return fs.existsSync(this.legacyJsonPath);
    }
    const row = this.db
      .prepare('SELECT value_json FROM school_meta WHERE key = ?')
      .get('school_config') as { value_json?: string } | undefined;
    return Boolean(row?.value_json);
  }

  public tryReadLegacyJson(): AppDatabaseState | null {
    try {
      if (!fs.existsSync(this.legacyJsonPath)) return null;
      const raw = fs.readFileSync(this.legacyJsonPath, 'utf-8');
      const parsed = JSON.parse(raw) as AppDatabaseState;
      if (parsed && parsed.schoolConfig && Array.isArray(parsed.teachers)) {
        return parsed;
      }
    } catch {
      // ignore corrupted legacy json
    }
    return null;
  }

  public loadStateAndRevision(): { state: AppDatabaseState; revision: number } | null {
    if (!this.db) {
      const parsed = this.tryReadLegacyJson();
      if (!parsed) return null;
      let revision = 1;
      try {
        if (fs.existsSync(this.jsonMetaPath)) {
          const meta = JSON.parse(fs.readFileSync(this.jsonMetaPath, 'utf-8')) as JsonMetaEnvelope;
          revision = Math.max(1, Number(meta?.revision) || 1);
        }
      } catch {
        revision = 1;
      }
      const auditLogs = this.readJsonAuditLogs();
      return {
        revision,
        state: {
          ...parsed,
          auditLogs: auditLogs.length > 0 ? auditLogs.slice(-300) : (parsed.auditLogs || []),
          archives: this.listArchiveMetas(),
        },
      };
    }

    const configRow = this.db
      .prepare('SELECT value_json FROM school_meta WHERE key = ?')
      .get('school_config') as { value_json?: string } | undefined;
    if (!configRow?.value_json) return null;

    const revRow = this.db
      .prepare('SELECT value_json FROM school_meta WHERE key = ?')
      .get('revision') as { value_json?: string } | undefined;
    const verRow = this.db
      .prepare('SELECT value_json FROM school_meta WHERE key = ?')
      .get('version') as { value_json?: string } | undefined;

    const schoolConfig = JSON.parse(configRow.value_json) as SchoolConfig;
    const revision = revRow?.value_json ? Math.max(1, Number(JSON.parse(revRow.value_json)) || 1) : 1;
    const version = verRow?.value_json ? Number(JSON.parse(verRow.value_json)) || 4 : 4;

    const readJsonList = <T>(sql: string): T[] => {
      const rows = this.db!.prepare(sql).all() as Array<{ data_json: string }>;
      return rows.map((r) => JSON.parse(r.data_json) as T);
    };

    const teachers = readJsonList<TeacherAccount>('SELECT data_json FROM teachers');
    const gradeLevels = readJsonList<GradeLevel>('SELECT data_json FROM grade_levels ORDER BY sort_order ASC');
    const classes = readJsonList<Classroom>('SELECT data_json FROM classes');
    const students = readJsonList<Student>('SELECT data_json FROM students');
    const subjects = readJsonList<Subject>('SELECT data_json FROM subjects');
    const grades = readJsonList<GradeRecord>('SELECT data_json FROM grades');
    const attendance = readJsonList<AttendanceRecord>('SELECT data_json FROM attendance');
    const dailyLogs = readJsonList<DailyLog>('SELECT data_json FROM daily_logs ORDER BY created_at DESC');
    const parentMessages = readJsonList<ParentMessageRecord>('SELECT data_json FROM parent_messages ORDER BY created_at DESC');

    const auditRows = this.db
      .prepare(
        'SELECT id, timestamp, actor_id, actor_name, actor_role, action, target, detail FROM audit_logs ORDER BY seq DESC LIMIT 300',
      )
      .all() as Array<{
      id: string;
      timestamp: string;
      actor_id: string;
      actor_name: string;
      actor_role: AuditLogEntry['actorRole'];
      action: string;
      target: string;
      detail: string;
    }>;

    const auditLogs: AuditLogEntry[] = auditRows.reverse().map((r) => ({
      id: r.id,
      timestamp: r.timestamp,
      actorId: r.actor_id,
      actorName: r.actor_name,
      actorRole: r.actor_role,
      action: r.action,
      target: r.target,
      detail: r.detail,
    }));

    const archives = this.listArchiveMetas();

    return {
      revision,
      state: {
        version,
        schoolConfig,
        teachers,
        gradeLevels,
        classes,
        students,
        subjects,
        grades,
        attendance,
        dailyLogs,
        parentMessages,
        auditLogs,
        archives,
      },
    };
  }

  public persistFullState(state: AppDatabaseState, revision: number): void {
    const nowIso = new Date().toISOString();
    if (!this.db) {
      writeFileAtomic(this.legacyJsonPath, JSON.stringify(state, null, 2));
      writeFileAtomic(
        this.jsonMetaPath,
        JSON.stringify({ revision, updatedAt: nowIso } satisfies JsonMetaEnvelope, null, 2),
      );
      if (state.auditLogs?.length) {
        const existing = this.readJsonAuditLogs();
        const existingIds = new Set(existing.map((a) => a.id));
        let changed = false;
        for (const aud of state.auditLogs) {
          if (!existingIds.has(aud.id)) {
            existing.push(aud);
            existingIds.add(aud.id);
            changed = true;
          }
        }
        if (changed) {
          this.writeJsonAuditLogs(existing.slice(-2000));
        }
      }
      return;
    }

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const upsertMeta = this.db.prepare(
        'INSERT OR REPLACE INTO school_meta (key, value_json, updated_at) VALUES (?, ?, ?)',
      );
      upsertMeta.run('school_config', JSON.stringify(state.schoolConfig), nowIso);
      upsertMeta.run('revision', JSON.stringify(revision), nowIso);
      upsertMeta.run('version', JSON.stringify(state.version || 4), nowIso);

      this.db.exec('DELETE FROM teachers');
      const insTeacher = this.db.prepare(
        'INSERT INTO teachers (id, username, role, active, approval_status, data_json) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const t of state.teachers) {
        insTeacher.run(
          t.id,
          t.username.toLowerCase(),
          t.role,
          t.active ? 1 : 0,
          t.approvalStatus ?? 'approved',
          JSON.stringify(t),
        );
      }

      this.db.exec('DELETE FROM grade_levels');
      const insGl = this.db.prepare(
        'INSERT INTO grade_levels (id, sort_order, data_json) VALUES (?, ?, ?)',
      );
      for (const g of state.gradeLevels) {
        insGl.run(g.id, g.order, JSON.stringify(g));
      }

      this.db.exec('DELETE FROM classes');
      const insCls = this.db.prepare(
        'INSERT INTO classes (id, grade_level_id, name, data_json) VALUES (?, ?, ?, ?)',
      );
      for (const c of state.classes) {
        insCls.run(c.id, c.gradeLevelId, c.name, JSON.stringify(c));
      }

      this.db.exec('DELETE FROM students');
      const insStu = this.db.prepare(
        'INSERT INTO students (id, class_id, code, full_name, status, data_json) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const s of state.students) {
        insStu.run(s.id, s.classId, s.code, s.fullName, s.status, JSON.stringify(s));
      }

      this.db.exec('DELETE FROM subjects');
      const insSub = this.db.prepare(
        'INSERT INTO subjects (id, code, name, data_json) VALUES (?, ?, ?, ?)',
      );
      for (const s of state.subjects) {
        insSub.run(s.id, s.code, s.name, JSON.stringify(s));
      }

      this.db.exec('DELETE FROM grades');
      const insGrade = this.db.prepare(
        'INSERT INTO grades (id, student_id, class_id, subject_id, term, data_json) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const g of state.grades) {
        insGrade.run(g.id, g.studentId, g.classId, g.subjectId, g.term, JSON.stringify(g));
      }

      this.db.exec('DELETE FROM attendance');
      const insAtt = this.db.prepare(
        'INSERT INTO attendance (id, student_id, class_id, date, status, data_json) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const a of state.attendance || []) {
        insAtt.run(a.id, a.studentId, a.classId, a.date, a.status, JSON.stringify(a));
      }

      this.db.exec('DELETE FROM daily_logs');
      const insLog = this.db.prepare(
        'INSERT INTO daily_logs (id, student_id, class_id, teacher_id, date, urgent, resolution_status, created_at, data_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      );
      for (const l of state.dailyLogs) {
        insLog.run(
          l.id,
          l.studentId,
          l.classId,
          l.teacherId,
          l.date,
          l.urgentAction ? 1 : 0,
          l.resolutionStatus,
          l.createdAt,
          JSON.stringify(l),
        );
      }

      this.db.exec('DELETE FROM parent_messages');
      const insPm = this.db.prepare(
        'INSERT INTO parent_messages (id, student_id, class_id, created_at, data_json) VALUES (?, ?, ?, ?, ?)',
      );
      for (const m of state.parentMessages) {
        insPm.run(m.id, m.studentId, m.classId, m.createdAt, JSON.stringify(m));
      }

      // Append-only audit logs: insert any not yet stored, NEVER delete historical rows
      const insAudit = this.db.prepare(
        'INSERT OR IGNORE INTO audit_logs (id, timestamp, actor_id, actor_name, actor_role, action, target, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      );
      for (const aud of state.auditLogs) {
        insAudit.run(
          aud.id,
          aud.timestamp,
          aud.actorId,
          aud.actorName,
          aud.actorRole,
          aud.action,
          aud.target,
          aud.detail,
        );
      }

      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  public appendAuditEntry(entry: AuditLogEntry): void {
    if (!this.db) {
      const existing = this.readJsonAuditLogs();
      if (!existing.some((a) => a.id === entry.id)) {
        existing.push(entry);
        this.writeJsonAuditLogs(existing.slice(-2000));
      }
      return;
    }
    this.db
      .prepare(
        'INSERT OR IGNORE INTO audit_logs (id, timestamp, actor_id, actor_name, actor_role, action, target, detail) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        entry.id,
        entry.timestamp,
        entry.actorId,
        entry.actorName,
        entry.actorRole,
        entry.action,
        entry.target,
        entry.detail,
      );
  }

  public queryAuditLogs(options: {
    search?: string;
    action?: string;
    actorIdOnly?: string;
    limit?: number;
  }): AuditLogEntry[] {
    const limit = Math.min(Math.max(Number(options.limit) || 150, 10), 500);
    if (!this.db) {
      let rows = this.readJsonAuditLogs().slice().reverse();
      if (options.actorIdOnly) {
        rows = rows.filter((r) => r.actorId === options.actorIdOnly);
      }
      if (options.action && options.action !== 'ALL') {
        rows = rows.filter((r) => r.action === options.action);
      }
      if (options.search && options.search.trim()) {
        const q = options.search.trim().toLowerCase();
        rows = rows.filter(
          (r) =>
            r.action.toLowerCase().includes(q) ||
            r.target.toLowerCase().includes(q) ||
            r.detail.toLowerCase().includes(q) ||
            r.actorName.toLowerCase().includes(q),
        );
      }
      return rows.slice(0, limit);
    }

    const clauses: string[] = [];
    const params: Array<string | number> = [];

    if (options.actorIdOnly) {
      clauses.push('actor_id = ?');
      params.push(options.actorIdOnly);
    }
    if (options.action && options.action !== 'ALL') {
      clauses.push('action = ?');
      params.push(options.action);
    }
    if (options.search && options.search.trim()) {
      const pattern = `%${options.search.trim().toLowerCase()}%`;
      clauses.push(
        '(LOWER(action) LIKE ? OR LOWER(target) LIKE ? OR LOWER(detail) LIKE ? OR LOWER(actor_name) LIKE ?)',
      );
      params.push(pattern, pattern, pattern, pattern);
    }

    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(limit);

    const rows = this.db
      .prepare(
        `SELECT id, timestamp, actor_id, actor_name, actor_role, action, target, detail FROM audit_logs ${where} ORDER BY seq DESC LIMIT ?`,
      )
      .all(...params) as Array<{
      id: string;
      timestamp: string;
      actor_id: string;
      actor_name: string;
      actor_role: AuditLogEntry['actorRole'];
      action: string;
      target: string;
      detail: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      timestamp: r.timestamp,
      actorId: r.actor_id,
      actorName: r.actor_name,
      actorRole: r.actor_role,
      action: r.action,
      target: r.target,
      detail: r.detail,
    }));
  }

  public saveArchive(record: SchoolYearArchiveRecord): void {
    if (!this.db) {
      const existing = this.readJsonArchives().filter((a) => a.id !== record.id);
      existing.unshift(record);
      this.writeJsonArchives(existing);
      return;
    }
    const meta: SchoolYearArchiveMeta = {
      id: record.id,
      academicYear: record.academicYear,
      archivedAt: record.archivedAt,
      archivedBy: record.archivedBy,
      classCount: record.classCount,
      studentCount: record.studentCount,
      gradeCount: record.gradeCount,
      attendanceCount: record.attendanceCount,
      logCount: record.logCount,
      note: record.note,
    };
    this.db
      .prepare(
        'INSERT OR REPLACE INTO school_year_archives (id, academic_year, archived_at, archived_by, summary_json, snapshot_json) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        record.id,
        record.academicYear,
        record.archivedAt,
        record.archivedBy,
        JSON.stringify(meta),
        JSON.stringify(record.snapshot),
      );
  }

  public listArchiveMetas(): SchoolYearArchiveMeta[] {
    if (!this.db) {
      return this.readJsonArchives()
        .map(({ snapshot: _snapshot, ...meta }) => meta)
        .sort((a, b) => b.archivedAt.localeCompare(a.archivedAt));
    }
    const rows = this.db
      .prepare('SELECT summary_json FROM school_year_archives ORDER BY archived_at DESC')
      .all() as Array<{ summary_json: string }>;
    return rows.map((r) => JSON.parse(r.summary_json) as SchoolYearArchiveMeta);
  }

  public getArchiveById(id: string): SchoolYearArchiveRecord | null {
    if (!this.db) {
      return this.readJsonArchives().find((a) => a.id === id) || null;
    }
    const row = this.db
      .prepare('SELECT summary_json, snapshot_json FROM school_year_archives WHERE id = ?')
      .get(id) as { summary_json?: string; snapshot_json?: string } | undefined;
    if (!row?.summary_json || !row?.snapshot_json) return null;
    const meta = JSON.parse(row.summary_json) as SchoolYearArchiveMeta;
    const snapshot = JSON.parse(row.snapshot_json) as AppDatabaseState;
    return { ...meta, snapshot };
  }

  public createSqliteHotBackup(filename: string): string {
    if (!this.db) {
      throw new Error('Đang chạy chế độ lưu trữ JSON cục bộ (sao lưu JSON đã được tạo sẵn).');
    }
    if (!/^[a-zA-Z0-9._-]+\.db$/.test(filename)) {
      throw new Error('Tên tệp sao lưu SQLite không hợp lệ.');
    }
    const targetPath = path.resolve(this.backupsDir, filename);
    if (!targetPath.startsWith(this.backupsDir + path.sep)) {
      throw new Error('Đường dẫn sao lưu nằm ngoài vùng cho phép.');
    }
    if (fs.existsSync(targetPath)) {
      fs.unlinkSync(targetPath);
    }
    // Parameterized VACUUM INTO creates a clean, consistent standalone SQLite snapshot
    this.db.prepare('VACUUM INTO ?').run(targetPath);
    return targetPath;
  }

  public getStats(revision: number): SqliteDbStats {
    if (!this.db) {
      let dbSizeBytes = 0;
      try {
        dbSizeBytes = fs.statSync(this.legacyJsonPath).size;
      } catch {
        dbSizeBytes = 0;
      }
      const state = this.tryReadLegacyJson();
      return {
        engine: 'JSON Atomic Local (Tương thích đa phiên bản Node)',
        journalMode: 'ATOMIC',
        dbSizeBytes,
        revision,
        archiveCount: this.listArchiveMetas().length,
        auditCount: this.readJsonAuditLogs().length,
        tableCounts: {
          teachers: state?.teachers?.length ?? 0,
          classes: state?.classes?.length ?? 0,
          students: state?.students?.length ?? 0,
          grades: state?.grades?.length ?? 0,
          attendance: state?.attendance?.length ?? 0,
          dailyLogs: state?.dailyLogs?.length ?? 0,
        },
      };
    }

    let dbSizeBytes = 0;
    try {
      dbSizeBytes = fs.statSync(this.dbPath).size;
    } catch {
      dbSizeBytes = 0;
    }
    const modeRow = this.db.prepare('PRAGMA journal_mode').get() as { journal_mode?: string } | undefined;
    const countOf = (table: string): number => {
      const row = this.db!.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get() as { cnt?: number } | undefined;
      return Number(row?.cnt || 0);
    };

    return {
      engine: 'SQLite 3 (Node Embedded)',
      journalMode: (modeRow?.journal_mode || 'wal').toUpperCase(),
      dbSizeBytes,
      revision,
      archiveCount: countOf('school_year_archives'),
      auditCount: countOf('audit_logs'),
      tableCounts: {
        teachers: countOf('teachers'),
        classes: countOf('classes'),
        students: countOf('students'),
        grades: countOf('grades'),
        attendance: countOf('attendance'),
        dailyLogs: countOf('daily_logs'),
      },
    };
  }
}
