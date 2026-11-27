export type Role = 'ADMIN_BGH' | 'GVCN' | 'GVBM';

export type WorkspaceMode = 'solo' | 'school';

export type ThemeMode = 'light' | 'dark';

export type CrestStyle = 'book' | 'shield' | 'compass' | 'laurel';

export interface GradeLockInfo {
  locked: boolean;
  lockedBy?: string;
  lockedAt?: string;
  reason?: string;
}

export type GradeLocksMap = Partial<Record<AcademicTerm, GradeLockInfo>>;

export interface SchoolConfig {
  id: 'default';
  schoolName: string;
  shortName: string;
  tagline: string;
  academicYear: string;
  primaryColor: string;
  logoDataUrl: string | null;
  crestStyle: CrestStyle;
  themeMode: ThemeMode;
  inviteCode?: string;
  gradeLocks?: GradeLocksMap;
  updatedAt: string;
}

export interface TeachingAssignment {
  classId: string;
  subjectId: string;
}

export type ApprovalStatus = 'approved' | 'pending' | 'rejected';

export interface TeacherAccount {
  id: string;
  code: string;
  fullName: string;
  username: string;
  passwordHash: string;
  passwordSalt: string;
  role: Role;
  active: boolean;
  approvalStatus?: ApprovalStatus;
  mustChangePassword?: boolean;
  requestedNote?: string;
  homeroomClassId: string | null;
  assignments: TeachingAssignment[];
  phone: string;
  email: string;
  createdAt: string;
  lastLoginAt: string | null;
}

export type SchoolStage = 'Tiểu học' | 'THCS' | 'THPT' | 'Tùy chỉnh';

export interface GradeLevel {
  id: string;
  name: string;
  stage: SchoolStage;
  order: number;
}

export interface Classroom {
  id: string;
  gradeLevelId: string;
  name: string;
  academicYear: string;
  homeroomTeacherId: string | null;
  note: string;
}

export interface Student {
  id: string;
  code: string;
  fullName: string;
  gender: 'Nam' | 'Nữ';
  dob: string;
  classId: string;
  parentName: string;
  parentPhone: string;
  parentEmail: string;
  status: 'active' | 'transferred';
  note: string;
}

export interface GradingCriterion {
  id: string;
  name: string;
  weight: number;
  maxScore: number;
}

export type EvaluationType = 'numeric' | 'qualitative';

export interface Subject {
  id: string;
  code: string;
  name: string;
  evaluationType: EvaluationType;
  criteria: GradingCriterion[];
}

export type AcademicTerm = 'HK1' | 'HK2';

export interface GradeRecord {
  id: string;
  studentId: string;
  classId: string;
  subjectId: string;
  term: AcademicTerm;
  scores: Record<string, number | string>;
  average: number | null;
  qualitativeResult: 'Tốt' | 'Đạt' | 'Chưa đạt' | null;
  updatedBy: string;
  updatedAt: string;
}

export type AttendanceStatus = 'present' | 'late' | 'excused' | 'unexcused';

export interface AttendanceRecord {
  id: string;
  studentId: string;
  classId: string;
  date: string; // YYYY-MM-DD
  status: AttendanceStatus;
  note: string;
  updatedBy: string;
  updatedAt: string;
}

export type LogSentiment = 'positive' | 'negative' | 'neutral';
export type LogAiStatus = 'analyzed' | 'pending_offline' | 'error';

export interface DailyLog {
  id: string;
  studentId: string;
  classId: string;
  teacherId: string;
  teacherName: string;
  subjectName: string;
  date: string; // YYYY-MM-DD
  createdAt: string;
  content: string;
  aiStatus: LogAiStatus;
  sentiment: LogSentiment;
  urgentAction: boolean;
  urgencyReason: string;
  category: string;
  suggestedAction: string;
  resolutionStatus: 'open' | 'resolved';
  resolvedNote: string;
}

export type ParentMessageTone = 'praise' | 'reminder' | 'urgent';
export type ParentMessageChannel = 'zalo_sms' | 'email' | 'pdf';

export interface ParentMessageRecord {
  id: string;
  studentId: string;
  classId: string;
  teacherId: string;
  teacherName: string;
  periodLabel: string;
  tone: ParentMessageTone;
  channel: ParentMessageChannel;
  subject: string;
  message: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorId: string;
  actorName: string;
  actorRole: Role;
  action: string;
  target: string;
  detail: string;
}

export interface SchoolYearArchiveMeta {
  id: string;
  academicYear: string;
  archivedAt: string;
  archivedBy: string;
  classCount: number;
  studentCount: number;
  gradeCount: number;
  attendanceCount: number;
  logCount: number;
  note?: string;
}

export interface SchoolYearArchiveRecord extends SchoolYearArchiveMeta {
  snapshot: AppDatabaseState;
}

export interface ActiveSessionInfo {
  sessionId: string;
  teacherId: string;
  teacherName: string;
  teacherRole: Role;
  deviceLabel: string;
  ip: string;
  createdAt: string;
  lastSeenAt: string;
  isCurrent: boolean;
}

export interface SqliteDbStats {
  engine: string;
  journalMode: string;
  dbSizeBytes: number;
  revision: number;
  archiveCount: number;
  auditCount: number;
  tableCounts: {
    teachers: number;
    classes: number;
    students: number;
    grades: number;
    attendance: number;
    dailyLogs: number;
  };
}

export interface AppDatabaseState {
  version: number;
  schoolConfig: SchoolConfig;
  teachers: TeacherAccount[];
  gradeLevels: GradeLevel[];
  classes: Classroom[];
  students: Student[];
  subjects: Subject[];
  grades: GradeRecord[];
  attendance: AttendanceRecord[];
  dailyLogs: DailyLog[];
  parentMessages: ParentMessageRecord[];
  auditLogs: AuditLogEntry[];
  archives?: SchoolYearArchiveMeta[];
}

export interface SyncSnapshotFile {
  format: 'edupulse-sync-v1';
  exportedAt: string;
  exportedBy: string;
  checksum: string;
  data: AppDatabaseState;
}

export interface EncryptedBackupEnvelope {
  format: 'edupulse-encrypted-v1' | 'edupulse-handover-enc-v1';
  algorithm: 'AES-256-GCM';
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
  exportedAt: string;
  exportedBy: string;
  label?: string;
}

export interface ClassHandoverPackage {
  format: 'edupulse-class-handover-v1';
  exportedAt: string;
  exportedBy: string;
  sourceMode: WorkspaceMode;
  checksum: string;
  gradeLevel: GradeLevel;
  classroom: Classroom;
  students: Student[];
  subjects: Subject[];
  grades: GradeRecord[];
  attendance: AttendanceRecord[];
  dailyLogs: DailyLog[];
}

export interface QueuedMutation {
  id: string;
  type: string;
  payload?: Record<string, unknown>;
  queuedAt: string;
  label: string;
}

export type NavTabId =
  | 'overview'
  | 'logs'
  | 'grades'
  | 'reports'
  | 'classes'
  | 'admin';

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  message: string;
}
