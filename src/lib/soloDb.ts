import type {
  AppDatabaseState,
  AttendanceRecord,
  Classroom,
  DailyLog,
  GradeLevel,
  GradeRecord,
  ParentMessageRecord,
  SchoolConfig,
  Student,
  Subject,
  TeacherAccount,
} from '../types';
import {
  decryptJsonWithKey,
  deriveStorageKey,
  encryptJsonWithKey,
  generateSalt,
  hashPassword,
  verifyPassword,
} from './crypto';
import { computeWeightedAverage } from './grades';

const SOLO_DB_NAME = 'edupulse_solo_db_v1';
const SOLO_STORE_NAME = 'solo_state';
const SOLO_STATE_KEY = 'solo_workspace';
const SOLO_FALLBACK_LS_KEY = 'edupulse_solo_fallback_v1';

function daysAgoIso(daysAgo: number): string {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function openSoloIndexedDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(SOLO_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SOLO_STORE_NAME)) {
        db.createObjectStore(SOLO_STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export interface SoloWorkspaceSummary {
  exists: boolean;
  teacherName: string;
  workspaceName: string;
  classCount: number;
  studentCount: number;
}

// The whole notebook is stored AES-256-GCM encrypted with a key derived from the lock password.
// Only this small summary (shown on the lock screen) stays readable.
interface SoloEncryptedRecord {
  format: 'solo-enc-v1';
  salt: string;
  iv: string;
  ciphertext: string;
  summary: SoloWorkspaceSummary;
}

export const SOLO_WRONG_PASSWORD = 'SOLO_WRONG_PASSWORD';

let soloKey: { key: CryptoKey; salt: string } | null = null;

function isEncryptedRecord(raw: unknown): raw is SoloEncryptedRecord {
  const r = raw as SoloEncryptedRecord | null;
  return Boolean(r && r.format === 'solo-enc-v1' && typeof r.ciphertext === 'string' && typeof r.salt === 'string');
}

/** Sets the encryption key from the lock password (new random salt unless one is given). */
export async function setSoloPassword(password: string, saltHex?: string): Promise<void> {
  const salt = saltHex || generateSalt(16);
  soloKey = { key: await deriveStorageKey(password, salt), salt };
}

export function hasSoloKey(): boolean {
  return soloKey !== null;
}

async function readSoloRaw(): Promise<unknown> {
  try {
    const db = await openSoloIndexedDB();
    return await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(SOLO_STORE_NAME, 'readonly');
      const store = tx.objectStore(SOLO_STORE_NAME);
      const req = store.get(SOLO_STATE_KEY);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      const raw = localStorage.getItem(SOLO_FALLBACK_LS_KEY);
      return raw ? (JSON.parse(raw) as unknown) : null;
    } catch {
      return null;
    }
  }
}

async function writeSoloRaw(record: SoloEncryptedRecord): Promise<void> {
  try {
    const db = await openSoloIndexedDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(SOLO_STORE_NAME, 'readwrite');
      tx.objectStore(SOLO_STORE_NAME).put(record, SOLO_STATE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    try {
      localStorage.setItem(SOLO_FALLBACK_LS_KEY, JSON.stringify(record));
    } catch {
      // ignore quota error
    }
  }
}

function summarize(state: AppDatabaseState): SoloWorkspaceSummary {
  return {
    exists: true,
    teacherName: state.teachers[0]?.fullName || 'Giáo viên',
    workspaceName: state.schoolConfig.schoolName || 'Sổ Cá Nhân Giáo Viên',
    classCount: state.classes.length,
    studentCount: state.students.filter((s) => s.status === 'active').length,
  };
}

// Saves are fired without await from many places: chain them so an older state never lands last.
let saveChain: Promise<void> = Promise.resolve();

export function saveSoloDatabase(state: AppDatabaseState): Promise<void> {
  saveChain = saveChain
    .then(async () => {
      if (!soloKey) {
        // Never fall back to plaintext; every unlock/create path sets the key first
        console.error('[Sổ cá nhân] Chưa có khóa mã hóa, bỏ qua lần lưu.');
        return;
      }
      const { iv, ciphertext } = await encryptJsonWithKey(state, soloKey.key);
      await writeSoloRaw({ format: 'solo-enc-v1', salt: soloKey.salt, iv, ciphertext, summary: summarize(state) });
    })
    .catch((err) => {
      console.error('[Sổ cá nhân] Lỗi lưu dữ liệu:', err);
    });
  return saveChain;
}

function normalizeSolo(existing: AppDatabaseState | null): AppDatabaseState | null {
  if (!existing || !existing.schoolConfig || !Array.isArray(existing.teachers) || existing.teachers.length === 0) {
    return null;
  }
  return {
    ...existing,
    attendance: Array.isArray(existing.attendance) ? existing.attendance : [],
  };
}

/**
 * Opens the notebook. Encrypted notebooks need the lock password (throws SOLO_WRONG_PASSWORD when wrong).
 * Old plaintext notebooks are returned as-is; the caller verifies the password and re-saves them encrypted.
 */
export async function loadSoloDatabase(password?: string): Promise<AppDatabaseState | null> {
  const raw = await readSoloRaw();
  if (isEncryptedRecord(raw)) {
    if (!password) throw new Error(SOLO_WRONG_PASSWORD);
    const key = await deriveStorageKey(password, raw.salt);
    let state: AppDatabaseState;
    try {
      state = await decryptJsonWithKey<AppDatabaseState>(raw, key);
    } catch {
      throw new Error(SOLO_WRONG_PASSWORD);
    }
    soloKey = { key, salt: raw.salt };
    return normalizeSolo(state);
  }
  return normalizeSolo(raw as AppDatabaseState | null);
}

export async function getSoloWorkspaceSummary(): Promise<SoloWorkspaceSummary> {
  const raw = await readSoloRaw();
  if (isEncryptedRecord(raw)) return { ...raw.summary, exists: true };
  const legacy = normalizeSolo(raw as AppDatabaseState | null);
  if (!legacy) {
    return {
      exists: false,
      teacherName: '',
      workspaceName: '',
      classCount: 0,
      studentCount: 0,
    };
  }
  return summarize(legacy);
}

export async function verifySoloUnlock(state: AppDatabaseState, password: string): Promise<boolean> {
  const owner = state.teachers[0];
  if (!owner) return false;
  if (!owner.passwordHash || !owner.passwordSalt) return true;
  return verifyPassword(password, owner.passwordHash, owner.passwordSalt);
}

export async function updateSoloPassword(
  state: AppDatabaseState,
  oldPassword: string,
  newPassword: string,
): Promise<AppDatabaseState> {
  if (newPassword.trim().length < 4) {
    throw new Error('Mật khẩu khóa sổ cá nhân cần tối thiểu 4 ký tự.');
  }
  const ok = await verifySoloUnlock(state, oldPassword);
  if (!ok) {
    throw new Error('Mật khẩu hiện tại chưa chính xác.');
  }
  const hashed = await hashPassword(newPassword.trim());
  await setSoloPassword(newPassword.trim());
  const next: AppDatabaseState = {
    ...state,
    teachers: state.teachers.map((t, idx) =>
      idx === 0 ? { ...t, passwordHash: hashed.hash, passwordSalt: hashed.salt } : t,
    ),
    auditLogs: [
      ...state.auditLogs.slice(-199),
      {
        id: `aud_solo_${Date.now()}`,
        timestamp: new Date().toISOString(),
        actorId: state.teachers[0].id,
        actorName: state.teachers[0].fullName,
        actorRole: 'ADMIN_BGH',
        action: 'ĐỔI MẬT KHẨU SỔ CÁ NHÂN',
        target: state.teachers[0].fullName,
        detail: 'Đã cập nhật mã khóa bảo vệ dữ liệu riêng trên thiết bị.',
      },
    ],
  };
  await saveSoloDatabase(next);
  return next;
}

export async function createSoloDatabase(opts: {
  fullName: string;
  workspaceName?: string;
  password: string;
  includeSampleData: boolean;
}): Promise<AppDatabaseState> {
  const nowIso = new Date().toISOString();
  const teacherName = opts.fullName.trim() || 'Cô Trần Thị Lan Anh';
  const workspaceTitle = opts.workspaceName?.trim() || `Sổ Quản Lý — ${teacherName}`;
  const hashed = await hashPassword(opts.password.trim() || '123456');

  const schoolConfig: SchoolConfig = {
    id: 'default',
    schoolName: workspaceTitle,
    shortName: 'Sổ Cá Nhân',
    tagline: 'Kho dữ liệu độc lập · Chỉ 1 mình giáo viên nắm giữ trên thiết bị này',
    academicYear: '2026 – 2027',
    primaryColor: '#0F766E',
    logoDataUrl: null,
    crestStyle: 'book',
    themeMode: 'light',
    updatedAt: nowIso,
  };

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
        { id: 'c_proj', name: 'Thuyết trình / Dự án', weight: 1, maxScore: 10 },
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
  ];

  const ownerId = 'gv_solo_owner';

  if (!opts.includeSampleData) {
    const gradeLevels: GradeLevel[] = [{ id: 'gl_8', name: 'Khối 8', stage: 'THCS', order: 1 }];
    const classes: Classroom[] = [
      {
        id: 'cls_8a1',
        gradeLevelId: 'gl_8',
        name: '8A1',
        academicYear: '2026 – 2027',
        homeroomTeacherId: ownerId,
        note: 'Lớp đầu tiên trong sổ cá nhân',
      },
    ];
    const owner: TeacherAccount = {
      id: ownerId,
      code: 'CANHAN',
      fullName: teacherName,
      username: 'canhan',
      passwordHash: hashed.hash,
      passwordSalt: hashed.salt,
      role: 'ADMIN_BGH',
      active: true,
      approvalStatus: 'approved',
      homeroomClassId: 'cls_8a1',
      assignments: subjects.map((s) => ({ classId: 'cls_8a1', subjectId: s.id })),
      phone: '',
      email: '',
      createdAt: nowIso,
      lastLoginAt: nowIso,
    };

    const blankDb: AppDatabaseState = {
      version: 3,
      schoolConfig,
      teachers: [owner],
      gradeLevels,
      classes,
      students: [],
      subjects,
      grades: [],
      attendance: [],
      dailyLogs: [],
      parentMessages: [],
      auditLogs: [
        {
          id: 'aud_solo_init',
          timestamp: nowIso,
          actorId: ownerId,
          actorName: teacherName,
          actorRole: 'ADMIN_BGH',
          action: 'KHỞI TẠO SỔ CÁ NHÂN',
          target: workspaceTitle,
          detail: 'Tạo kho dữ liệu độc lập riêng cho giáo viên trên thiết bị này.',
        },
      ],
    };
    await saveSoloDatabase(blankDb);
    return blankDb;
  }

  // Sample solo workspace: 1 teacher managing 3 classes across 2 grade levels
  const gradeLevels: GradeLevel[] = [
    { id: 'gl_8', name: 'Khối 8', stage: 'THCS', order: 1 },
    { id: 'gl_9', name: 'Khối 9', stage: 'THCS', order: 2 },
  ];

  const classes: Classroom[] = [
    {
      id: 'cls_8c1',
      gradeLevelId: 'gl_8',
      name: '8C1',
      academicYear: '2026 – 2027',
      homeroomTeacherId: ownerId,
      note: 'Lớp chủ nhiệm & giảng dạy',
    },
    {
      id: 'cls_8c2',
      gradeLevelId: 'gl_8',
      name: '8C2',
      academicYear: '2026 – 2027',
      homeroomTeacherId: ownerId,
      note: 'Lớp giảng dạy bộ môn',
    },
    {
      id: 'cls_9b1',
      gradeLevelId: 'gl_9',
      name: '9B1',
      academicYear: '2026 – 2027',
      homeroomTeacherId: ownerId,
      note: 'Lớp ôn thi vào 10',
    },
  ];

  const owner: TeacherAccount = {
    id: ownerId,
    code: 'CANHAN',
    fullName: teacherName,
    username: 'canhan',
    passwordHash: hashed.hash,
    passwordSalt: hashed.salt,
    role: 'ADMIN_BGH',
    active: true,
    approvalStatus: 'approved',
    homeroomClassId: 'cls_8c1',
    assignments: classes.flatMap((c) => subjects.map((s) => ({ classId: c.id, subjectId: s.id }))),
    phone: '',
    email: '',
    createdAt: nowIso,
    lastLoginAt: nowIso,
  };

  const students: Student[] = [
    { id: 'hs_1', code: 'HS8C1-01', fullName: 'Nguyễn Hà Linh', gender: 'Nữ', dob: '2013-04-12', classId: 'cls_8c1', parentName: 'Chị Nguyễn Thu Hà', parentPhone: '0918456701', parentEmail: 'thuha.ph@example.com', status: 'active', note: 'Lớp phó học tập, tích cực phát biểu' },
    { id: 'hs_2', code: 'HS8C1-02', fullName: 'Trần Minh Quân', gender: 'Nam', dob: '2013-08-21', classId: 'cls_8c1', parentName: 'Anh Trần Văn Hùng', parentPhone: '0909345602', parentEmail: 'vanhung.ph@example.com', status: 'active', note: 'Cần nhắc tập trung trong giờ giảng' },
    { id: 'hs_3', code: 'HS8C1-03', fullName: 'Lê Thảo Vy', gender: 'Nữ', dob: '2013-02-05', classId: 'cls_8c1', parentName: 'Chị Phạm Ngọc Dung', parentPhone: '0977234503', parentEmail: 'ngocdung.ph@example.com', status: 'active', note: 'Thuyết trình tự tin, chăm chỉ' },
    { id: 'hs_4', code: 'HS8C1-04', fullName: 'Phạm Gia Bảo', gender: 'Nam', dob: '2013-11-18', classId: 'cls_8c1', parentName: 'Anh Phạm Đức Long', parentPhone: '0913112204', parentEmail: 'duclong.ph@example.com', status: 'active', note: 'Cần theo sát hoàn thành bài tập về nhà' },
    { id: 'hs_5', code: 'HS8C2-01', fullName: 'Bùi Phương Nhi', gender: 'Nữ', dob: '2013-03-19', classId: 'cls_8c2', parentName: 'Chị Bùi Thanh Tâm', parentPhone: '0912334407', parentEmail: 'thanhtam.ph@example.com', status: 'active', note: 'Tiến bộ đều các bài kiểm tra' },
    { id: 'hs_6', code: 'HS8C2-02', fullName: 'Hoàng Đức Anh', gender: 'Nam', dob: '2013-07-02', classId: 'cls_8c2', parentName: 'Anh Hoàng Tuấn Kiệt', parentPhone: '0908223308', parentEmail: 'tuankiet.ph@example.com', status: 'active', note: '' },
    { id: 'hs_7', code: 'HS9B1-01', fullName: 'Trương Quỳnh Anh', gender: 'Nữ', dob: '2012-01-24', classId: 'cls_9b1', parentName: 'Chị Trương Kim Chi', parentPhone: '0904112211', parentEmail: 'kimchi.ph@example.com', status: 'active', note: 'Học sinh mũi nhọn ôn thi vào 10' },
    { id: 'hs_8', code: 'HS9B1-02', fullName: 'Lý Tuấn Kiệt', gender: 'Nam', dob: '2012-12-03', classId: 'cls_9b1', parentName: 'Anh Lý Thành Nam', parentPhone: '0983445512', parentEmail: 'thanhnam.ph@example.com', status: 'active', note: '' },
  ];

  const makeGrade = (
    studentId: string,
    classId: string,
    subjectId: string,
    scores: Record<string, number | string>,
  ): GradeRecord => {
    const sub = subjects.find((s) => s.id === subjectId)!;
    return {
      id: `gr_${studentId}_${subjectId}_HK1`,
      studentId,
      classId,
      subjectId,
      term: 'HK1',
      scores,
      average: computeWeightedAverage(scores, sub),
      qualitativeResult: null,
      updatedBy: teacherName,
      updatedAt: nowIso,
    };
  };

  const grades: GradeRecord[] = [
    makeGrade('hs_1', 'cls_8c1', 'sub_toan', { c_tx1: 9.5, c_tx2: 9.0, c_gk: 9.2, c_ck: 9.5 }),
    makeGrade('hs_2', 'cls_8c1', 'sub_toan', { c_tx1: 7.5, c_tx2: 6.5, c_gk: 7.0, c_ck: 7.2 }),
    makeGrade('hs_3', 'cls_8c1', 'sub_toan', { c_tx1: 8.5, c_tx2: 8.2, c_gk: 8.4, c_ck: 8.6 }),
    makeGrade('hs_4', 'cls_8c1', 'sub_toan', { c_tx1: 5.5, c_tx2: 4.8, c_gk: 5.0, c_ck: 5.3 }),
    makeGrade('hs_1', 'cls_8c1', 'sub_van', { c_tx1: 9.0, c_proj: 9.5, c_gk: 8.8, c_ck: 9.2 }),
    makeGrade('hs_3', 'cls_8c1', 'sub_van', { c_tx1: 9.2, c_proj: 9.5, c_gk: 9.0, c_ck: 9.4 }),
    makeGrade('hs_5', 'cls_8c2', 'sub_toan', { c_tx1: 8.0, c_tx2: 8.5, c_gk: 8.2, c_ck: 8.4 }),
    makeGrade('hs_6', 'cls_8c2', 'sub_toan', { c_tx1: 7.0, c_tx2: 6.8, c_gk: 7.1, c_ck: 7.3 }),
    makeGrade('hs_7', 'cls_9b1', 'sub_toan', { c_tx1: 9.5, c_tx2: 9.5, c_gk: 9.4, c_ck: 9.7 }),
    makeGrade('hs_8', 'cls_9b1', 'sub_toan', { c_tx1: 7.8, c_tx2: 8.0, c_gk: 7.7, c_ck: 8.1 }),
  ];

  const dailyLogs: DailyLog[] = [
    {
      id: 'log_s1',
      studentId: 'hs_1',
      classId: 'cls_8c1',
      teacherId: ownerId,
      teacherName,
      subjectName: 'Toán học',
      date: daysAgoIso(0),
      createdAt: new Date(Date.now() - 1000 * 60 * 60).toISOString(),
      content: 'Em Hà Linh lớp 8C1 phát biểu ý kiến tích cực và hỗ trợ bạn cùng bàn sửa bài hình học.',
      aiStatus: 'analyzed',
      sentiment: 'positive',
      urgentAction: false,
      urgencyReason: 'Ghi nhận khen ngợi tích cực.',
      category: 'Phát biểu tích cực',
      suggestedAction: 'Tuyên dương cuối tuần và nhắn lời khen tới phụ huynh.',
      resolutionStatus: 'resolved',
      resolvedNote: '',
    },
    {
      id: 'log_s2',
      studentId: 'hs_2',
      classId: 'cls_8c1',
      teacherId: ownerId,
      teacherName,
      subjectName: 'Toán học',
      date: daysAgoIso(0),
      createdAt: new Date(Date.now() - 1000 * 60 * 35).toISOString(),
      content: 'Em Minh Quân nói chuyện riêng nhiều lần trong tiết học, đã nhắc nhở 2 lần.',
      aiStatus: 'analyzed',
      sentiment: 'negative',
      urgentAction: false,
      urgencyReason: 'Cần nhắc nhở nhẹ và theo dõi trong tuần.',
      category: 'Kỷ luật lớp học',
      suggestedAction: 'Nhắc nhở riêng cuối giờ và trao đổi nhẹ với phụ huynh cuối tuần.',
      resolutionStatus: 'open',
      resolvedNote: '',
    },
    {
      id: 'log_s3',
      studentId: 'hs_4',
      classId: 'cls_8c1',
      teacherId: ownerId,
      teacherName,
      subjectName: 'Toán học',
      date: daysAgoIso(1),
      createdAt: new Date(Date.now() - 1000 * 60 * 60 * 20).toISOString(),
      content: 'Em Phạm Gia Bảo không làm bài tập về nhà 3 buổi liên tiếp và có biểu hiện mệt mỏi, gục xuống bàn.',
      aiStatus: 'analyzed',
      sentiment: 'negative',
      urgentAction: true,
      urgencyReason: 'Sa sút liên tiếp kèm dấu hiệu mệt mỏi cần hỏi thăm và phối hợp phụ huynh sớm.',
      category: 'Tâm lý & Hỗ trợ',
      suggestedAction: 'Gặp riêng hỏi thăm sức khỏe của em và gọi điện trao đổi với phụ huynh.',
      resolutionStatus: 'open',
      resolvedNote: '',
    },
    {
      id: 'log_s4',
      studentId: 'hs_7',
      classId: 'cls_9b1',
      teacherId: ownerId,
      teacherName,
      subjectName: 'Toán học',
      date: daysAgoIso(2),
      createdAt: new Date(Date.now() - 1000 * 60 * 60 * 48).toISOString(),
      content: 'Em Trương Quỳnh Anh đạt 9.7 điểm đề ôn luyện, trình bày lời giải rất mạch lạc.',
      aiStatus: 'analyzed',
      sentiment: 'positive',
      urgentAction: false,
      urgencyReason: 'Thành tích xuất sắc đáng khích lệ.',
      category: 'Thành tích học tập',
      suggestedAction: 'Biểu dương trước lớp 9B1.',
      resolutionStatus: 'resolved',
      resolvedNote: '',
    },
  ];

  const attendance: AttendanceRecord[] = [
    { id: 'att_s1', studentId: 'hs_1', classId: 'cls_8c1', date: daysAgoIso(0), status: 'present', note: '', updatedBy: teacherName, updatedAt: nowIso },
    { id: 'att_s2', studentId: 'hs_2', classId: 'cls_8c1', date: daysAgoIso(0), status: 'late', note: 'Muộn 5 phút', updatedBy: teacherName, updatedAt: nowIso },
    { id: 'att_s3', studentId: 'hs_3', classId: 'cls_8c1', date: daysAgoIso(0), status: 'present', note: '', updatedBy: teacherName, updatedAt: nowIso },
    { id: 'att_s4', studentId: 'hs_4', classId: 'cls_8c1', date: daysAgoIso(0), status: 'unexcused', note: 'Cần gọi phụ huynh xác nhận', updatedBy: teacherName, updatedAt: nowIso },
  ];

  const parentMessages: ParentMessageRecord[] = [
    {
      id: 'pm_s1',
      studentId: 'hs_1',
      classId: 'cls_8c1',
      teacherId: ownerId,
      teacherName,
      periodLabel: 'Tuần học vừa qua',
      tone: 'praise',
      channel: 'zalo_sms',
      subject: 'Khen ngợi tinh thần học tập của em Nguyễn Hà Linh (8C1)',
      message: `Kính chào chị Nguyễn Thu Hà,\n\n${teacherName} xin chia sẻ tin vui về em Hà Linh trong tuần vừa qua: em luôn tích cực phát biểu xây dựng bài và giữ phong độ điểm số rất tốt.\n\nGia đình hãy động viên em tiếp tục phát huy nhé!\n\nTrân trọng,\n${teacherName}`,
      createdAt: new Date(Date.now() - 1000 * 60 * 60 * 24).toISOString(),
    },
  ];

  const seeded: AppDatabaseState = {
    version: 3,
    schoolConfig,
    teachers: [owner],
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
        id: 'aud_solo_init',
        timestamp: nowIso,
        actorId: ownerId,
        actorName: teacherName,
        actorRole: 'ADMIN_BGH',
        action: 'KHỞI TẠO SỔ CÁ NHÂN',
        target: workspaceTitle,
        detail: 'Khởi tạo sổ quản lý độc lập 3 lớp (8C1, 8C2, 9B1) lưu riêng tư trên thiết bị.',
      },
    ],
  };

  await saveSoloDatabase(seeded);
  return seeded;
}
