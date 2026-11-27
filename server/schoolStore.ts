import crypto from 'crypto';
import os from 'os';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import type {
  AcademicTerm,
  ActiveSessionInfo,
  AppDatabaseState,
  AttendanceRecord,
  AuditLogEntry,
  ClassHandoverPackage,
  Classroom,
  DailyLog,
  GradeLevel,
  GradeRecord,
  ParentMessageRecord,
  Role,
  SchoolConfig,
  SchoolYearArchiveMeta,
  SchoolYearArchiveRecord,
  SqliteDbStats,
  Student,
  Subject,
  TeacherAccount,
} from '../src/types/index.ts';
import { SqliteSchoolStorage } from './sqliteStorage.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const DATA_DIR = path.resolve(__dirname, '..', 'data');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');

export interface BackupMeta {
  filename: string;
  createdAt: string;
  sizeBytes: number;
  kind?: 'json' | 'sqlite';
}

export interface ServerSession {
  sessionId: string;
  token: string;
  teacherId: string;
  deviceLabel: string;
  ip: string;
  createdAt: string;
  lastSeenAt: string;
  expiresAt: number;
}

interface FailedLoginTracker {
  count: number;
  firstFailedAt: number;
  lockedUntil: number;
}

export interface MutationRequest {
  type: string;
  payload?: Record<string, unknown>;
}

const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours on local school network
const MAX_LOGIN_FAILURES = 5;
const LOGIN_WINDOW_MS = 1000 * 60 * 10; // 10 minutes
const LOGIN_LOCKOUT_MS = 1000 * 60 * 5; // 5 minutes cooldown
const MAX_IP_LOGIN_FAILURES = 20; // one device guessing many usernames

function parseDeviceLabel(userAgent?: string): string {
  if (!userAgent) return 'Thiết bị mạng nội bộ';
  const ua = userAgent.toLowerCase();
  const os = ua.includes('iphone')
    ? 'iPhone'
    : ua.includes('ipad')
      ? 'iPad'
      : ua.includes('android')
        ? 'Android'
        : ua.includes('mac os')
          ? 'macOS'
          : ua.includes('windows')
            ? 'Windows'
            : ua.includes('linux')
              ? 'Linux'
              : 'Thiết bị';
  const browser = ua.includes('edg/')
    ? 'Edge'
    : ua.includes('chrome/')
      ? 'Chrome'
      : ua.includes('safari/') && !ua.includes('chrome/')
        ? 'Safari'
        : ua.includes('firefox/')
          ? 'Firefox'
          : 'Trình duyệt';
  return `${os} · ${browser}`;
}

function sha256HexServer(input: string): string {
  return crypto.createHash('sha256').update(input).digest('hex');
}

function ensureDirs(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(BACKUPS_DIR)) {
    fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  }
}

export function hashPasswordServer(password: string, existingSalt?: string): { hash: string; salt: string } {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 32).toString('hex');
  return { hash: `scrypt:${derived}`, salt };
}

export function verifyPasswordServer(password: string, storedHash: string, salt: string): boolean {
  if (!storedHash || !salt) return false;
  try {
    if (storedHash.startsWith('scrypt:')) {
      const expectedHex = storedHash.slice('scrypt:'.length);
      const actualBuf = crypto.scryptSync(password, salt, 32);
      const expectedBuf = Buffer.from(expectedHex, 'hex');
      if (actualBuf.length !== expectedBuf.length) return false;
      return crypto.timingSafeEqual(actualBuf, expectedBuf);
    }
    // Backward compatibility with PBKDF2-SHA256 hashes from imported snapshots
    const saltBuf = Buffer.from(salt, 'hex');
    const actualBuf = crypto.pbkdf2Sync(password, saltBuf, 100_000, 32, 'sha256');
    const expectedBuf = Buffer.from(storedHash, 'hex');
    if (actualBuf.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(actualBuf, expectedBuf);
  } catch {
    return false;
  }
}

export function safeEqualStrings(a: string, b: string): boolean {
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

// Passwords/invite codes that were published in docs or old builds; never allowed to stay active.
const PUBLISHED_DEFAULT_PASSWORDS: Record<string, string> = {
  hieutruong: 'Bgh@2026',
  gvcn8c1: 'Gvcn@2026',
  gvtoan: 'Gvbm@2026',
  gvanh: 'Gvbm@2026',
};
const PUBLISHED_GENERIC_PASSWORD = 'Gv@2026';
const PUBLISHED_INVITE_CODES = new Set(['MINHKHAI2026']);
const CREDENTIALS_FILE = path.join(DATA_DIR, 'TAI-KHOAN-BAN-DAU.txt');

export function randomSecret(length = 10): string {
  // No look-alike characters (0/O, 1/l/I) so teachers can type it from paper
  const alphabet = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(length);
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('');
}

/**
 * Replaces any published default password / invite code with a random one and
 * writes the new values to data/TAI-KHOAN-BAN-DAU.txt (only readable on the server machine).
 * Returns true when something changed.
 */
export function rotatePublishedDefaults(state: AppDatabaseState): boolean {
  const notes: string[] = [];
  const envAdminPwd = process.env.SCHOOL_ADMIN_PASSWORD?.trim();
  for (const t of state.teachers) {
    if (!t.passwordHash || !t.passwordSalt) continue;
    const isEnvAdmin = Boolean(envAdminPwd) && t.username === 'hieutruong' && t.role === 'ADMIN_BGH';
    if (isEnvAdmin) continue;
    const candidates = [PUBLISHED_GENERIC_PASSWORD];
    const seedDefault = PUBLISHED_DEFAULT_PASSWORDS[t.username.toLowerCase()];
    if (seedDefault) candidates.push(seedDefault);
    if (!candidates.some((pwd) => verifyPasswordServer(pwd, t.passwordHash, t.passwordSalt))) continue;
    const fresh = randomSecret(10);
    const hashed = hashPasswordServer(fresh);
    t.passwordHash = hashed.hash;
    t.passwordSalt = hashed.salt;
    t.mustChangePassword = true;
    notes.push(`  ${t.username.padEnd(16)} ${fresh.padEnd(12)} (${t.fullName} · ${t.role})`);
  }
  const envInvite = process.env.SCHOOL_INVITE_CODE?.trim().toUpperCase();
  const currentInvite = (state.schoolConfig.inviteCode || '').trim().toUpperCase();
  if (!envInvite && (!currentInvite || PUBLISHED_INVITE_CODES.has(currentInvite))) {
    state.schoolConfig.inviteCode = randomSecret(8).toUpperCase();
    notes.push(`  Ma moi dang ky GV: ${state.schoolConfig.inviteCode}`);
  }
  if (notes.length === 0) return false;
  const block = [
    '',
    `=== ${new Date().toISOString()} — Mat khau / ma moi moi duoc tao ngau nhien ===`,
    '  Ten dang nhap    Mat khau',
    ...notes,
    '  -> Dang nhap xong hay doi mat khau ngay. Giu file nay o may chu, khong chia se.',
    '',
  ].join(os.EOL);
  try {
    ensureDirs();
    fs.appendFileSync(CREDENTIALS_FILE, block, 'utf-8');
  } catch {
    // still printed to console below
  }
  console.log(block);
  console.log(`  (Da luu vao ${CREDENTIALS_FILE})`);
  return true;
}

function daysAgoIso(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function computeWeightedAverageServer(
  scores: Record<string, number | string>,
  subject: Subject,
): number | null {
  if (subject.evaluationType === 'qualitative') return null;
  let weightedSum = 0;
  let totalWeight = 0;
  for (const c of subject.criteria) {
    const raw = scores[c.id];
    if (raw === undefined || raw === null || raw === '') continue;
    const val = typeof raw === 'number' ? raw : parseFloat(String(raw).replace(',', '.'));
    if (Number.isNaN(val)) continue;
    const normalized = c.maxScore > 0 ? (val / c.maxScore) * 10 : val;
    weightedSum += normalized * c.weight;
    totalWeight += c.weight;
  }
  if (totalWeight === 0) return null;
  return Math.round((weightedSum / totalWeight) * 100) / 100;
}

export function createInitialSeedState(): AppDatabaseState {
  const nowIso = new Date().toISOString();
  const adminPassword = process.env.SCHOOL_ADMIN_PASSWORD?.trim() || 'Bgh@2026';
  const inviteCode = process.env.SCHOOL_INVITE_CODE?.trim().toUpperCase() || 'MINHKHAI2026';

  const bghPwd = hashPasswordServer(adminPassword);
  const gvcnPwd = hashPasswordServer('Gvcn@2026');
  const gvToanPwd = hashPasswordServer('Gvbm@2026');
  const gvAnhPwd = hashPasswordServer('Gvbm@2026');

  const schoolConfig: SchoolConfig = {
    id: 'default',
    schoolName: 'Trường Liên Cấp Minh Khai',
    shortName: 'Sổ Chủ Nhiệm',
    tagline: 'Kết nối nhà trường — Đồng hành cùng tiến bộ học sinh',
    academicYear: '2026 – 2027',
    primaryColor: '#3730A3',
    logoDataUrl: null,
    crestStyle: 'book',
    themeMode: 'light',
    inviteCode,
    updatedAt: nowIso,
  };

  const gradeLevels: GradeLevel[] = [
    { id: 'gl_5', name: 'Khối 5', stage: 'Tiểu học', order: 1 },
    { id: 'gl_7', name: 'Khối 7', stage: 'THCS', order: 2 },
    { id: 'gl_8', name: 'Khối 8', stage: 'THCS', order: 3 },
    { id: 'gl_9', name: 'Khối 9', stage: 'THCS', order: 4 },
    { id: 'gl_10', name: 'Khối 10', stage: 'THPT', order: 5 },
  ];

  const classes: Classroom[] = [
    { id: 'cls_5a1', gradeLevelId: 'gl_5', name: '5A1', academicYear: '2026 – 2027', homeroomTeacherId: 'gv_4', note: 'Lớp Tiểu học tăng cường Tiếng Anh' },
    { id: 'cls_7a1', gradeLevelId: 'gl_7', name: '7A1', academicYear: '2026 – 2027', homeroomTeacherId: 'gv_4', note: 'Lớp chất lượng cao Khối 7' },
    { id: 'cls_8c1', gradeLevelId: 'gl_8', name: '8C1', academicYear: '2026 – 2027', homeroomTeacherId: 'gv_2', note: 'Lớp trọng điểm Khối 8' },
    { id: 'cls_8c2', gradeLevelId: 'gl_8', name: '8C2', academicYear: '2026 – 2027', homeroomTeacherId: 'gv_3', note: 'Lớp tiêu chuẩn Khối 8' },
    { id: 'cls_9b1', gradeLevelId: 'gl_9', name: '9B1', academicYear: '2026 – 2027', homeroomTeacherId: 'gv_3', note: 'Lớp ôn thi vào 10' },
    { id: 'cls_10a1', gradeLevelId: 'gl_10', name: '10A1', academicYear: '2026 – 2027', homeroomTeacherId: 'gv_1', note: 'Lớp THPT tổ hợp Tự nhiên' },
  ];

  const subjects: Subject[] = [
    {
      id: 'sub_toan',
      code: 'TOAN',
      name: 'Toán học',
      evaluationType: 'numeric',
      criteria: [
        { id: 'c_tx1', name: 'Thường xuyên 1', weight: 1, maxScore: 10 },
        { id: 'c_tx2', name: 'Thường xuyên 2', weight: 1, maxScore: 10 },
        { id: 'c_gk', name: 'Giữa kỳ', weight: 2, maxScore: 10 },
        { id: 'c_ck', name: 'Cuối kỳ', weight: 3, maxScore: 10 },
      ],
    },
    {
      id: 'sub_van',
      code: 'NVAN',
      name: 'Ngữ văn',
      evaluationType: 'numeric',
      criteria: [
        { id: 'c_tx1', name: 'Thường xuyên 1', weight: 1, maxScore: 10 },
        { id: 'c_proj', name: 'Dự án / Thuyết trình', weight: 1, maxScore: 10 },
        { id: 'c_gk', name: 'Giữa kỳ', weight: 2, maxScore: 10 },
        { id: 'c_ck', name: 'Cuối kỳ', weight: 3, maxScore: 10 },
      ],
    },
    {
      id: 'sub_anh',
      code: 'TANH',
      name: 'Tiếng Anh',
      evaluationType: 'numeric',
      criteria: [
        { id: 'c_speak', name: 'Kỹ năng Nói', weight: 1, maxScore: 10 },
        { id: 'c_tx1', name: 'Kiểm tra 15p', weight: 1, maxScore: 10 },
        { id: 'c_gk', name: 'Giữa kỳ', weight: 2, maxScore: 10 },
        { id: 'c_ck', name: 'Cuối kỳ', weight: 3, maxScore: 10 },
      ],
    },
    {
      id: 'sub_khtn',
      code: 'KHTN',
      name: 'Khoa học tự nhiên',
      evaluationType: 'numeric',
      criteria: [
        { id: 'c_lab', name: 'Thực hành phòng Lab', weight: 1, maxScore: 10 },
        { id: 'c_gk', name: 'Giữa kỳ', weight: 2, maxScore: 10 },
        { id: 'c_ck', name: 'Cuối kỳ', weight: 3, maxScore: 10 },
      ],
    },
    {
      id: 'sub_hdtn',
      code: 'HDTN',
      name: 'Hoạt động trải nghiệm',
      evaluationType: 'qualitative',
      criteria: [
        { id: 'c_thamgia', name: 'Mức độ tham gia', weight: 1, maxScore: 10 },
        { id: 'c_hop_tac', name: 'Kỹ năng hợp tác nhóm', weight: 1, maxScore: 10 },
      ],
    },
  ];

  const teachers: TeacherAccount[] = [
    {
      id: 'gv_1',
      code: 'BGH001',
      fullName: 'Nguyễn Minh Trí',
      username: 'hieutruong',
      passwordHash: bghPwd.hash,
      passwordSalt: bghPwd.salt,
      role: 'ADMIN_BGH',
      active: true,
      approvalStatus: 'approved',
      mustChangePassword: !process.env.SCHOOL_ADMIN_PASSWORD?.trim(),
      homeroomClassId: 'cls_10a1',
      assignments: [{ classId: 'cls_10a1', subjectId: 'sub_toan' }],
      phone: '0901234501',
      email: 'minhtri.bgh@minhkhai.edu.vn',
      createdAt: nowIso,
      lastLoginAt: null,
    },
    {
      id: 'gv_2',
      code: 'GV014',
      fullName: 'Trần Thị Lan Anh',
      username: 'gvcn8c1',
      passwordHash: gvcnPwd.hash,
      passwordSalt: gvcnPwd.salt,
      role: 'GVCN',
      active: true,
      approvalStatus: 'approved',
      homeroomClassId: 'cls_8c1',
      assignments: [
        { classId: 'cls_8c1', subjectId: 'sub_van' },
        { classId: 'cls_8c2', subjectId: 'sub_van' },
        { classId: 'cls_8c1', subjectId: 'sub_hdtn' },
      ],
      phone: '0912345602',
      email: 'lananh.gv@minhkhai.edu.vn',
      createdAt: nowIso,
      lastLoginAt: null,
    },
    {
      id: 'gv_3',
      code: 'GV022',
      fullName: 'Phạm Quốc Huy',
      username: 'gvtoan',
      passwordHash: gvToanPwd.hash,
      passwordSalt: gvToanPwd.salt,
      role: 'GVBM',
      active: true,
      approvalStatus: 'approved',
      homeroomClassId: null,
      assignments: [
        { classId: 'cls_8c1', subjectId: 'sub_toan' },
        { classId: 'cls_8c2', subjectId: 'sub_toan' },
        { classId: 'cls_9b1', subjectId: 'sub_toan' },
        { classId: 'cls_10a1', subjectId: 'sub_toan' },
      ],
      phone: '0987654303',
      email: 'quochuy.toan@minhkhai.edu.vn',
      createdAt: nowIso,
      lastLoginAt: null,
    },
    {
      id: 'gv_4',
      code: 'GV031',
      fullName: 'Lê Hoàng Mai',
      username: 'gvanh',
      passwordHash: gvAnhPwd.hash,
      passwordSalt: gvAnhPwd.salt,
      role: 'GVBM',
      active: true,
      approvalStatus: 'approved',
      homeroomClassId: null,
      assignments: [
        { classId: 'cls_8c1', subjectId: 'sub_anh' },
        { classId: 'cls_7a1', subjectId: 'sub_anh' },
        { classId: 'cls_5a1', subjectId: 'sub_anh' },
        { classId: 'cls_8c1', subjectId: 'sub_khtn' },
      ],
      phone: '0938112204',
      email: 'hoangmai.anh@minhkhai.edu.vn',
      createdAt: nowIso,
      lastLoginAt: null,
    },
  ];

  const students: Student[] = [
    { id: 'hs_1', code: 'HS8C1-01', fullName: 'Nguyễn Hà Linh', gender: 'Nữ', dob: '2013-04-12', classId: 'cls_8c1', parentName: 'Chị Nguyễn Thu Hà', parentPhone: '0918456701', parentEmail: 'thuha.ph@example.com', status: 'active', note: 'Lớp phó học tập, tích cực hỗ trợ bạn bè' },
    { id: 'hs_2', code: 'HS8C1-02', fullName: 'Trần Minh Quân', gender: 'Nam', dob: '2013-08-21', classId: 'cls_8c1', parentName: 'Anh Trần Văn Hùng', parentPhone: '0909345602', parentEmail: 'vanhung.ph@example.com', status: 'active', note: 'Tư duy Toán tốt nhưng cần nhắc tập trung trong giờ' },
    { id: 'hs_3', code: 'HS8C1-03', fullName: 'Lê Thảo Vy', gender: 'Nữ', dob: '2013-02-05', classId: 'cls_8c1', parentName: 'Chị Phạm Ngọc Dung', parentPhone: '0977234503', parentEmail: 'ngocdung.ph@example.com', status: 'active', note: 'Khả năng thuyết trình Ngữ văn nổi bật' },
    { id: 'hs_4', code: 'HS8C1-04', fullName: 'Phạm Gia Bảo', gender: 'Nam', dob: '2013-11-18', classId: 'cls_8c1', parentName: 'Anh Phạm Đức Long', parentPhone: '0913112204', parentEmail: 'duclong.ph@example.com', status: 'active', note: 'Cần phối hợp gia đình nhắc hoàn thành bài tập về nhà' },
    { id: 'hs_5', code: 'HS8C1-05', fullName: 'Vũ Khánh An', gender: 'Nữ', dob: '2013-06-30', classId: 'cls_8c1', parentName: 'Chị Vũ Mỹ Linh', parentPhone: '0905667705', parentEmail: 'mylinh.ph@example.com', status: 'active', note: 'Học đều các môn, hòa đồng' },
    { id: 'hs_6', code: 'HS8C1-06', fullName: 'Đỗ Nhật Nam', gender: 'Nam', dob: '2013-09-14', classId: 'cls_8c1', parentName: 'Anh Đỗ Hoàng Sơn', parentPhone: '0988990006', parentEmail: 'hoangson.ph@example.com', status: 'active', note: 'Yêu thích thực hành Khoa học tự nhiên' },
    { id: 'hs_7', code: 'HS8C2-01', fullName: 'Bùi Phương Nhi', gender: 'Nữ', dob: '2013-03-19', classId: 'cls_8c2', parentName: 'Chị Bùi Thanh Tâm', parentPhone: '0912334407', parentEmail: 'thanhtam.ph@example.com', status: 'active', note: '' },
    { id: 'hs_8', code: 'HS8C2-02', fullName: 'Hoàng Đức Anh', gender: 'Nam', dob: '2013-07-02', classId: 'cls_8c2', parentName: 'Anh Hoàng Tuấn Kiệt', parentPhone: '0908223308', parentEmail: 'tuankiet.ph@example.com', status: 'active', note: '' },
    { id: 'hs_9', code: 'HS7A1-01', fullName: 'Ngô Minh Châu', gender: 'Nữ', dob: '2014-05-11', classId: 'cls_7a1', parentName: 'Chị Ngô Mai Hương', parentPhone: '0919887709', parentEmail: 'maihuong.ph@example.com', status: 'active', note: '' },
    { id: 'hs_10', code: 'HS7A1-02', fullName: 'Đặng Quốc Khánh', gender: 'Nam', dob: '2014-10-08', classId: 'cls_7a1', parentName: 'Anh Đặng Quang Vinh', parentPhone: '0976554410', parentEmail: 'quangvinh.ph@example.com', status: 'active', note: '' },
    { id: 'hs_11', code: 'HS9B1-01', fullName: 'Trương Quỳnh Anh', gender: 'Nữ', dob: '2012-01-24', classId: 'cls_9b1', parentName: 'Chị Trương Kim Chi', parentPhone: '0904112211', parentEmail: 'kimchi.ph@example.com', status: 'active', note: 'Đội tuyển HSG Toán cấp quận' },
    { id: 'hs_12', code: 'HS9B1-02', fullName: 'Lý Tuấn Kiệt', gender: 'Nam', dob: '2012-12-03', classId: 'cls_9b1', parentName: 'Anh Lý Thành Nam', parentPhone: '0983445512', parentEmail: 'thanhnam.ph@example.com', status: 'active', note: '' },
    { id: 'hs_13', code: 'HS10A1-01', fullName: 'Nguyễn Bảo Trâm', gender: 'Nữ', dob: '2011-08-15', classId: 'cls_10a1', parentName: 'Anh Nguyễn Văn Bình', parentPhone: '0915778813', parentEmail: 'vanbinh.ph@example.com', status: 'active', note: '' },
    { id: 'hs_14', code: 'HS5A1-01', fullName: 'Phan Gia Hân', gender: 'Nữ', dob: '2016-06-09', classId: 'cls_5a1', parentName: 'Chị Phan Thị Hạnh', parentPhone: '0932114414', parentEmail: 'thihanh.ph@example.com', status: 'active', note: 'Chăm ngoan, chữ viết đẹp' },
  ];

  const makeGrade = (
    studentId: string,
    classId: string,
    subjectId: string,
    scores: Record<string, number | string>,
    qualitativeResult: 'Tốt' | 'Đạt' | 'Chưa đạt' | null = null,
  ): GradeRecord => {
    const sub = subjects.find((s) => s.id === subjectId)!;
    return {
      id: `gr_${studentId}_${subjectId}_HK1`,
      studentId,
      classId,
      subjectId,
      term: 'HK1',
      scores,
      average: computeWeightedAverageServer(scores, sub),
      qualitativeResult,
      updatedBy: 'Phạm Quốc Huy',
      updatedAt: nowIso,
    };
  };

  const grades: GradeRecord[] = [
    makeGrade('hs_1', 'cls_8c1', 'sub_toan', { c_tx1: 9.5, c_tx2: 9.0, c_gk: 9.2, c_ck: 9.5 }),
    makeGrade('hs_2', 'cls_8c1', 'sub_toan', { c_tx1: 7.5, c_tx2: 6.5, c_gk: 7.0, c_ck: 7.2 }),
    makeGrade('hs_3', 'cls_8c1', 'sub_toan', { c_tx1: 8.5, c_tx2: 8.0, c_gk: 8.4, c_ck: 8.5 }),
    makeGrade('hs_4', 'cls_8c1', 'sub_toan', { c_tx1: 5.5, c_tx2: 4.5, c_gk: 5.0, c_ck: 5.2 }),
    makeGrade('hs_5', 'cls_8c1', 'sub_toan', { c_tx1: 8.0, c_tx2: 8.5, c_gk: 8.2, c_ck: 8.6 }),
    makeGrade('hs_6', 'cls_8c1', 'sub_toan', { c_tx1: 7.5, c_tx2: 8.0, c_gk: 7.8, c_ck: 8.0 }),
    makeGrade('hs_1', 'cls_8c1', 'sub_van', { c_tx1: 9.0, c_proj: 9.5, c_gk: 8.8, c_ck: 9.2 }),
    makeGrade('hs_2', 'cls_8c1', 'sub_van', { c_tx1: 6.5, c_proj: 7.0, c_gk: 6.2, c_ck: 6.5 }),
    makeGrade('hs_3', 'cls_8c1', 'sub_van', { c_tx1: 9.5, c_proj: 9.5, c_gk: 9.2, c_ck: 9.5 }),
    makeGrade('hs_4', 'cls_8c1', 'sub_van', { c_tx1: 6.0, c_proj: 6.5, c_gk: 5.5, c_ck: 5.8 }),
    makeGrade('hs_5', 'cls_8c1', 'sub_van', { c_tx1: 8.5, c_proj: 8.0, c_gk: 8.3, c_ck: 8.4 }),
    makeGrade('hs_6', 'cls_8c1', 'sub_van', { c_tx1: 7.0, c_proj: 7.5, c_gk: 7.2, c_ck: 7.5 }),
    makeGrade('hs_1', 'cls_8c1', 'sub_anh', { c_speak: 9.5, c_tx1: 9.0, c_gk: 9.2, c_ck: 9.4 }),
    makeGrade('hs_2', 'cls_8c1', 'sub_anh', { c_speak: 7.5, c_tx1: 7.0, c_gk: 6.8, c_ck: 7.0 }),
    makeGrade('hs_3', 'cls_8c1', 'sub_anh', { c_speak: 8.8, c_tx1: 8.5, c_gk: 8.6, c_ck: 8.9 }),
    makeGrade('hs_4', 'cls_8c1', 'sub_anh', { c_speak: 6.0, c_tx1: 5.5, c_gk: 5.8, c_ck: 6.0 }),
    makeGrade('hs_5', 'cls_8c1', 'sub_anh', { c_speak: 8.5, c_tx1: 8.2, c_gk: 8.4, c_ck: 8.7 }),
    makeGrade('hs_6', 'cls_8c1', 'sub_anh', { c_speak: 8.0, c_tx1: 7.8, c_gk: 7.9, c_ck: 8.1 }),
    makeGrade('hs_1', 'cls_8c1', 'sub_khtn', { c_lab: 9.5, c_gk: 9.0, c_ck: 9.3 }),
    makeGrade('hs_2', 'cls_8c1', 'sub_khtn', { c_lab: 8.0, c_gk: 7.2, c_ck: 7.5 }),
    makeGrade('hs_4', 'cls_8c1', 'sub_khtn', { c_lab: 6.5, c_gk: 5.2, c_ck: 5.5 }),
    makeGrade('hs_6', 'cls_8c1', 'sub_khtn', { c_lab: 9.5, c_gk: 8.8, c_ck: 9.0 }),
    makeGrade('hs_1', 'cls_8c1', 'sub_hdtn', { c_thamgia: 'Tốt', c_hop_tac: 'Tốt' }, 'Tốt'),
    makeGrade('hs_2', 'cls_8c1', 'sub_hdtn', { c_thamgia: 'Đạt', c_hop_tac: 'Đạt' }, 'Đạt'),
    makeGrade('hs_7', 'cls_8c2', 'sub_toan', { c_tx1: 8.0, c_tx2: 8.2, c_gk: 8.1, c_ck: 8.4 }),
    makeGrade('hs_8', 'cls_8c2', 'sub_toan', { c_tx1: 7.0, c_tx2: 6.8, c_gk: 7.1, c_ck: 7.3 }),
    makeGrade('hs_9', 'cls_7a1', 'sub_anh', { c_speak: 9.0, c_tx1: 8.8, c_gk: 8.9, c_ck: 9.1 }),
    makeGrade('hs_10', 'cls_7a1', 'sub_anh', { c_speak: 7.5, c_tx1: 7.2, c_gk: 7.4, c_ck: 7.8 }),
    makeGrade('hs_11', 'cls_9b1', 'sub_toan', { c_tx1: 9.5, c_tx2: 9.5, c_gk: 9.4, c_ck: 9.6 }),
    makeGrade('hs_12', 'cls_9b1', 'sub_toan', { c_tx1: 7.8, c_tx2: 8.0, c_gk: 7.6, c_ck: 8.1 }),
    makeGrade('hs_13', 'cls_10a1', 'sub_toan', { c_tx1: 8.8, c_tx2: 8.5, c_gk: 8.7, c_ck: 9.0 }),
    makeGrade('hs_14', 'cls_5a1', 'sub_anh', { c_speak: 9.2, c_tx1: 9.0, c_gk: 9.0, c_ck: 9.4 }),
  ];

  const dailyLogs: DailyLog[] = [
    {
      id: 'log_1',
      studentId: 'hs_1',
      classId: 'cls_8c1',
      teacherId: 'gv_3',
      teacherName: 'Phạm Quốc Huy',
      subjectName: 'Toán học',
      date: daysAgoIso(0),
      createdAt: new Date(Date.now() - 1000 * 60 * 90).toISOString(),
      content: 'Em Hà Linh lớp 8C1 phát biểu ý kiến tích cực, trình bày lời giải bài hình học rất mạch lạc và hỗ trợ bạn cùng bàn sửa lỗi sai.',
      aiStatus: 'analyzed',
      sentiment: 'positive',
      urgentAction: false,
      urgencyReason: 'Ghi nhận khen ngợi tích cực, không cần xử lý khẩn.',
      category: 'Phát biểu tích cực',
      suggestedAction: 'Tuyên dương trước lớp trong tiết sinh hoạt cuối tuần và gửi tin nhắn khen ngợi tới phụ huynh.',
      resolutionStatus: 'resolved',
      resolvedNote: 'Đã ghi vào bảng tuyên dương tuần.',
    },
    {
      id: 'log_2',
      studentId: 'hs_2',
      classId: 'cls_8c1',
      teacherId: 'gv_3',
      teacherName: 'Phạm Quốc Huy',
      subjectName: 'Toán học',
      date: daysAgoIso(0),
      createdAt: new Date(Date.now() - 1000 * 60 * 50).toISOString(),
      content: 'Em Quân lớp 8C1 nói chuyện riêng nhiều lần trong giờ giảng bài mới, đã nhắc nhở 2 lần nhưng vẫn mất tập trung.',
      aiStatus: 'analyzed',
      sentiment: 'negative',
      urgentAction: false,
      urgencyReason: 'Vi phạm kỷ luật mức độ nhẹ đến trung bình, nên nhắc nhở sớm trong ngày.',
      category: 'Kỷ luật lớp học',
      suggestedAction: 'GVCN trao đổi nhẹ nhàng riêng với em Quân cuối buổi và cân nhắc điều chỉnh vị trí ngồi giúp em tập trung hơn.',
      resolutionStatus: 'open',
      resolvedNote: '',
    },
    {
      id: 'log_3',
      studentId: 'hs_4',
      classId: 'cls_8c1',
      teacherId: 'gv_4',
      teacherName: 'Lê Hoàng Mai',
      subjectName: 'Tiếng Anh',
      date: daysAgoIso(1),
      createdAt: new Date(Date.now() - 1000 * 60 * 60 * 22).toISOString(),
      content: 'Em Phạm Gia Bảo không làm bài tập về nhà 3 buổi liên tiếp, có biểu hiện mệt mỏi, gục xuống bàn và tránh giao tiếp với bạn bè.',
      aiStatus: 'analyzed',
      sentiment: 'negative',
      urgentAction: true,
      urgencyReason: 'Có dấu hiệu sa sút học tập liên tiếp kèm biểu hiện tâm lý/sức khỏe cần can thiệp kịp thời.',
      category: 'Tâm lý & Hỗ trợ',
      suggestedAction: 'GVCN gặp riêng hỏi thăm tình hình sức khỏe/tâm lý của em hôm nay và gọi điện phối hợp trực tiếp với phụ huynh.',
      resolutionStatus: 'open',
      resolvedNote: '',
    },
    {
      id: 'log_4',
      studentId: 'hs_3',
      classId: 'cls_8c1',
      teacherId: 'gv_2',
      teacherName: 'Trần Thị Lan Anh',
      subjectName: 'Ngữ văn',
      date: daysAgoIso(2),
      createdAt: new Date(Date.now() - 1000 * 60 * 60 * 48).toISOString(),
      content: 'Em Lê Thảo Vy chuẩn bị bài thuyết trình nhóm rất sáng tạo, dẫn dắt thảo luận tự tin giúp tiết học sôi nổi.',
      aiStatus: 'analyzed',
      sentiment: 'positive',
      urgentAction: false,
      urgencyReason: 'Thành tích nổi bật cần khích lệ.',
      category: 'Năng lực thuyết trình',
      suggestedAction: 'Cộng điểm khuyến khích vào cột Dự án và chia sẻ thành tích với gia đình cuối tuần.',
      resolutionStatus: 'resolved',
      resolvedNote: '',
    },
    {
      id: 'log_5',
      studentId: 'hs_6',
      classId: 'cls_8c1',
      teacherId: 'gv_4',
      teacherName: 'Lê Hoàng Mai',
      subjectName: 'Khoa học tự nhiên',
      date: daysAgoIso(3),
      createdAt: new Date(Date.now() - 1000 * 60 * 60 * 72).toISOString(),
      content: 'Em Đỗ Nhật Nam thao tác thí nghiệm cẩn thận, chủ động thu dọn dụng cụ gọn gàng sau giờ thực hành.',
      aiStatus: 'analyzed',
      sentiment: 'positive',
      urgentAction: false,
      urgencyReason: 'Ý thức tự giác tốt.',
      category: 'Ý thức học tập',
      suggestedAction: 'Ghi nhận điểm cộng thực hành và biểu dương tinh thần trách nhiệm.',
      resolutionStatus: 'resolved',
      resolvedNote: '',
    },
    {
      id: 'log_6',
      studentId: 'hs_1',
      classId: 'cls_8c1',
      teacherId: 'gv_2',
      teacherName: 'Trần Thị Lan Anh',
      subjectName: 'Ngữ văn',
      date: daysAgoIso(5),
      createdAt: new Date(Date.now() - 1000 * 60 * 60 * 120).toISOString(),
      content: 'Em Hà Linh viết bài phân tích tác phẩm sâu sắc, đạt điểm cao nhất lớp.',
      aiStatus: 'analyzed',
      sentiment: 'positive',
      urgentAction: false,
      urgencyReason: 'Khen thưởng học tập.',
      category: 'Thành tích học tập',
      suggestedAction: 'Đọc trích đoạn bài viết làm mẫu cho cả lớp tham khảo.',
      resolutionStatus: 'resolved',
      resolvedNote: '',
    },
    {
      id: 'log_7',
      studentId: 'hs_8',
      classId: 'cls_8c2',
      teacherId: 'gv_3',
      teacherName: 'Phạm Quốc Huy',
      subjectName: 'Toán học',
      date: daysAgoIso(2),
      createdAt: new Date(Date.now() - 1000 * 60 * 60 * 44).toISOString(),
      content: 'Em Hoàng Đức Anh tự ý ra khỏi lớp trước khi hết tiết 10 phút không xin phép giáo viên.',
      aiStatus: 'analyzed',
      sentiment: 'negative',
      urgentAction: true,
      urgencyReason: 'Hành vi tự ý rời lớp liên quan đến an toàn học sinh và nội quy nghiêm trọng.',
      category: 'Chuyên cần & An toàn',
      suggestedAction: 'Xác minh ngay vị trí học sinh, báo GVCN 8C2 và thông tin cho gia đình trong ngày.',
      resolutionStatus: 'open',
      resolvedNote: '',
    },
    {
      id: 'log_8',
      studentId: 'hs_11',
      classId: 'cls_9b1',
      teacherId: 'gv_3',
      teacherName: 'Phạm Quốc Huy',
      subjectName: 'Toán học',
      date: daysAgoIso(4),
      createdAt: new Date(Date.now() - 1000 * 60 * 60 * 96).toISOString(),
      content: 'Em Trương Quỳnh Anh hoàn thành xuất sắc đề ôn luyện số 4 với 9.75 điểm, tinh thần tự học rất tốt.',
      aiStatus: 'analyzed',
      sentiment: 'positive',
      urgentAction: false,
      urgencyReason: 'Ghi nhận tích cực.',
      category: 'Thành tích học tập',
      suggestedAction: 'Đề xuất khen thưởng cuối tháng của khối 9.',
      resolutionStatus: 'resolved',
      resolvedNote: '',
    },
    {
      id: 'log_9',
      studentId: 'hs_2',
      classId: 'cls_8c1',
      teacherId: 'gv_2',
      teacherName: 'Trần Thị Lan Anh',
      subjectName: 'Ngữ văn',
      date: daysAgoIso(11),
      createdAt: new Date(Date.now() - 1000 * 60 * 60 * 24 * 11).toISOString(),
      content: 'Em Trần Minh Quân xung phong đọc diễn cảm đoạn trích, thái độ tiến bộ rõ rệt so với tuần trước.',
      aiStatus: 'analyzed',
      sentiment: 'positive',
      urgentAction: false,
      urgencyReason: 'Tiến bộ đáng khích lệ.',
      category: 'Phát biểu tích cực',
      suggestedAction: 'Tiếp tục giao các nhiệm vụ ngắn giúp em duy trì hứng thú.',
      resolutionStatus: 'resolved',
      resolvedNote: '',
    },
  ];

  const parentMessages: ParentMessageRecord[] = [
    {
      id: 'pm_1',
      studentId: 'hs_1',
      classId: 'cls_8c1',
      teacherId: 'gv_2',
      teacherName: 'Trần Thị Lan Anh',
      periodLabel: 'Tuần học vừa qua',
      tone: 'praise',
      channel: 'zalo_sms',
      subject: 'Khen ngợi tinh thần học tập của em Nguyễn Hà Linh — Lớp 8C1',
      message:
        'Kính chào chị Nguyễn Thu Hà,\n\nCô Lan Anh — GVCN lớp 8C1 xin gửi tới gia đình tin vui về tình hình học tập của em Hà Linh trong tuần vừa qua. Em luôn giữ phong độ xuất sắc (ĐTB 9.3), tích cực phát biểu xây dựng bài ở môn Toán và đạt điểm cao nhất lớp môn Ngữ văn, đồng thời rất nhiệt tình hỗ trợ bạn cùng bàn.\n\nGia đình hãy dành lời khen khích lệ để em tiếp tục phát huy tinh thần học tập tuyệt vời này nhé.\n\nTrân trọng,\nCô Trần Thị Lan Anh',
      createdAt: new Date(Date.now() - 1000 * 60 * 60 * 30).toISOString(),
    },
  ];

  const attendance: AttendanceRecord[] = [
    { id: 'att_1', studentId: 'hs_1', classId: 'cls_8c1', date: daysAgoIso(0), status: 'present', note: '', updatedBy: 'Trần Thị Lan Anh', updatedAt: nowIso },
    { id: 'att_2', studentId: 'hs_2', classId: 'cls_8c1', date: daysAgoIso(0), status: 'late', note: 'Muộn 10 phút đầu giờ', updatedBy: 'Trần Thị Lan Anh', updatedAt: nowIso },
    { id: 'att_3', studentId: 'hs_3', classId: 'cls_8c1', date: daysAgoIso(0), status: 'present', note: '', updatedBy: 'Trần Thị Lan Anh', updatedAt: nowIso },
    { id: 'att_4', studentId: 'hs_4', classId: 'cls_8c1', date: daysAgoIso(0), status: 'unexcused', note: 'Chưa có phép, đã gọi gia đình', updatedBy: 'Trần Thị Lan Anh', updatedAt: nowIso },
    { id: 'att_5', studentId: 'hs_5', classId: 'cls_8c1', date: daysAgoIso(0), status: 'present', note: '', updatedBy: 'Trần Thị Lan Anh', updatedAt: nowIso },
    { id: 'att_6', studentId: 'hs_6', classId: 'cls_8c1', date: daysAgoIso(0), status: 'present', note: '', updatedBy: 'Trần Thị Lan Anh', updatedAt: nowIso },
    { id: 'att_7', studentId: 'hs_2', classId: 'cls_8c1', date: daysAgoIso(2), status: 'late', note: 'Muộn 5 phút', updatedBy: 'Trần Thị Lan Anh', updatedAt: nowIso },
    { id: 'att_8', studentId: 'hs_4', classId: 'cls_8c1', date: daysAgoIso(3), status: 'excused', note: 'Phụ huynh xin nghỉ ốm', updatedBy: 'Trần Thị Lan Anh', updatedAt: nowIso },
  ];

  return {
    version: 3,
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
    auditLogs: [
      {
        id: 'aud_init',
        timestamp: nowIso,
        actorId: 'gv_1',
        actorName: 'Nguyễn Minh Trí',
        actorRole: 'ADMIN_BGH',
        action: 'KHỞI TẠO MÁY CHỦ LAN',
        target: 'Trường Liên Cấp Minh Khai',
        detail: 'Khởi tạo cơ sở dữ liệu tập trung nội bộ nhà trường với đồng bộ đa thiết bị.',
      },
    ],
  };
}

// RBAC helpers enforced authoritatively on server
function isAdmin(user: TeacherAccount): boolean {
  return user.role === 'ADMIN_BGH';
}

function canAccessClassServer(user: TeacherAccount, classId: string): boolean {
  if (user.role === 'ADMIN_BGH') return true;
  if (user.homeroomClassId === classId) return true;
  return user.assignments.some((a) => a.classId === classId);
}

function canEditGradeServer(user: TeacherAccount, classId: string, subjectId: string): boolean {
  if (user.role === 'ADMIN_BGH') return true;
  return user.assignments.some((a) => a.classId === classId && a.subjectId === subjectId);
}

function canContactParentsServer(user: TeacherAccount, classId: string): boolean {
  if (user.role === 'ADMIN_BGH') return true;
  return user.role === 'GVCN' && user.homeroomClassId === classId;
}

function canCustomizeSubjectServer(user: TeacherAccount, subjectId: string): boolean {
  if (user.role === 'ADMIN_BGH') return true;
  return user.assignments.some((a) => a.subjectId === subjectId);
}

function studentInClass(state: AppDatabaseState, studentId: string, classId: string): boolean {
  return state.students.some((s) => s.id === studentId && s.classId === classId);
}

export class LocalSchoolStore {
  private storage: SqliteSchoolStorage;
  private state: AppDatabaseState;
  private revision = 1;
  private sessions = new Map<string, ServerSession>();
  // Separate ephemeral tokens scoped ONLY to stateless AI/local helpers for Solo Teacher mode
  private soloAiSessions = new Map<string, { expiresAt: number; loopback: boolean }>();
  // Brute-force login lockout tracker (keyed by username and IP)
  private loginFailures = new Map<string, FailedLoginTracker>();
  private sseClients = new Set<{ id: string; send: (payload: string) => void }>();
  private needsPersist = false;

  constructor() {
    ensureDirs();
    this.storage = new SqliteSchoolStorage(DATA_DIR, BACKUPS_DIR);
    this.state = this.loadFromSqliteOrMigrate();
    this.ensureDailyBackup();
  }

  private normalizeLoadedState(parsed: AppDatabaseState): AppDatabaseState {
    const envAdminPwd = process.env.SCHOOL_ADMIN_PASSWORD?.trim();
    if (envAdminPwd) {
      const admin = parsed.teachers.find((t) => t.username === 'hieutruong' && t.role === 'ADMIN_BGH');
      if (admin && !verifyPasswordServer(envAdminPwd, admin.passwordHash, admin.passwordSalt)) {
        const hashed = hashPasswordServer(envAdminPwd);
        admin.passwordHash = hashed.hash;
        admin.passwordSalt = hashed.salt;
        admin.mustChangePassword = false;
      }
    }
    const envInvite = process.env.SCHOOL_INVITE_CODE?.trim().toUpperCase();
    if (envInvite) {
      parsed.schoolConfig.inviteCode = envInvite;
    }
    if (rotatePublishedDefaults(parsed)) this.needsPersist = true;
    return {
      ...parsed,
      version: Math.max(parsed.version || 4, 4),
      schoolConfig: {
        ...parsed.schoolConfig,
        gradeLocks: parsed.schoolConfig.gradeLocks || {},
      },
      attendance: Array.isArray(parsed.attendance) ? parsed.attendance : [],
      teachers: parsed.teachers.map((t) => ({
        ...t,
        approvalStatus: t.approvalStatus ?? 'approved',
      })),
      archives: this.storage.listArchiveMetas(),
    };
  }

  private loadFromSqliteOrMigrate(): AppDatabaseState {
    try {
      const existing = this.storage.loadStateAndRevision();
      if (existing) {
        this.revision = existing.revision;
        const normalized = this.normalizeLoadedState(existing.state);
        if (this.needsPersist) {
          this.storage.persistFullState(normalized, this.revision);
          this.needsPersist = false;
        }
        return normalized;
      }

      // One-time seamless migration from legacy ./data/school-db.json if present
      const legacy = this.storage.tryReadLegacyJson();
      if (legacy) {
        const normalized = this.normalizeLoadedState(legacy);
        normalized.auditLogs = [
          ...normalized.auditLogs,
          {
            id: `aud_sqlite_${crypto.randomBytes(5).toString('hex')}`,
            timestamp: new Date().toISOString(),
            actorId: 'system',
            actorName: 'Máy chủ Trường',
            actorRole: 'ADMIN_BGH',
            action: 'NÂNG CẤP CƠ SỞ DỮ LIỆU',
            target: 'SQLite WAL',
            detail: 'Chuyển đổi an toàn toàn bộ dữ liệu từ school-db.json sang SQLite WAL cục bộ.',
          },
        ];
        this.revision = 1;
        this.storage.persistFullState(normalized, this.revision);
        return normalized;
      }
    } catch (err) {
      console.error('[SchoolStore] Error loading SQLite DB, creating fresh seed:', err);
    }

    const seeded = this.normalizeLoadedState(createInitialSeedState());
    this.revision = 1;
    this.storage.persistFullState(seeded, this.revision);
    return seeded;
  }

  private saveToDisk(nextState: AppDatabaseState): void {
    this.storage.persistFullState(nextState, this.revision);
  }

  private ensureDailyBackup(): void {
    try {
      const today = new Date().toISOString().slice(0, 10);
      const dailyFile = path.join(BACKUPS_DIR, `auto-${today}.json`);
      if (!fs.existsSync(dailyFile)) {
        this.createBackup(`auto-${today}.json`);
      }
      const dailySqlite = path.join(BACKUPS_DIR, `auto-${today}.db`);
      if (!fs.existsSync(dailySqlite)) {
        this.storage.createSqliteHotBackup(`auto-${today}.db`);
      }
    } catch {
      // non-fatal
    }
  }

  public getRevision(): number {
    return this.revision;
  }

  public getDbStats(): SqliteDbStats {
    return this.storage.getStats(this.revision);
  }

  public queryAuditLogs(
    viewer: TeacherAccount,
    opts: { search?: string; action?: string; limit?: number },
  ): AuditLogEntry[] {
    return this.storage.queryAuditLogs({
      search: opts.search,
      action: opts.action,
      limit: opts.limit,
      // Non-admin teachers only view their own audit records
      actorIdOnly: isAdmin(viewer) ? undefined : viewer.id,
    });
  }

  public listArchives(): SchoolYearArchiveMeta[] {
    return this.storage.listArchiveMetas();
  }

  public getArchiveDetail(viewer: TeacherAccount, archiveId: string): SchoolYearArchiveRecord | null {
    // Archived snapshots hold the whole school: BGH only
    if (!isAdmin(viewer)) return null;
    const rec = this.storage.getArchiveById(archiveId);
    if (!rec) return null;
    // Strip password hashes & restrict inviteCode on archived snapshot
    const sanitized: AppDatabaseState = {
      ...rec.snapshot,
      schoolConfig: {
        ...rec.snapshot.schoolConfig,
        inviteCode: isAdmin(viewer) ? rec.snapshot.schoolConfig.inviteCode : undefined,
      },
      teachers: rec.snapshot.teachers.map((t) => this.sanitizeTeacher(t)),
    };
    return { ...rec, snapshot: sanitized };
  }

  public registerSseClient(send: (payload: string) => void): () => void {
    const client = { id: crypto.randomBytes(8).toString('hex'), send };
    this.sseClients.add(client);
    return () => {
      this.sseClients.delete(client);
    };
  }

  public broadcastUpdate(action: string, actorId: string): void {
    const msg = JSON.stringify({
      type: 'state:updated',
      revision: this.revision,
      action,
      actorId,
      timestamp: new Date().toISOString(),
    });
    for (const client of this.sseClients) {
      try {
        client.send(msg);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }

  public sanitizeTeacher(t: TeacherAccount): TeacherAccount {
    return {
      ...t,
      passwordHash: '',
      passwordSalt: '',
    };
  }

  public getSanitizedState(viewer: TeacherAccount): AppDatabaseState {
    const schoolConfig: SchoolConfig = {
      ...this.state.schoolConfig,
      // Only ADMIN_BGH sees the school invite code
      inviteCode: isAdmin(viewer) ? this.state.schoolConfig.inviteCode : undefined,
    };
    const teachers = this.state.teachers.map((t) => this.sanitizeTeacher(t));
    if (isAdmin(viewer)) {
      return { ...this.state, schoolConfig, teachers, archives: this.storage.listArchiveMetas() };
    }
    // Teachers only receive data of the classes they teach or homeroom
    const allowed = (classId: string) => canAccessClassServer(viewer, classId);
    return {
      ...this.state,
      schoolConfig,
      teachers: teachers.map((t) => (t.id === viewer.id ? t : { ...t, phone: '', email: '', requestedNote: undefined })),
      students: this.state.students.filter((s) => allowed(s.classId)),
      grades: this.state.grades.filter((g) => allowed(g.classId)),
      attendance: (this.state.attendance || []).filter((a) => allowed(a.classId)),
      dailyLogs: this.state.dailyLogs.filter((l) => allowed(l.classId)),
      parentMessages: this.state.parentMessages.filter((m) => allowed(m.classId)),
      auditLogs: this.state.auditLogs.filter((a) => a.actorId === viewer.id),
      archives: this.storage.listArchiveMetas(),
    };
  }

  public getPublicBootstrap() {
    const { inviteCode: _hidden, ...publicConfig } = this.state.schoolConfig;
    return {
      schoolConfig: publicConfig,
      classes: this.state.classes.map((c) => ({ id: c.id, name: c.name, gradeLevelId: c.gradeLevelId })),
      subjects: this.state.subjects.map((s) => ({ id: s.id, name: s.name, code: s.code })),
      lanMode: true,
      dbEngine: 'SQLite WAL',
      revision: this.revision,
      serverTime: new Date().toISOString(),
    };
  }

  private appendAudit(actor: TeacherAccount, action: string, target: string, detail: string): void {
    const entry: AuditLogEntry = {
      id: `aud_${crypto.randomBytes(6).toString('hex')}`,
      timestamp: new Date().toISOString(),
      actorId: actor.id,
      actorName: actor.fullName,
      actorRole: actor.role,
      action,
      target,
      detail,
    };
    this.state.auditLogs = [...this.state.auditLogs.slice(-299), entry];
    this.storage.appendAuditEntry(entry);
  }

  // Session management (Bearer tokens held strictly in server memory)
  public createSession(teacherId: string, meta?: { userAgent?: string; ip?: string }): string {
    const token = crypto.randomBytes(32).toString('hex');
    const nowIso = new Date().toISOString();
    this.sessions.set(token, {
      sessionId: `sess_${crypto.randomBytes(6).toString('hex')}`,
      token,
      teacherId,
      deviceLabel: parseDeviceLabel(meta?.userAgent),
      ip: (meta?.ip || 'LAN nội bộ').slice(0, 48),
      createdAt: nowIso,
      lastSeenAt: nowIso,
      expiresAt: Date.now() + SESSION_TTL_MS,
    });
    return token;
  }

  public revokeSession(token: string): void {
    this.sessions.delete(token);
    this.soloAiSessions.delete(token);
  }

  public listActiveSessions(actor: TeacherAccount, currentToken: string): ActiveSessionInfo[] {
    const now = Date.now();
    const list: ActiveSessionInfo[] = [];
    for (const [tok, sess] of this.sessions.entries()) {
      if (sess.expiresAt < now) {
        this.sessions.delete(tok);
        continue;
      }
      if (!isAdmin(actor) && sess.teacherId !== actor.id) continue;
      const t = this.state.teachers.find((item) => item.id === sess.teacherId);
      if (!t) continue;
      list.push({
        sessionId: sess.sessionId,
        teacherId: t.id,
        teacherName: t.fullName,
        teacherRole: t.role,
        deviceLabel: sess.deviceLabel,
        ip: sess.ip,
        createdAt: sess.createdAt,
        lastSeenAt: sess.lastSeenAt,
        isCurrent: tok === currentToken,
      });
    }
    return list.sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));
  }

  public revokeSessionById(
    actor: TeacherAccount,
    sessionId: string,
  ): { ok: true } | { ok: false; status: number; error: string } {
    for (const [tok, sess] of this.sessions.entries()) {
      if (sess.sessionId !== sessionId) continue;
      if (!isAdmin(actor) && sess.teacherId !== actor.id) {
        return { ok: false, status: 403, error: 'Bạn chỉ có quyền thu hồi phiên đăng nhập của chính mình.' };
      }
      this.sessions.delete(tok);
      this.appendAudit(
        actor,
        'THU HỒI PHIÊN ĐĂNG NHẬP',
        sess.deviceLabel,
        `Thu hồi phiên ${sess.sessionId} (${sess.ip}).`,
      );
      return { ok: true };
    }
    return { ok: false, status: 404, error: 'Phiên đăng nhập không tồn tại hoặc đã kết thúc.' };
  }

  public revokeOtherSessions(actor: TeacherAccount, currentToken: string): number {
    let count = 0;
    for (const [tok, sess] of this.sessions.entries()) {
      if (sess.teacherId === actor.id && tok !== currentToken) {
        this.sessions.delete(tok);
        count++;
      }
    }
    if (count > 0) {
      this.appendAudit(
        actor,
        'ĐĂNG XUẤT CÁC THIẾT BỊ KHÁC',
        actor.username,
        `Đã thu hồi ${count} phiên đăng nhập khác của tài khoản.`,
      );
    }
    return count;
  }

  public createSoloAiSession(loopback: boolean): string {
    const now = Date.now();
    if (this.soloAiSessions.size > 500) {
      for (const [k, v] of this.soloAiSessions.entries()) {
        if (v.expiresAt < now) this.soloAiSessions.delete(k);
      }
    }
    if (this.soloAiSessions.size > 2000) {
      // Flood guard: drop the oldest tokens (Map keeps insertion order)
      for (const k of [...this.soloAiSessions.keys()].slice(0, 500)) this.soloAiSessions.delete(k);
    }
    const token = `solo_${crypto.randomBytes(32).toString('hex')}`;
    this.soloAiSessions.set(token, { expiresAt: now + SESSION_TTL_MS, loopback });
    return token;
  }

  /** requireLoopback: paid Gemini calls only for solo tokens issued to the server machine itself. */
  public isValidSoloAiToken(token: string, requireLoopback = false): boolean {
    const rec = this.soloAiSessions.get(token);
    if (!rec) return false;
    if (Date.now() > rec.expiresAt) {
      this.soloAiSessions.delete(token);
      return false;
    }
    if (requireLoopback && !rec.loopback) return false;
    rec.expiresAt = Date.now() + SESSION_TTL_MS;
    return true;
  }

  public authenticateToken(token: string): TeacherAccount | null {
    const sess = this.sessions.get(token);
    if (!sess) return null;
    if (Date.now() > sess.expiresAt) {
      this.sessions.delete(token);
      return null;
    }
    const teacher = this.state.teachers.find((t) => t.id === sess.teacherId);
    if (!teacher || !teacher.active || teacher.approvalStatus === 'pending' || teacher.approvalStatus === 'rejected') {
      this.sessions.delete(token);
      return null;
    }
    sess.expiresAt = Date.now() + SESSION_TTL_MS;
    sess.lastSeenAt = new Date().toISOString();
    return teacher;
  }

  private checkLoginLockout(key: string): number {
    const rec = this.loginFailures.get(key);
    if (!rec) return 0;
    const now = Date.now();
    if (rec.lockedUntil > now) {
      return Math.ceil((rec.lockedUntil - now) / 1000);
    }
    if (rec.lockedUntil === 0 && now - rec.firstFailedAt > LOGIN_WINDOW_MS) {
      this.loginFailures.delete(key);
    }
    return 0;
  }

  private recordLoginFailure(
    key: string,
    maxFailures = MAX_LOGIN_FAILURES,
  ): { lockedNow: boolean; remainingAttempts: number } {
    const now = Date.now();
    if (this.loginFailures.size > 5000) {
      for (const [k, v] of this.loginFailures) {
        if (v.lockedUntil < now && now - v.firstFailedAt > LOGIN_WINDOW_MS) this.loginFailures.delete(k);
      }
    }
    const existing = this.loginFailures.get(key);
    if (!existing || (existing.lockedUntil < now && now - existing.firstFailedAt > LOGIN_WINDOW_MS)) {
      this.loginFailures.set(key, { count: 1, firstFailedAt: now, lockedUntil: 0 });
      return { lockedNow: false, remainingAttempts: maxFailures - 1 };
    }
    existing.count += 1;
    if (existing.count >= maxFailures) {
      existing.lockedUntil = now + LOGIN_LOCKOUT_MS;
      return { lockedNow: true, remainingAttempts: 0 };
    }
    return { lockedNow: false, remainingAttempts: maxFailures - existing.count };
  }

  public verifyOwnPassword(actor: TeacherAccount, passwordInput: string): boolean {
    const target = this.state.teachers.find((t) => t.id === actor.id);
    if (!target) return false;
    return verifyPasswordServer(passwordInput, target.passwordHash, target.passwordSalt);
  }

  public login(
    usernameInput: string,
    passwordInput: string,
    meta?: { userAgent?: string; ip?: string },
  ): {
    ok: true;
    token: string;
    user: TeacherAccount;
    state: AppDatabaseState;
    revision: number;
  } | { ok: false; status: number; error: string } {
    const username = usernameInput.trim().toLowerCase();
    const ip = (meta?.ip || 'local').slice(0, 48);
    const ipKey = `ip:${ip}`;
    // Keyed by user+IP so a device guessing BGH's password cannot lock BGH out on other devices
    const userKey = `user:${username}|${ip}`;

    const lockedSec = Math.max(this.checkLoginLockout(userKey), this.checkLoginLockout(ipKey));
    if (lockedSec > 0) {
      const mins = Math.floor(lockedSec / 60);
      const secs = lockedSec % 60;
      const waitText = mins > 0 ? `${mins} phút ${secs} giây` : `${secs} giây`;
      return {
        ok: false,
        status: 429,
        error: `Tài khoản tạm khóa bảo vệ chống dò mật khẩu do nhập sai nhiều lần. Vui lòng thử lại sau ${waitText}.`,
      };
    }

    const account = this.state.teachers.find((t) => t.username.toLowerCase() === username);
    if (!account) {
      this.recordLoginFailure(userKey);
      this.recordLoginFailure(ipKey, MAX_IP_LOGIN_FAILURES);
      return { ok: false, status: 401, error: 'Tên đăng nhập hoặc mật khẩu chưa chính xác.' };
    }
    if (account.approvalStatus === 'pending') {
      return { ok: false, status: 403, error: 'Tài khoản của bạn đang chờ Ban Giám Hiệu phê duyệt phân quyền.' };
    }
    if (account.approvalStatus === 'rejected') {
      return { ok: false, status: 403, error: 'Yêu cầu đăng ký tài khoản này chưa được phê duyệt. Vui lòng liên hệ Ban Giám Hiệu.' };
    }
    if (!account.active) {
      return { ok: false, status: 403, error: 'Tài khoản này đang tạm khóa. Vui lòng liên hệ Ban Giám Hiệu.' };
    }
    const verified = verifyPasswordServer(passwordInput, account.passwordHash, account.passwordSalt);
    if (!verified) {
      const resUser = this.recordLoginFailure(userKey);
      this.recordLoginFailure(ipKey, MAX_IP_LOGIN_FAILURES);
      if (resUser.lockedNow) {
        this.appendAudit(
          account,
          'KHÓA TẠM CHỐNG DÒ MẬT KHẨU',
          account.username,
          `Tạm khóa đăng nhập 5 phút sau ${MAX_LOGIN_FAILURES} lần nhập sai mật khẩu (${meta?.ip || 'LAN'}).`,
        );
        return {
          ok: false,
          status: 429,
          error: `Đã nhập sai ${MAX_LOGIN_FAILURES} lần liên tiếp. Tài khoản tạm khóa 5 phút để bảo vệ dữ liệu nhà trường.`,
        };
      }
      return {
        ok: false,
        status: 401,
        error: `Tên đăng nhập hoặc mật khẩu chưa chính xác (còn ${resUser.remainingAttempts} lần thử trước khi tạm khóa).`,
      };
    }

    // Successful login: clear this user's counter (the per-IP counter keeps guarding other usernames)
    this.loginFailures.delete(userKey);

    account.lastLoginAt = new Date().toISOString();
    this.appendAudit(
      account,
      'ĐĂNG NHẬP LAN',
      account.username,
      `Đăng nhập trên ${parseDeviceLabel(meta?.userAgent)} (${meta?.ip || 'LAN'}).`,
    );
    this.revision++;
    this.saveToDisk(this.state);

    const token = this.createSession(account.id, meta);
    return {
      ok: true,
      token,
      user: this.sanitizeTeacher(account),
      state: this.getSanitizedState(account),
      revision: this.revision,
    };
  }

  public registerTeacher(input: {
    fullName: string;
    username: string;
    password: string;
    role: string;
    classId?: string;
    subjectId?: string;
    phone?: string;
    email?: string;
    inviteCode?: string;
    clientIp?: string;
  }): {
    ok: true;
    autoApproved: boolean;
    token?: string;
    user?: TeacherAccount;
    state?: AppDatabaseState;
    revision: number;
  } | { ok: false; status: number; error: string } {
    const fullName = input.fullName.trim().slice(0, 120);
    const username = input.username.trim().toLowerCase();
    if (fullName.length < 3) {
      return { ok: false, status: 400, error: 'Vui lòng nhập họ và tên đầy đủ (tối thiểu 3 ký tự).' };
    }
    if (!/^[a-z0-9._-]{4,30}$/.test(username)) {
      return { ok: false, status: 400, error: 'Tên đăng nhập gồm 4–30 ký tự chữ thường không dấu, số hoặc dấu chấm/gạch dưới.' };
    }
    if (this.state.teachers.some((t) => t.username.toLowerCase() === username)) {
      return { ok: false, status: 409, error: 'Tên đăng nhập này đã tồn tại trên máy chủ nhà trường.' };
    }
    if (typeof input.password !== 'string' || input.password.length < 6 || input.password.length > 100) {
      return { ok: false, status: 400, error: 'Mật khẩu cần dài từ 6 đến 100 ký tự.' };
    }

    // Strict security check: public registration can NEVER claim ADMIN_BGH
    const safeRole: Role = input.role === 'GVCN' ? 'GVCN' : 'GVBM';

    const enteredInvite = (input.inviteCode || '').trim().toUpperCase();
    const expectedInvite = (this.state.schoolConfig.inviteCode || '').trim().toUpperCase();
    let autoApproved = false;
    if (enteredInvite) {
      const inviteKey = `invite:${(input.clientIp || 'local').slice(0, 48)}`;
      const lockedSec = this.checkLoginLockout(inviteKey);
      if (lockedSec > 0) {
        return { ok: false, status: 429, error: `Nhập sai mã mời quá nhiều lần. Vui lòng thử lại sau ${lockedSec} giây.` };
      }
      if (!expectedInvite || !safeEqualStrings(enteredInvite, expectedInvite)) {
        this.recordLoginFailure(inviteKey);
        return {
          ok: false,
          status: 400,
          error: 'Mã mời nhà trường không chính xác. Bạn có thể bỏ trống để gửi yêu cầu chờ BGH phê duyệt.',
        };
      }
      autoApproved = true;
    }

    const validClass = this.state.classes.find((c) => c.id === input.classId);
    const validSubject = this.state.subjects.find((s) => s.id === input.subjectId);
    const hashed = hashPasswordServer(input.password);
    const nowIso = new Date().toISOString();

    const newTeacher: TeacherAccount = {
      id: `gv_${crypto.randomBytes(5).toString('hex')}`,
      code: `GV${String(this.state.teachers.length + 11).padStart(3, '0')}`,
      fullName,
      username,
      passwordHash: hashed.hash,
      passwordSalt: hashed.salt,
      role: safeRole,
      active: autoApproved,
      approvalStatus: autoApproved ? 'approved' : 'pending',
      requestedNote: `Đề nghị: ${
        safeRole === 'GVCN'
          ? `GVCN lớp ${validClass?.name || '—'}`
          : `GV Bộ môn ${validSubject?.name || '—'} (${validClass?.name || '—'})`
      }`,
      // Class rights are never self-granted: BGH assigns homeroom/subjects in Teacher management
      homeroomClassId: null,
      assignments: [],
      phone: (input.phone || '').trim().slice(0, 20),
      email: (input.email || '').trim().slice(0, 100),
      createdAt: nowIso,
      lastLoginAt: autoApproved ? nowIso : null,
    };

    this.state.teachers.push(newTeacher);
    this.appendAudit(
      newTeacher,
      autoApproved ? 'ĐĂNG KÝ TỰ ĐỘNG (MÃ MỜI)' : 'ĐĂNG KÝ CHỜ DUYỆT',
      newTeacher.username,
      autoApproved
        ? `Giáo viên ${newTeacher.fullName} (${safeRole}) kích hoạt ngay bằng mã mời trường.`
        : `Giáo viên ${newTeacher.fullName} (${safeRole}) gửi yêu cầu phê duyệt tới Ban Giám Hiệu.`,
    );
    this.revision++;
    this.saveToDisk(this.state);
    this.broadcastUpdate('TEACHER_REGISTERED', newTeacher.id);

    if (autoApproved) {
      const token = this.createSession(newTeacher.id);
      return {
        ok: true,
        autoApproved: true,
        token,
        user: this.sanitizeTeacher(newTeacher),
        state: this.getSanitizedState(newTeacher),
        revision: this.revision,
      };
    }

    return { ok: true, autoApproved: false, revision: this.revision };
  }

  public changeOwnPassword(
    actor: TeacherAccount,
    oldPassword: string,
    newPassword: string,
  ): { ok: true } | { ok: false; status: number; error: string } {
    if (!newPassword || newPassword.length < 6 || newPassword.length > 100) {
      return { ok: false, status: 400, error: 'Mật khẩu mới cần dài từ 6 đến 100 ký tự.' };
    }
    const target = this.state.teachers.find((t) => t.id === actor.id);
    if (!target) {
      return { ok: false, status: 404, error: 'Không tìm thấy tài khoản.' };
    }
    if (!verifyPasswordServer(oldPassword, target.passwordHash, target.passwordSalt)) {
      return { ok: false, status: 400, error: 'Mật khẩu hiện tại chưa chính xác.' };
    }
    const hashed = hashPasswordServer(newPassword);
    target.passwordHash = hashed.hash;
    target.passwordSalt = hashed.salt;
    target.mustChangePassword = false;
    this.appendAudit(actor, 'ĐỔI MẬT KHẨU', actor.username, 'Cập nhật mật khẩu bảo mật cá nhân.');
    this.revision++;
    this.saveToDisk(this.state);
    return { ok: true };
  }

  public applyMutation(
    actor: TeacherAccount,
    req: MutationRequest,
  ): { ok: true; state: AppDatabaseState; revision: number } | { ok: false; status: number; error: string } {
    const p = req.payload || {};

    switch (req.type) {
      case 'TOGGLE_THEME': {
        if (!isAdmin(actor)) return { ok: false, status: 403, error: 'Chỉ Ban Giám Hiệu được đổi giao diện chung của trường.' };
        this.state.schoolConfig = {
          ...this.state.schoolConfig,
          themeMode: this.state.schoolConfig.themeMode === 'dark' ? 'light' : 'dark',
        };
        break;
      }

      case 'ADD_LOG': {
        const log = p.log as DailyLog | undefined;
        if (!log || !log.id || !log.classId || !log.studentId) {
          return { ok: false, status: 400, error: 'Thiếu thông tin bản ghi nhật ký.' };
        }
        if (!canAccessClassServer(actor, log.classId) || !studentInClass(this.state, log.studentId, log.classId)) {
          return { ok: false, status: 403, error: 'Bạn không có quyền ghi nhận cho lớp này.' };
        }
        // Idempotent duplicate guard
        if (!this.state.dailyLogs.some((l) => l.id === log.id)) {
          this.state.dailyLogs = [
            { ...log, teacherId: actor.id, teacherName: actor.fullName },
            ...this.state.dailyLogs,
          ];
          this.appendAudit(actor, 'GHI NHẬN NGÀY', log.subjectName, `Thêm nhật ký (${log.sentiment}${log.urgentAction ? ', xử lý ngay' : ''}).`);
        }
        break;
      }

      case 'ADD_LOGS_BATCH': {
        const logs = Array.isArray(p.logs) ? (p.logs as DailyLog[]) : [];
        if (logs.length === 0) return { ok: false, status: 400, error: 'Danh sách ghi nhận trống.' };
        for (const l of logs) {
          if (!canAccessClassServer(actor, l.classId) || !studentInClass(this.state, l.studentId, l.classId)) {
            return { ok: false, status: 403, error: 'Bạn không có quyền ghi nhận cho lớp này.' };
          }
        }
        const existingIds = new Set(this.state.dailyLogs.map((l) => l.id));
        const toAdd = logs
          .filter((l) => l.id && !existingIds.has(l.id))
          .map((l) => ({ ...l, teacherId: actor.id, teacherName: actor.fullName }));
        if (toAdd.length > 0) {
          this.state.dailyLogs = [...toAdd, ...this.state.dailyLogs];
          this.appendAudit(actor, 'GHI NHẬN HÀNG LOẠT AI', `${toAdd.length} học sinh`, `Lưu đồng loạt ${toAdd.length} ghi nhận trong ngày.`);
        }
        break;
      }

      case 'UPDATE_LOG': {
        const updated = p.log as DailyLog | undefined;
        if (!updated || !updated.id) return { ok: false, status: 400, error: 'Thiếu bản ghi cần cập nhật.' };
        const existing = this.state.dailyLogs.find((l) => l.id === updated.id);
        if (!existing) return { ok: false, status: 404, error: 'Không tìm thấy bản ghi nhật ký.' };
        if (!canAccessClassServer(actor, existing.classId) || !canAccessClassServer(actor, updated.classId)) {
          return { ok: false, status: 403, error: 'Không có quyền sửa bản ghi của lớp này.' };
        }
        // Only the author, the homeroom teacher or BGH may edit; only GVCN/BGH may change resolution/urgency (same rule as RESOLVE_LOG).
        const canManage = canContactParentsServer(actor, existing.classId);
        if (!canManage && existing.teacherId !== actor.id) {
          return { ok: false, status: 403, error: 'Chỉ người ghi, GVCN lớp hoặc BGH mới sửa được bản ghi này.' };
        }
        const merged: DailyLog = {
          ...updated,
          classId: existing.classId,
          studentId: existing.studentId,
          teacherId: existing.teacherId,
          teacherName: existing.teacherName,
          createdAt: existing.createdAt,
        };
        if (!canManage) {
          merged.resolutionStatus = existing.resolutionStatus;
          merged.resolvedNote = existing.resolvedNote;
          merged.urgentAction = existing.urgentAction;
        }
        this.state.dailyLogs = this.state.dailyLogs.map((l) => (l.id === updated.id ? merged : l));
        break;
      }

      case 'RESOLVE_LOG': {
        const logId = String(p.logId || '');
        const note = String(p.note || '').slice(0, 300);
        const existing = this.state.dailyLogs.find((l) => l.id === logId);
        if (!existing) return { ok: false, status: 404, error: 'Không tìm thấy cảnh báo.' };
        if (!canContactParentsServer(actor, existing.classId)) {
          return { ok: false, status: 403, error: 'Chỉ GVCN lớp hoặc BGH mới có quyền đóng cảnh báo khẩn.' };
        }
        this.state.dailyLogs = this.state.dailyLogs.map((l) =>
          l.id === logId ? { ...l, resolutionStatus: 'resolved', resolvedNote: note } : l,
        );
        this.appendAudit(actor, 'XỬ LÝ CẢNH BÁO', logId, note);
        break;
      }

      case 'DELETE_LOG': {
        const logId = String(p.logId || '');
        const existing = this.state.dailyLogs.find((l) => l.id === logId);
        if (!existing) break;
        if (!isAdmin(actor) && existing.teacherId !== actor.id) {
          return { ok: false, status: 403, error: 'Chỉ tác giả hoặc Ban Giám Hiệu mới được xóa ghi nhận này.' };
        }
        this.state.dailyLogs = this.state.dailyLogs.filter((l) => l.id !== logId);
        break;
      }

      case 'UPSERT_ATTENDANCE': {
        const records = Array.isArray(p.records) ? (p.records as AttendanceRecord[]) : [];
        if (records.length === 0) break;
        for (const r of records) {
          if (!canAccessClassServer(actor, r.classId) || !studentInClass(this.state, r.studentId, r.classId)) {
            return { ok: false, status: 403, error: 'Không có quyền điểm danh lớp này.' };
          }
        }
        const map = new Map(
          (this.state.attendance || []).map((a) => [`${a.studentId}__${a.date}`, a]),
        );
        for (const r of records) {
          const key = `${r.studentId}__${r.date}`;
          const existing = map.get(key);
          map.set(key, {
            ...r,
            id: existing?.id || r.id || `att_${r.studentId}_${r.date}`,
            updatedBy: actor.fullName,
            updatedAt: new Date().toISOString(),
          });
        }
        this.state.attendance = Array.from(map.values());
        if (records.length > 1) {
          this.appendAudit(actor, 'ĐIỂM DANH LỚP', records[0].date, `Cập nhật chuyên cần đồng loạt cho ${records.length} học sinh.`);
        }
        break;
      }

      case 'UPSERT_GRADES': {
        const records = Array.isArray(p.records) ? (p.records as GradeRecord[]) : [];
        if (records.length === 0) break;
        const gradeLocks = this.state.schoolConfig.gradeLocks || {};
        for (const r of records) {
          if (!canEditGradeServer(actor, r.classId, r.subjectId) || !studentInClass(this.state, r.studentId, r.classId)) {
            return { ok: false, status: 403, error: 'Bạn không được phân quyền nhập điểm cho lớp/môn này.' };
          }
          if (gradeLocks[r.term]?.locked) {
            return {
              ok: false,
              status: 403,
              error: `Sổ điểm ${r.term} đang bị khóa bởi ${gradeLocks[r.term]?.lockedBy || 'Ban Giám Hiệu'}. Cần mở khóa trước khi chỉnh sửa điểm.`,
            };
          }
        }
        const map = new Map(
          this.state.grades.map((g) => [`${g.studentId}__${g.subjectId}__${g.term}`, g]),
        );
        for (const r of records) {
          const key = `${r.studentId}__${r.subjectId}__${r.term}`;
          const existing = map.get(key);
          map.set(key, {
            ...r,
            id: existing?.id || r.id || `gr_${r.studentId}_${r.subjectId}_${r.term}`,
            updatedBy: actor.fullName,
            updatedAt: new Date().toISOString(),
          });
        }
        this.state.grades = Array.from(map.values());
        if (records.length > 1) {
          const first = records[0];
          const clsName = this.state.classes.find((c) => c.id === first.classId)?.name || first.classId;
          const subName = this.state.subjects.find((s) => s.id === first.subjectId)?.name || first.subjectId;
          this.appendAudit(
            actor,
            'ĐỒNG BỘ ĐIỂM',
            `Lớp ${clsName} · ${subName} (${first.term})`,
            `Cập nhật sổ điểm đồng loạt cho ${records.length} học sinh.`,
          );
        } else {
          const r = records[0];
          const stuName = this.state.students.find((s) => s.id === r.studentId)?.fullName || r.studentId;
          const subName = this.state.subjects.find((s) => s.id === r.subjectId)?.name || r.subjectId;
          const avgText = r.average !== null ? `ĐTB ${r.average}` : r.qualitativeResult || 'Cập nhật';
          this.appendAudit(
            actor,
            'CẬP NHẬT ĐIỂM',
            `${stuName} · ${subName} (${r.term})`,
            `Ghi nhận kết quả: ${avgText}.`,
          );
        }
        break;
      }

      case 'TOGGLE_GRADE_LOCK': {
        if (!isAdmin(actor)) {
          return { ok: false, status: 403, error: 'Chỉ Ban Giám Hiệu mới có quyền khóa hoặc mở khóa sổ điểm học kỳ.' };
        }
        const termRaw = String(p.term || '');
        const term: AcademicTerm = termRaw === 'HK2' ? 'HK2' : 'HK1';
        const locked = Boolean(p.locked);
        const reason = String(p.reason || '').trim().slice(0, 240);
        if (!locked && reason.length < 3) {
          return { ok: false, status: 400, error: 'Vui lòng nhập rõ lý do mở khóa sổ điểm (tối thiểu 3 ký tự) để lưu vào nhật ký kiểm toán.' };
        }
        const nextLocks = {
          ...(this.state.schoolConfig.gradeLocks || {}),
          [term]: {
            locked,
            lockedBy: actor.fullName,
            lockedAt: new Date().toISOString(),
            reason: reason || (locked ? 'Chốt sổ điểm cuối đợt' : 'Mở khóa điều chỉnh'),
          },
        };
        this.state.schoolConfig = {
          ...this.state.schoolConfig,
          gradeLocks: nextLocks,
          updatedAt: new Date().toISOString(),
        };
        this.appendAudit(
          actor,
          locked ? 'KHÓA SỔ ĐIỂM' : 'MỞ KHÓA SỔ ĐIỂM',
          `Học kỳ ${term}`,
          `${locked ? 'Đã chốt khóa' : 'Đã mở khóa'} quyền sửa điểm ${term}. Lý do: ${nextLocks[term]?.reason || ''}.`,
        );
        break;
      }

      case 'ARCHIVE_AND_PROMOTE_YEAR': {
        if (!isAdmin(actor)) {
          return { ok: false, status: 403, error: 'Chỉ Ban Giám Hiệu mới được đóng sổ năm học và lên lớp hàng loạt.' };
        }
        const nextAcademicYear = String(p.nextAcademicYear || '').trim().slice(0, 40);
        const note = String(p.note || '').trim().slice(0, 240);
        const resetYearData = Boolean(p.resetYearData);
        const promotionMap = (p.promotionMap && typeof p.promotionMap === 'object'
          ? (p.promotionMap as Record<string, string>)
          : {}) as Record<string, string>;

        if (resetYearData && nextAcademicYear.length < 4) {
          return { ok: false, status: 400, error: 'Vui lòng nhập tên Năm học mới (VD: 2027 – 2028).' };
        }

        // Create safety backup first
        this.createBackup(`pre-archive-${Date.now()}.json`);

        const oldYear = this.state.schoolConfig.academicYear;
        const archiveId = `arc_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
        const snapshotClone = JSON.parse(JSON.stringify(this.state)) as AppDatabaseState;
        const archiveRecord: SchoolYearArchiveRecord = {
          id: archiveId,
          academicYear: oldYear,
          archivedAt: new Date().toISOString(),
          archivedBy: actor.fullName,
          classCount: this.state.classes.length,
          studentCount: this.state.students.filter((s) => s.status === 'active').length,
          gradeCount: this.state.grades.length,
          attendanceCount: (this.state.attendance || []).length,
          logCount: this.state.dailyLogs.length,
          note: note || `Đóng sổ lưu trữ cuối năm học ${oldYear}`,
          snapshot: snapshotClone,
        };
        this.storage.saveArchive(archiveRecord);

        let promotedCount = 0;
        let graduatedCount = 0;
        const validClassIds = new Set(this.state.classes.map((c) => c.id));

        if (Object.keys(promotionMap).length > 0) {
          this.state.students = this.state.students.map((st) => {
            if (st.status !== 'active') return st;
            const action = promotionMap[st.classId];
            if (!action || action === 'keep') return st;
            if (action === 'graduated') {
              graduatedCount++;
              return {
                ...st,
                status: 'transferred',
                note: [st.note, `Hoàn thành cấp học (${oldYear})`].filter(Boolean).join(' · '),
              };
            }
            if (validClassIds.has(action) && action !== st.classId) {
              promotedCount++;
              return { ...st, classId: action };
            }
            return st;
          });
        }

        if (resetYearData && nextAcademicYear) {
          this.state.schoolConfig = {
            ...this.state.schoolConfig,
            academicYear: nextAcademicYear,
            gradeLocks: {},
            updatedAt: new Date().toISOString(),
          };
          this.state.classes = this.state.classes.map((c) => ({
            ...c,
            academicYear: nextAcademicYear,
          }));
          this.state.grades = [];
          this.state.attendance = [];
          this.state.dailyLogs = [];
          this.state.parentMessages = [];
        }

        this.state.archives = this.storage.listArchiveMetas();
        this.appendAudit(
          actor,
          'ĐÓNG SỔ & LÊN LỚP NĂM HỌC',
          oldYear,
          `Lưu trữ năm học ${oldYear} (chỉ đọc).${
            resetYearData
              ? ` Chuyển sang ${nextAcademicYear}, lên lớp ${promotedCount} HS, tốt nghiệp/ra trường ${graduatedCount} HS.`
              : ' Giữ nguyên dữ liệu đang vận hành.'
          }`,
        );
        break;
      }

      case 'IMPORT_CLASS_HANDOVER': {
        const pkg = p.pkg as ClassHandoverPackage | undefined;
        if (
          !pkg ||
          pkg.format !== 'edupulse-class-handover-v1' ||
          !pkg.classroom ||
          !pkg.classroom.name ||
          !Array.isArray(pkg.students)
        ) {
          return { ok: false, status: 400, error: 'Gói bàn giao lớp học không đúng định dạng.' };
        }
        // Verify SHA-256 integrity authoritatively on server
        const expectedChecksum = sha256HexServer(
          JSON.stringify({
            format: pkg.format,
            gradeLevel: pkg.gradeLevel,
            classroom: pkg.classroom,
            students: pkg.students,
            subjects: Array.isArray(pkg.subjects) ? pkg.subjects : [],
            grades: Array.isArray(pkg.grades) ? pkg.grades : [],
            attendance: Array.isArray(pkg.attendance) ? pkg.attendance : [],
            dailyLogs: Array.isArray(pkg.dailyLogs) ? pkg.dailyLogs : [],
          }),
        );
        if (!safeEqualStrings(expectedChecksum, String(pkg.checksum || ''))) {
          return { ok: false, status: 400, error: 'Chữ ký SHA-256 của gói bàn giao lớp không khớp.' };
        }

        // Find or create GradeLevel
        let targetGradeLevel = this.state.gradeLevels.find(
          (g) => g.name.trim().toLowerCase() === (pkg.gradeLevel?.name || '').trim().toLowerCase(),
        );
        let targetClass = this.state.classes.find(
          (c) => c.name.trim().toLowerCase() === pkg.classroom.name.trim().toLowerCase(),
        );

        // RBAC check: ADMIN_BGH can import any class; GVCN can only import into their own existing homeroom class
        if (!isAdmin(actor)) {
          if (!targetClass || actor.homeroomClassId !== targetClass.id) {
            return {
              ok: false,
              status: 403,
              error: 'Chỉ Ban Giám Hiệu hoặc GVCN đúng lớp đó mới được phép nhận bàn giao dữ liệu lớp này.',
            };
          }
        }

        // Respect Grade Locks on incoming grades
        const gradeLocks = this.state.schoolConfig.gradeLocks || {};
        for (const gr of pkg.grades || []) {
          if (gradeLocks[gr.term]?.locked) {
            return {
              ok: false,
              status: 403,
              error: `Không thể nhập điểm ${gr.term} từ gói bàn giao vì sổ điểm ${gr.term} đang bị khóa.`,
            };
          }
        }

        if (!targetGradeLevel) {
          targetGradeLevel = {
            ...(pkg.gradeLevel || { id: `gl_ho_${Date.now().toString(36)}`, name: 'Khối bàn giao', stage: 'Tùy chỉnh', order: 99 }),
            id: this.state.gradeLevels.some((g) => g.id === pkg.gradeLevel?.id)
              ? `gl_ho_${crypto.randomBytes(4).toString('hex')}`
              : pkg.gradeLevel.id,
            order: this.state.gradeLevels.length + 1,
          };
          this.state.gradeLevels.push(targetGradeLevel);
        }

        if (!targetClass) {
          targetClass = {
            ...pkg.classroom,
            id: this.state.classes.some((c) => c.id === pkg.classroom.id)
              ? `cls_ho_${crypto.randomBytes(4).toString('hex')}`
              : pkg.classroom.id,
            gradeLevelId: targetGradeLevel.id,
            homeroomTeacherId: null,
          };
          this.state.classes.push(targetClass);
        }

        // Map subjects by code/name
        const subjectMap = new Map<string, string>();
        for (const sub of pkg.subjects || []) {
          const match = this.state.subjects.find(
            (s) =>
              s.code.trim().toLowerCase() === sub.code.trim().toLowerCase() ||
              s.name.trim().toLowerCase() === sub.name.trim().toLowerCase(),
          );
          if (match) {
            subjectMap.set(sub.id, match.id);
          } else {
            const newId = this.state.subjects.some((s) => s.id === sub.id)
              ? `sub_ho_${crypto.randomBytes(4).toString('hex')}`
              : sub.id;
            this.state.subjects.push({ ...sub, id: newId });
            subjectMap.set(sub.id, newId);
          }
        }

        // Map/upsert students by code inside targetClass
        const studentMap = new Map<string, string>();
        for (const st of pkg.students) {
          const idx = this.state.students.findIndex(
            (s) => s.classId === targetClass!.id && s.code.trim().toLowerCase() === st.code.trim().toLowerCase(),
          );
          if (idx >= 0) {
            const existing = this.state.students[idx];
            studentMap.set(st.id, existing.id);
            this.state.students[idx] = { ...existing, ...st, id: existing.id, classId: targetClass.id };
          } else {
            const newId = this.state.students.some((s) => s.id === st.id)
              ? `hs_ho_${crypto.randomBytes(4).toString('hex')}`
              : st.id;
            this.state.students.push({ ...st, id: newId, classId: targetClass.id });
            studentMap.set(st.id, newId);
          }
        }

        // Merge grades (deduplicate by studentId + subjectId + term)
        const gMap = new Map(
          this.state.grades.map((g) => [`${g.studentId}__${g.subjectId}__${g.term}`, g]),
        );
        for (const gr of pkg.grades || []) {
          const sid = studentMap.get(gr.studentId);
          const subId = subjectMap.get(gr.subjectId) || gr.subjectId;
          if (!sid) continue;
          const compositeKey = `${sid}__${subId}__${gr.term}`;
          const existing = gMap.get(compositeKey);
          const id = existing?.id || `gr_${sid}_${subId}_${gr.term}`;
          gMap.set(compositeKey, {
            ...gr,
            id,
            studentId: sid,
            classId: targetClass.id,
            subjectId: subId,
            updatedBy: `${actor.fullName} (Bàn giao)`,
            updatedAt: new Date().toISOString(),
          });
        }
        this.state.grades = Array.from(gMap.values());

        // Merge attendance (deduplicate by studentId + date)
        const aMap = new Map(
          (this.state.attendance || []).map((a) => [`${a.studentId}__${a.date}`, a]),
        );
        for (const att of pkg.attendance || []) {
          const sid = studentMap.get(att.studentId);
          if (!sid) continue;
          const compositeKey = `${sid}__${att.date}`;
          const existing = aMap.get(compositeKey);
          const id = existing?.id || `att_${sid}_${att.date}`;
          aMap.set(compositeKey, { ...att, id, studentId: sid, classId: targetClass.id });
        }
        this.state.attendance = Array.from(aMap.values());

        // Merge logs
        const existingLogIds = new Set(this.state.dailyLogs.map((l) => l.id));
        const incomingLogs: DailyLog[] = [];
        for (const log of pkg.dailyLogs || []) {
          const sid = studentMap.get(log.studentId);
          if (!sid || existingLogIds.has(log.id)) continue;
          incomingLogs.push({ ...log, studentId: sid, classId: targetClass.id });
        }
        if (incomingLogs.length > 0) {
          this.state.dailyLogs = [...incomingLogs, ...this.state.dailyLogs];
        }

        this.appendAudit(
          actor,
          'NHẬN BÀN GIAO LỚP',
          `Lớp ${targetClass.name}`,
          `Nhập bàn giao ${pkg.students.length} học sinh, ${(pkg.grades || []).length} bảng điểm, ${(pkg.attendance || []).length} lượt điểm danh (nguồn: ${pkg.exportedBy}).`,
        );
        break;
      }

      case 'UPDATE_SUBJECT': {
        const subject = p.subject as Subject | undefined;
        if (!subject || !subject.id) return { ok: false, status: 400, error: 'Thiếu thông tin môn học.' };
        if (!canCustomizeSubjectServer(actor, subject.id)) {
          return { ok: false, status: 403, error: 'Không có quyền tùy chỉnh tiêu chí môn học này.' };
        }
        this.state.subjects = this.state.subjects.map((s) => (s.id === subject.id ? subject : s));
        // Recalculate averages on all existing grades for this subject to keep numbers 100% synced
        this.state.grades = this.state.grades.map((g) => {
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
            average: computeWeightedAverageServer(g.scores || {}, subject),
          };
        });
        this.appendAudit(actor, 'CẬP NHẬT TIÊU CHÍ', subject.name, `Tùy chỉnh ${subject.criteria.length} tiêu chí (${subject.evaluationType}) & tự tính lại ĐTB.`);
        break;
      }

      case 'ADD_SUBJECT': {
        if (!isAdmin(actor)) return { ok: false, status: 403, error: 'Chỉ Ban Giám Hiệu được tạo môn học mới.' };
        const subject = p.subject as Subject | undefined;
        if (!subject || !subject.id) return { ok: false, status: 400, error: 'Thiếu thông tin môn học.' };
        if (!this.state.subjects.some((s) => s.id === subject.id)) {
          this.state.subjects.push(subject);
          this.appendAudit(actor, 'THÊM MÔN HỌC', subject.name, `Tạo môn ${subject.name} (${subject.code}).`);
        }
        break;
      }

      case 'ADD_PARENT_MESSAGE': {
        const record = p.record as ParentMessageRecord | undefined;
        if (!record || !record.id || !record.classId) return { ok: false, status: 400, error: 'Thiếu nội dung liên hệ.' };
        if (!canContactParentsServer(actor, record.classId) || !studentInClass(this.state, record.studentId, record.classId)) {
          return { ok: false, status: 403, error: 'Chỉ GVCN lớp hoặc Ban Giám Hiệu được ghi nhận liên hệ phụ huynh.' };
        }
        if (!this.state.parentMessages.some((m) => m.id === record.id)) {
          this.state.parentMessages = [
            { ...record, teacherId: actor.id, teacherName: actor.fullName },
            ...this.state.parentMessages,
          ];
          this.appendAudit(actor, 'LIÊN HỆ PHỤ HUYNH', record.channel.toUpperCase(), record.subject);
        }
        break;
      }

      case 'ADD_GRADE_LEVEL': {
        if (!isAdmin(actor)) return { ok: false, status: 403, error: 'Chỉ Ban Giám Hiệu được thêm khối học.' };
        const gl = p.gradeLevel as GradeLevel | undefined;
        if (!gl || !gl.id) return { ok: false, status: 400, error: 'Thiếu thông tin khối.' };
        if (!this.state.gradeLevels.some((g) => g.id === gl.id)) {
          this.state.gradeLevels.push(gl);
          this.appendAudit(actor, 'THÊM KHỐI HỌC', gl.name, `Cấp học: ${gl.stage}`);
        }
        break;
      }

      case 'DELETE_GRADE_LEVEL': {
        if (!isAdmin(actor)) return { ok: false, status: 403, error: 'Chỉ Ban Giám Hiệu được xóa khối học.' };
        const id = String(p.id || '');
        this.state.gradeLevels = this.state.gradeLevels.filter((g) => g.id !== id);
        break;
      }

      case 'ADD_CLASS': {
        if (!isAdmin(actor)) return { ok: false, status: 403, error: 'Chỉ Ban Giám Hiệu được tạo lớp mới.' };
        const cls = p.classroom as Classroom | undefined;
        if (!cls || !cls.id) return { ok: false, status: 400, error: 'Thiếu thông tin lớp.' };
        if (!this.state.classes.some((c) => c.id === cls.id)) {
          this.state.classes.push(cls);
          if (cls.homeroomTeacherId) {
            this.state.teachers = this.state.teachers.map((t) =>
              t.id === cls.homeroomTeacherId ? { ...t, homeroomClassId: cls.id } : t,
            );
          }
          this.appendAudit(actor, 'THÊM LỚP HỌC', cls.name, `Tạo lớp ${cls.name}`);
        }
        break;
      }

      case 'UPDATE_CLASS': {
        if (!isAdmin(actor)) return { ok: false, status: 403, error: 'Chỉ Ban Giám Hiệu được sửa lớp.' };
        const cls = p.classroom as Classroom | undefined;
        if (!cls || !cls.id) return { ok: false, status: 400, error: 'Thiếu thông tin lớp.' };
        this.state.classes = this.state.classes.map((c) => (c.id === cls.id ? cls : c));
        this.state.teachers = this.state.teachers.map((t) => {
          if (t.id === cls.homeroomTeacherId) return { ...t, homeroomClassId: cls.id };
          if (t.homeroomClassId === cls.id && t.id !== cls.homeroomTeacherId) {
            return { ...t, homeroomClassId: null };
          }
          return t;
        });
        break;
      }

      case 'DELETE_CLASS': {
        if (!isAdmin(actor)) return { ok: false, status: 403, error: 'Chỉ Ban Giám Hiệu được xóa lớp.' };
        const id = String(p.id || '');
        const hasActiveStudents = this.state.students.some(
          (s) => s.classId === id && s.status === 'active',
        );
        if (hasActiveStudents) {
          return {
            ok: false,
            status: 400,
            error: 'Không thể xóa lớp đang có học sinh theo học. Vui lòng chuyển lớp hoặc xóa danh sách học sinh trước.',
          };
        }
        const removedStudentIds = new Set(
          this.state.students.filter((s) => s.classId === id).map((s) => s.id),
        );
        this.state.classes = this.state.classes.filter((c) => c.id !== id);
        this.state.students = this.state.students.filter((s) => s.classId !== id);
        this.state.grades = this.state.grades.filter(
          (g) => g.classId !== id && !removedStudentIds.has(g.studentId),
        );
        this.state.attendance = (this.state.attendance || []).filter(
          (a) => a.classId !== id && !removedStudentIds.has(a.studentId),
        );
        this.state.dailyLogs = this.state.dailyLogs.filter(
          (l) => l.classId !== id && !removedStudentIds.has(l.studentId),
        );
        this.state.parentMessages = this.state.parentMessages.filter(
          (m) => m.classId !== id && !removedStudentIds.has(m.studentId),
        );
        this.state.teachers = this.state.teachers.map((t) => ({
          ...t,
          homeroomClassId: t.homeroomClassId === id ? null : t.homeroomClassId,
          assignments: t.assignments.filter((a) => a.classId !== id),
        }));
        break;
      }

      case 'UPSERT_STUDENT': {
        const student = p.student as Student | undefined;
        if (!student || !student.id || !student.classId) {
          return { ok: false, status: 400, error: 'Thiếu thông tin học sinh.' };
        }
        const current = this.state.students.find((s) => s.id === student.id);
        if (
          !isAdmin(actor) &&
          (actor.homeroomClassId !== student.classId || (current && current.classId !== actor.homeroomClassId))
        ) {
          return { ok: false, status: 403, error: 'Chỉ Ban Giám Hiệu hoặc GVCN lớp này được cập nhật danh sách học sinh.' };
        }
        const exists = Boolean(current);
        this.state.students = exists
          ? this.state.students.map((s) => (s.id === student.id ? student : s))
          : [...this.state.students, student];
        break;
      }

      case 'BULK_ADD_STUDENTS': {
        const newStudents = Array.isArray(p.students) ? (p.students as Student[]) : [];
        const classId = String(p.classId || '');
        if (!isAdmin(actor) && actor.homeroomClassId !== classId) {
          return { ok: false, status: 403, error: 'Không có quyền nhập học sinh cho lớp này.' };
        }
        const existingCodes = new Set(
          this.state.students.filter((s) => s.classId === classId).map((s) => s.code.toLowerCase()),
        );
        const merged = [...this.state.students];
        for (const raw of newStudents) {
          if (!raw || typeof raw.code !== 'string') continue;
          // Force the target class and never reuse an id that already belongs to another student
          const existingMatch = existingCodes.has(raw.code.toLowerCase());
          const idTaken = !existingMatch && merged.some((s) => s.id === raw.id);
          const ns: Student = { ...raw, classId, id: idTaken ? `hs_${crypto.randomBytes(5).toString('hex')}` : raw.id };
          if (existingCodes.has(ns.code.toLowerCase())) {
            const idx = merged.findIndex(
              (s) => s.classId === classId && s.code.toLowerCase() === ns.code.toLowerCase(),
            );
            if (idx >= 0) merged[idx] = { ...merged[idx], ...ns, id: merged[idx].id };
          } else {
            merged.push(ns);
          }
        }
        this.state.students = merged;
        this.appendAudit(actor, 'NHẬP EXCEL HỌC SINH', classId, `Đồng bộ ${newStudents.length} hồ sơ học sinh từ Excel.`);
        break;
      }

      case 'DELETE_STUDENT': {
        const studentId = String(p.studentId || '');
        const existing = this.state.students.find((s) => s.id === studentId);
        if (!existing) break;
        if (!isAdmin(actor) && actor.homeroomClassId !== existing.classId) {
          return { ok: false, status: 403, error: 'Không có quyền xóa học sinh khỏi lớp này.' };
        }
        this.state.students = this.state.students.filter((s) => s.id !== studentId);
        this.state.grades = this.state.grades.filter((g) => g.studentId !== studentId);
        this.state.attendance = (this.state.attendance || []).filter((a) => a.studentId !== studentId);
        this.state.dailyLogs = this.state.dailyLogs.filter((l) => l.studentId !== studentId);
        this.state.parentMessages = this.state.parentMessages.filter((m) => m.studentId !== studentId);
        break;
      }

      case 'UPDATE_SCHOOL_CONFIG': {
        if (!isAdmin(actor)) return { ok: false, status: 403, error: 'Chỉ Ban Giám Hiệu được tùy biến thương hiệu & mã mời trường.' };
        const cfg = p.config as SchoolConfig | undefined;
        if (!cfg) return { ok: false, status: 400, error: 'Thiếu cấu hình trường.' };
        this.state.schoolConfig = {
          ...this.state.schoolConfig,
          ...cfg,
          id: 'default',
          updatedAt: new Date().toISOString(),
        };
        this.appendAudit(actor, 'TÙY BIẾN THƯƠNG HIỆU', cfg.schoolName, `Cập nhật nhận diện trường & màu ${cfg.primaryColor}.`);
        break;
      }

      case 'UPSERT_TEACHER': {
        if (!isAdmin(actor)) return { ok: false, status: 403, error: 'Chỉ Ban Giám Hiệu được quản lý tài khoản giáo viên.' };
        const incoming = p.teacher as TeacherAccount | undefined;
        const newPassword = typeof p.newPassword === 'string' ? p.newPassword.trim() : '';
        if (!incoming || !incoming.username || !incoming.fullName) {
          return { ok: false, status: 400, error: 'Thiếu thông tin giáo viên.' };
        }
        const normalizedUsername = incoming.username.trim().toLowerCase();
        const existing = this.state.teachers.find((t) => t.id === incoming.id);
        if (
          this.state.teachers.some(
            (t) => t.username.toLowerCase() === normalizedUsername && t.id !== existing?.id,
          )
        ) {
          return { ok: false, status: 409, error: 'Tên đăng nhập này đã tồn tại trên máy chủ.' };
        }
        if (existing && existing.id === actor.id && (!incoming.active || incoming.role !== 'ADMIN_BGH')) {
          return { ok: false, status: 400, error: 'Không thể tự khóa hoặc hạ quyền tài khoản Quản trị đang đăng nhập.' };
        }
        let passwordHash = existing?.passwordHash || '';
        let passwordSalt = existing?.passwordSalt || '';

        if (!existing || newPassword) {
          if (newPassword.length < 6) {
            return { ok: false, status: 400, error: 'Mật khẩu giáo viên cần tối thiểu 6 ký tự.' };
          }
          const hashed = hashPasswordServer(newPassword);
          passwordHash = hashed.hash;
          passwordSalt = hashed.salt;
        }

        const saved: TeacherAccount = {
          ...incoming,
          username: normalizedUsername,
          id: existing?.id || incoming.id || `gv_${crypto.randomBytes(5).toString('hex')}`,
          passwordHash,
          passwordSalt,
        };
        const updatedTeachers = (existing
          ? this.state.teachers.map((t) => (t.id === saved.id ? saved : t))
          : [...this.state.teachers, saved]
        ).map((t) => {
          if (saved.homeroomClassId && t.id !== saved.id && t.homeroomClassId === saved.homeroomClassId) {
            return { ...t, homeroomClassId: null };
          }
          return t;
        });
        this.state.teachers = updatedTeachers;
        this.state.classes = this.state.classes.map((c) => {
          if (saved.homeroomClassId && c.id === saved.homeroomClassId) {
            return { ...c, homeroomTeacherId: saved.id };
          }
          if (c.homeroomTeacherId === saved.id && c.id !== saved.homeroomClassId) {
            return { ...c, homeroomTeacherId: null };
          }
          return c;
        });
        this.appendAudit(actor, 'QUẢN LÝ GIÁO VIÊN', saved.username, `Cập nhật tài khoản & phân quyền ${saved.fullName} (${saved.role}).`);
        break;
      }

      case 'REPLACE_DATABASE': {
        if (!isAdmin(actor)) return { ok: false, status: 403, error: 'Chỉ Ban Giám Hiệu được khôi phục toàn bộ cơ sở dữ liệu.' };
        const incomingDb = p.state as AppDatabaseState | undefined;
        if (!incomingDb || !incomingDb.schoolConfig || !Array.isArray(incomingDb.teachers)) {
          return { ok: false, status: 400, error: 'Gói dữ liệu khôi phục không hợp lệ.' };
        }
        // Create safety backup before replacing
        this.createBackup(`pre-restore-${Date.now()}.json`);
        // Preserve existing server password hashes for teachers whose hashes were stripped in client exports
        const existingByUsername = new Map(
          this.state.teachers.map((t) => [t.username.toLowerCase(), t]),
        );
        const mergedTeachers = incomingDb.teachers.map((t) => {
          if (t.passwordHash && t.passwordSalt) return t;
          const match = existingByUsername.get(t.username.toLowerCase());
          if (match) {
            return { ...t, passwordHash: match.passwordHash, passwordSalt: match.passwordSalt };
          }
          // Unknown account without a hash: give it an unguessable password; BGH resets it in Teacher management
          const fallback = hashPasswordServer(randomSecret(16));
          return { ...t, passwordHash: fallback.hash, passwordSalt: fallback.salt, mustChangePassword: true };
        });
        this.state = {
          ...incomingDb,
          teachers: mergedTeachers,
          attendance: Array.isArray(incomingDb.attendance) ? incomingDb.attendance : [],
        };
        rotatePublishedDefaults(this.state);
        this.appendAudit(actor, 'KHÔI PHỤC DỮ LIỆU', 'Máy chủ trường', 'Khôi phục cơ sở dữ liệu từ gói đồng bộ SHA-256.');
        break;
      }

      case 'RESET_DEMO_DATA': {
        if (!isAdmin(actor)) return { ok: false, status: 403, error: 'Chỉ Ban Giám Hiệu được khôi phục dữ liệu mẫu.' };
        this.createBackup(`pre-reset-${Date.now()}.json`);
        this.state = createInitialSeedState();
        rotatePublishedDefaults(this.state);
        break;
      }

      default:
        return { ok: false, status: 400, error: `Thao tác không được hỗ trợ: ${req.type}` };
    }

    this.revision++;
    this.saveToDisk(this.state);
    this.broadcastUpdate(req.type, actor.id);
    return {
      ok: true,
      state: this.getSanitizedState(actor),
      revision: this.revision,
    };
  }

  // Server-side local backup management (strictly confined to BACKUPS_DIR)
  public listBackups(): BackupMeta[] {
    ensureDirs();
    const files = fs
      .readdirSync(BACKUPS_DIR)
      .filter((f) => /^[a-zA-Z0-9._-]+\.(json|db)$/.test(f));
    return files
      .map((filename): BackupMeta | null => {
        const full = path.resolve(BACKUPS_DIR, filename);
        if (!full.startsWith(BACKUPS_DIR + path.sep)) return null;
        const stat = fs.statSync(full);
        return {
          filename,
          createdAt: stat.mtime.toISOString(),
          sizeBytes: stat.size,
          kind: filename.endsWith('.db') ? 'sqlite' : 'json',
        };
      })
      .filter((x): x is BackupMeta => x !== null)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 24);
  }

  public createBackup(customFilename?: string): BackupMeta {
    ensureDirs();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = customFilename || `backup-${stamp}.json`;
    if (!/^[a-zA-Z0-9._-]+\.json$/.test(filename)) {
      throw new Error('Tên tệp sao lưu không hợp lệ.');
    }
    const targetPath = path.resolve(BACKUPS_DIR, filename);
    if (!targetPath.startsWith(BACKUPS_DIR + path.sep)) {
      throw new Error('Đường dẫn sao lưu nằm ngoài vùng cho phép.');
    }
    const content = JSON.stringify(this.state, null, 2);
    fs.writeFileSync(targetPath, content, 'utf-8');
    // Also produce a hot SQLite WAL snapshot when creating a manual backup
    if (!customFilename) {
      try {
        this.storage.createSqliteHotBackup(`backup-${stamp}.db`);
      } catch {
        // non-fatal
      }
    }
    const stat = fs.statSync(targetPath);
    return {
      filename,
      createdAt: stat.mtime.toISOString(),
      sizeBytes: stat.size,
      kind: 'json',
    };
  }

  public restoreBackup(actor: TeacherAccount, filename: string): { ok: true; state: AppDatabaseState; revision: number } | { ok: false; status: number; error: string } {
    if (!isAdmin(actor)) {
      return { ok: false, status: 403, error: 'Chỉ Ban Giám Hiệu mới có quyền khôi phục bản sao lưu máy chủ.' };
    }
    if (!/^[a-zA-Z0-9._-]+\.json$/.test(filename)) {
      return { ok: false, status: 400, error: 'Tên tệp sao lưu không hợp lệ.' };
    }
    const resolved = path.resolve(BACKUPS_DIR, filename);
    if (!resolved.startsWith(BACKUPS_DIR + path.sep) || !fs.existsSync(resolved)) {
      return { ok: false, status: 404, error: 'Không tìm thấy bản sao lưu trên máy chủ.' };
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(resolved, 'utf-8')) as AppDatabaseState;
      if (!parsed || !parsed.schoolConfig || !Array.isArray(parsed.teachers)) {
        return { ok: false, status: 400, error: 'Nội dung bản sao lưu bị hỏng.' };
      }
      this.createBackup(`pre-restore-${Date.now()}.json`);
      this.state = {
        ...parsed,
        attendance: Array.isArray(parsed.attendance) ? parsed.attendance : [],
      };
      rotatePublishedDefaults(this.state);
      this.appendAudit(actor, 'KHÔI PHỤC SAO LƯU LAN', filename, `Khôi phục cơ sở dữ liệu máy chủ từ ${filename}.`);
      this.revision++;
      this.saveToDisk(this.state);
      this.broadcastUpdate('BACKUP_RESTORED', actor.id);
      return {
        ok: true,
        state: this.getSanitizedState(actor),
        revision: this.revision,
      };
    } catch {
      return { ok: false, status: 500, error: 'Không thể đọc tệp sao lưu trên máy chủ.' };
    }
  }
}
