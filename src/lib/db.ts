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
  SyncSnapshotFile,
  TeacherAccount,
} from '../types';
import { hashPassword, sha256Text } from './crypto';
import { computeWeightedAverage, daysAgoIso } from './grades';

const IDB_NAME = 'so_chu_nhiem_so_db';
const IDB_VERSION = 1;
const STORE_NAME = 'state_store';
const STATE_KEY = 'app_state_v1';
const FALLBACK_LS_KEY = 'so_chu_nhiem_so_fallback_v1';

export async function createSeedDatabase(): Promise<AppDatabaseState> {
  const nowIso = new Date().toISOString();

  const [bghPwd, gvcnPwd, gvToanPwd, gvAnhPwd] = await Promise.all([
    hashPassword('Bgh@2026'),
    hashPassword('Gvcn@2026'),
    hashPassword('Gvbm@2026'),
    hashPassword('Gvbm@2026'),
  ]);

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
    inviteCode: 'MINHKHAI2026',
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
      homeroomClassId: 'cls_10a1',
      assignments: [
        { classId: 'cls_10a1', subjectId: 'sub_toan' },
      ],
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
    // Lớp 8C1 (Core showcase class matching prompt: Hà Linh, Quân)
    { id: 'hs_1', code: 'HS8C1-01', fullName: 'Nguyễn Hà Linh', gender: 'Nữ', dob: '2013-04-12', classId: 'cls_8c1', parentName: 'Chị Nguyễn Thu Hà', parentPhone: '0918456701', parentEmail: 'thuha.ph@example.com', status: 'active', note: 'Lớp phó học tập, tích cực hỗ trợ bạn bè' },
    { id: 'hs_2', code: 'HS8C1-02', fullName: 'Trần Minh Quân', gender: 'Nam', dob: '2013-08-21', classId: 'cls_8c1', parentName: 'Anh Trần Văn Hùng', parentPhone: '0909345602', parentEmail: 'vanhung.ph@example.com', status: 'active', note: 'Tư duy Toán tốt nhưng cần nhắc tập trung trong giờ' },
    { id: 'hs_3', code: 'HS8C1-03', fullName: 'Lê Thảo Vy', gender: 'Nữ', dob: '2013-02-05', classId: 'cls_8c1', parentName: 'Chị Phạm Ngọc Dung', parentPhone: '0977234503', parentEmail: 'ngocdung.ph@example.com', status: 'active', note: 'Khả năng thuyết trình Ngữ văn nổi bật' },
    { id: 'hs_4', code: 'HS8C1-04', fullName: 'Phạm Gia Bảo', gender: 'Nam', dob: '2013-11-18', classId: 'cls_8c1', parentName: 'Anh Phạm Đức Long', parentPhone: '0913112204', parentEmail: 'duclong.ph@example.com', status: 'active', note: 'Cần phối hợp gia đình nhắc hoàn thành bài tập về nhà' },
    { id: 'hs_5', code: 'HS8C1-05', fullName: 'Vũ Khánh An', gender: 'Nữ', dob: '2013-06-30', classId: 'cls_8c1', parentName: 'Chị Vũ Mỹ Linh', parentPhone: '0905667705', parentEmail: 'mylinh.ph@example.com', status: 'active', note: 'Học đều các môn, hòa đồng' },
    { id: 'hs_6', code: 'HS8C1-06', fullName: 'Đỗ Nhật Nam', gender: 'Nam', dob: '2013-09-14', classId: 'cls_8c1', parentName: 'Anh Đỗ Hoàng Sơn', parentPhone: '0988990006', parentEmail: 'hoangson.ph@example.com', status: 'active', note: 'Yêu thích thực hành Khoa học tự nhiên' },
    // Lớp 8C2
    { id: 'hs_7', code: 'HS8C2-01', fullName: 'Bùi Phương Nhi', gender: 'Nữ', dob: '2013-03-19', classId: 'cls_8c2', parentName: 'Chị Bùi Thanh Tâm', parentPhone: '0912334407', parentEmail: 'thanhtam.ph@example.com', status: 'active', note: '' },
    { id: 'hs_8', code: 'HS8C2-02', fullName: 'Hoàng Đức Anh', gender: 'Nam', dob: '2013-07-02', classId: 'cls_8c2', parentName: 'Anh Hoàng Tuấn Kiệt', parentPhone: '0908223308', parentEmail: 'tuankiet.ph@example.com', status: 'active', note: '' },
    // Lớp 7A1
    { id: 'hs_9', code: 'HS7A1-01', fullName: 'Ngô Minh Châu', gender: 'Nữ', dob: '2014-05-11', classId: 'cls_7a1', parentName: 'Chị Ngô Mai Hương', parentPhone: '0919887709', parentEmail: 'maihuong.ph@example.com', status: 'active', note: '' },
    { id: 'hs_10', code: 'HS7A1-02', fullName: 'Đặng Quốc Khánh', gender: 'Nam', dob: '2014-10-08', classId: 'cls_7a1', parentName: 'Anh Đặng Quang Vinh', parentPhone: '0976554410', parentEmail: 'quangvinh.ph@example.com', status: 'active', note: '' },
    // Lớp 9B1
    { id: 'hs_11', code: 'HS9B1-01', fullName: 'Trương Quỳnh Anh', gender: 'Nữ', dob: '2012-01-24', classId: 'cls_9b1', parentName: 'Chị Trương Kim Chi', parentPhone: '0904112211', parentEmail: 'kimchi.ph@example.com', status: 'active', note: 'Đội tuyển HSG Toán cấp quận' },
    { id: 'hs_12', code: 'HS9B1-02', fullName: 'Lý Tuấn Kiệt', gender: 'Nam', dob: '2012-12-03', classId: 'cls_9b1', parentName: 'Anh Lý Thành Nam', parentPhone: '0983445512', parentEmail: 'thanhnam.ph@example.com', status: 'active', note: '' },
    // Lớp 10A1
    { id: 'hs_13', code: 'HS10A1-01', fullName: 'Nguyễn Bảo Trâm', gender: 'Nữ', dob: '2011-08-15', classId: 'cls_10a1', parentName: 'Anh Nguyễn Văn Bình', parentPhone: '0915778813', parentEmail: 'vanbinh.ph@example.com', status: 'active', note: '' },
    // Lớp 5A1 (Tiểu học)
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
    const avg = computeWeightedAverage(scores, sub);
    return {
      id: `gr_${studentId}_${subjectId}_HK1`,
      studentId,
      classId,
      subjectId,
      term: 'HK1',
      scores,
      average: avg,
      qualitativeResult,
      updatedBy: 'Phạm Quốc Huy',
      updatedAt: nowIso,
    };
  };

  const grades: GradeRecord[] = [
    // 8C1 Toán
    makeGrade('hs_1', 'cls_8c1', 'sub_toan', { c_tx1: 9.5, c_tx2: 9.0, c_gk: 9.2, c_ck: 9.5 }),
    makeGrade('hs_2', 'cls_8c1', 'sub_toan', { c_tx1: 7.5, c_tx2: 6.5, c_gk: 7.0, c_ck: 7.2 }),
    makeGrade('hs_3', 'cls_8c1', 'sub_toan', { c_tx1: 8.5, c_tx2: 8.0, c_gk: 8.4, c_ck: 8.5 }),
    makeGrade('hs_4', 'cls_8c1', 'sub_toan', { c_tx1: 5.5, c_tx2: 4.5, c_gk: 5.0, c_ck: 5.2 }),
    makeGrade('hs_5', 'cls_8c1', 'sub_toan', { c_tx1: 8.0, c_tx2: 8.5, c_gk: 8.2, c_ck: 8.6 }),
    makeGrade('hs_6', 'cls_8c1', 'sub_toan', { c_tx1: 7.5, c_tx2: 8.0, c_gk: 7.8, c_ck: 8.0 }),
    // 8C1 Ngữ văn
    makeGrade('hs_1', 'cls_8c1', 'sub_van', { c_tx1: 9.0, c_proj: 9.5, c_gk: 8.8, c_ck: 9.2 }),
    makeGrade('hs_2', 'cls_8c1', 'sub_van', { c_tx1: 6.5, c_proj: 7.0, c_gk: 6.2, c_ck: 6.5 }),
    makeGrade('hs_3', 'cls_8c1', 'sub_van', { c_tx1: 9.5, c_proj: 9.5, c_gk: 9.2, c_ck: 9.5 }),
    makeGrade('hs_4', 'cls_8c1', 'sub_van', { c_tx1: 6.0, c_proj: 6.5, c_gk: 5.5, c_ck: 5.8 }),
    makeGrade('hs_5', 'cls_8c1', 'sub_van', { c_tx1: 8.5, c_proj: 8.0, c_gk: 8.3, c_ck: 8.4 }),
    makeGrade('hs_6', 'cls_8c1', 'sub_van', { c_tx1: 7.0, c_proj: 7.5, c_gk: 7.2, c_ck: 7.5 }),
    // 8C1 Tiếng Anh
    makeGrade('hs_1', 'cls_8c1', 'sub_anh', { c_speak: 9.5, c_tx1: 9.0, c_gk: 9.2, c_ck: 9.4 }),
    makeGrade('hs_2', 'cls_8c1', 'sub_anh', { c_speak: 7.5, c_tx1: 7.0, c_gk: 6.8, c_ck: 7.0 }),
    makeGrade('hs_3', 'cls_8c1', 'sub_anh', { c_speak: 8.8, c_tx1: 8.5, c_gk: 8.6, c_ck: 8.9 }),
    makeGrade('hs_4', 'cls_8c1', 'sub_anh', { c_speak: 6.0, c_tx1: 5.5, c_gk: 5.8, c_ck: 6.0 }),
    makeGrade('hs_5', 'cls_8c1', 'sub_anh', { c_speak: 8.5, c_tx1: 8.2, c_gk: 8.4, c_ck: 8.7 }),
    makeGrade('hs_6', 'cls_8c1', 'sub_anh', { c_speak: 8.0, c_tx1: 7.8, c_gk: 7.9, c_ck: 8.1 }),
    // 8C1 KHTN & HDTN
    makeGrade('hs_1', 'cls_8c1', 'sub_khtn', { c_lab: 9.5, c_gk: 9.0, c_ck: 9.3 }),
    makeGrade('hs_2', 'cls_8c1', 'sub_khtn', { c_lab: 8.0, c_gk: 7.2, c_ck: 7.5 }),
    makeGrade('hs_4', 'cls_8c1', 'sub_khtn', { c_lab: 6.5, c_gk: 5.2, c_ck: 5.5 }),
    makeGrade('hs_6', 'cls_8c1', 'sub_khtn', { c_lab: 9.5, c_gk: 8.8, c_ck: 9.0 }),
    makeGrade('hs_1', 'cls_8c1', 'sub_hdtn', { c_thamgia: 'Tốt', c_hop_tac: 'Tốt' }, 'Tốt'),
    makeGrade('hs_2', 'cls_8c1', 'sub_hdtn', { c_thamgia: 'Đạt', c_hop_tac: 'Đạt' }, 'Đạt'),
    // Other classes for BGH cross-grade analytics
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
    version: 2,
    schoolConfig,
    teachers: teachers.map((t) => ({ ...t, approvalStatus: 'approved' as const })),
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
        action: 'KHỞI TẠO HỆ THỐNG',
        target: 'Trường Liên Cấp Minh Khai',
        detail: 'Khởi tạo dữ liệu năm học 2026 – 2027 với cơ cấu liên cấp và phân quyền 3 tầng.',
      },
    ],
  };
}

function normalizeLoadedState(state: AppDatabaseState): AppDatabaseState {
  return {
    ...state,
    schoolConfig: {
      ...state.schoolConfig,
      inviteCode: state.schoolConfig.inviteCode ?? 'MINHKHAI2026',
    },
    teachers: state.teachers.map((t) => ({
      ...t,
      approvalStatus: t.approvalStatus ?? 'approved',
    })),
    attendance: Array.isArray(state.attendance) ? state.attendance : [],
  };
}

function openIDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function loadDatabaseState(): Promise<AppDatabaseState> {
  try {
    const db = await openIDB();
    const state = await new Promise<AppDatabaseState | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const getReq = store.get(STATE_KEY);
      getReq.onsuccess = () => resolve(getReq.result as AppDatabaseState | undefined);
      getReq.onerror = () => reject(getReq.error);
    });
    if (state && state.version && state.schoolConfig && Array.isArray(state.teachers)) {
      return normalizeLoadedState(state);
    }
  } catch {
    // Fallback to localStorage if IndexedDB is blocked in private iframe
    try {
      const raw = localStorage.getItem(FALLBACK_LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as AppDatabaseState;
        if (parsed && parsed.schoolConfig && Array.isArray(parsed.teachers)) {
          return normalizeLoadedState(parsed);
        }
      }
    } catch {
      // Ignore parse error and reseed
    }
  }

  const seeded = await createSeedDatabase();
  await saveDatabaseState(seeded);
  return seeded;
}

export async function saveDatabaseState(state: AppDatabaseState): Promise<void> {
  try {
    const db = await openIDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const putReq = store.put(state, STATE_KEY);
      putReq.onsuccess = () => resolve();
      putReq.onerror = () => reject(putReq.error);
    });
  } catch {
    // Fallback to localStorage
    try {
      localStorage.setItem(FALLBACK_LS_KEY, JSON.stringify(state));
    } catch {
      // Quota exceeded or blocked
    }
  }

  // Notify other open tabs on the same device
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel('edupulse_state_sync');
      channel.postMessage({ type: 'STATE_UPDATED', updatedAt: Date.now() });
      channel.close();
    }
  } catch {
    // Ignore BroadcastChannel errors
  }
}

export async function exportSyncSnapshot(
  state: AppDatabaseState,
  exportedBy: string,
): Promise<SyncSnapshotFile> {
  const serialized = JSON.stringify(state);
  const checksum = await sha256Text(serialized);
  return {
    format: 'edupulse-sync-v1',
    exportedAt: new Date().toISOString(),
    exportedBy,
    checksum,
    data: state,
  };
}

export async function verifyAndParseSyncSnapshot(rawText: string): Promise<AppDatabaseState> {
  const parsed = JSON.parse(rawText) as SyncSnapshotFile;
  if (!parsed || parsed.format !== 'edupulse-sync-v1' || !parsed.data || !parsed.checksum) {
    throw new Error('Tệp đồng bộ không đúng định dạng Sổ Chủ Nhiệm Số.');
  }
  const recomputed = await sha256Text(JSON.stringify(parsed.data));
  if (recomputed !== parsed.checksum) {
    throw new Error('Mã kiểm tra toàn vẹn (SHA-256) không khớp. Tệp có thể đã bị chỉnh sửa hoặc hư hỏng.');
  }
  if (!parsed.data.schoolConfig || !Array.isArray(parsed.data.teachers) || !Array.isArray(parsed.data.students)) {
    throw new Error('Cấu trúc dữ liệu bên trong gói đồng bộ không hợp lệ.');
  }
  return parsed.data;
}
