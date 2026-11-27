import type {
  AppDatabaseState,
  ClassHandoverPackage,
  Classroom,
  GradeLevel,
  Student,
  WorkspaceMode,
} from '../types';
import { sha256Text } from './crypto';

function handoverPayloadForChecksum(pkg: Omit<ClassHandoverPackage, 'checksum'>): string {
  return JSON.stringify({
    format: pkg.format,
    gradeLevel: pkg.gradeLevel,
    classroom: pkg.classroom,
    students: pkg.students,
    subjects: pkg.subjects,
    grades: pkg.grades,
    attendance: pkg.attendance,
    dailyLogs: pkg.dailyLogs,
  });
}

export async function buildClassHandoverPackage(
  db: AppDatabaseState,
  classId: string,
  exportedBy: string,
  sourceMode: WorkspaceMode,
): Promise<ClassHandoverPackage> {
  const classroom = db.classes.find((c) => c.id === classId);
  if (!classroom) {
    throw new Error('Không tìm thấy lớp học cần xuất bàn giao.');
  }
  const gradeLevel: GradeLevel = db.gradeLevels.find((g) => g.id === classroom.gradeLevelId) || {
    id: classroom.gradeLevelId || 'gl_custom',
    name: `Khối ${classroom.name.replace(/[^0-9]/g, '') || 'chung'}`,
    stage: 'Tùy chỉnh',
    order: 99,
  };
  const students = db.students.filter((s) => s.classId === classId);
  const grades = db.grades.filter((g) => g.classId === classId);
  const attendance = (db.attendance || []).filter((a) => a.classId === classId);
  const dailyLogs = db.dailyLogs.filter((l) => l.classId === classId);
  const usedSubjectIds = new Set(grades.map((g) => g.subjectId));
  const subjects = db.subjects.filter((s) => usedSubjectIds.has(s.id));

  const base: Omit<ClassHandoverPackage, 'checksum'> = {
    format: 'edupulse-class-handover-v1',
    exportedAt: new Date().toISOString(),
    exportedBy,
    sourceMode,
    gradeLevel,
    classroom,
    students,
    subjects,
    grades,
    attendance,
    dailyLogs,
  };
  const checksum = await sha256Text(handoverPayloadForChecksum(base));
  return { ...base, checksum };
}

export async function verifyClassHandoverPackage(raw: unknown): Promise<ClassHandoverPackage> {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Gói bàn giao lớp học không hợp lệ.');
  }
  const obj = raw as Partial<ClassHandoverPackage>;
  if (
    obj.format !== 'edupulse-class-handover-v1' ||
    !obj.classroom ||
    !obj.classroom.name ||
    !Array.isArray(obj.students) ||
    typeof obj.checksum !== 'string'
  ) {
    throw new Error('Định dạng tệp bàn giao lớp không đúng chuẩn (edupulse-class-handover-v1).');
  }

  const base: Omit<ClassHandoverPackage, 'checksum'> = {
    format: 'edupulse-class-handover-v1',
    exportedAt: obj.exportedAt || new Date().toISOString(),
    exportedBy: obj.exportedBy || 'Giáo viên',
    sourceMode: obj.sourceMode === 'school' ? 'school' : 'solo',
    gradeLevel: obj.gradeLevel || {
      id: obj.classroom.gradeLevelId || 'gl_imported',
      name: 'Khối nhập bàn giao',
      stage: 'Tùy chỉnh',
      order: 99,
    },
    classroom: obj.classroom,
    students: obj.students,
    subjects: Array.isArray(obj.subjects) ? obj.subjects : [],
    grades: Array.isArray(obj.grades) ? obj.grades : [],
    attendance: Array.isArray(obj.attendance) ? obj.attendance : [],
    dailyLogs: Array.isArray(obj.dailyLogs) ? obj.dailyLogs : [],
  };

  const expected = await sha256Text(handoverPayloadForChecksum(base));
  if (expected !== obj.checksum) {
    throw new Error('Chữ ký SHA-256 gói bàn giao lớp không khớp. Tệp có thể đã bị chỉnh sửa hoặc lỗi.');
  }
  return { ...base, checksum: obj.checksum };
}

/**
 * Pure merge helper for importing a 1-class handover package into Solo mode
 * without touching any other classes in the destination workspace.
 */
export function mergeClassHandoverIntoSoloState(
  prev: AppDatabaseState,
  pkg: ClassHandoverPackage,
): { nextState: AppDatabaseState; summary: string } {
  const ownerId = prev.teachers[0]?.id || null;

  // 1. Match or create GradeLevel by name
  let targetGradeLevel = prev.gradeLevels.find(
    (g) => g.name.trim().toLowerCase() === pkg.gradeLevel.name.trim().toLowerCase(),
  );
  const nextGradeLevels = [...prev.gradeLevels];
  if (!targetGradeLevel) {
    targetGradeLevel = {
      ...pkg.gradeLevel,
      id: prev.gradeLevels.some((g) => g.id === pkg.gradeLevel.id)
        ? `gl_ho_${Date.now().toString(36)}`
        : pkg.gradeLevel.id,
      order: prev.gradeLevels.length + 1,
    };
    nextGradeLevels.push(targetGradeLevel);
  }

  // 2. Match or create Classroom by name
  let targetClass = prev.classes.find(
    (c) => c.name.trim().toLowerCase() === pkg.classroom.name.trim().toLowerCase(),
  );
  const nextClasses = [...prev.classes];
  if (!targetClass) {
    const created: Classroom = {
      ...pkg.classroom,
      id: prev.classes.some((c) => c.id === pkg.classroom.id)
        ? `cls_ho_${Date.now().toString(36)}`
        : pkg.classroom.id,
      gradeLevelId: targetGradeLevel.id,
      homeroomTeacherId: ownerId,
    };
    targetClass = created;
    nextClasses.push(created);
  }

  // 3. Match or add Subjects by code or name
  const subjectIdMap = new Map<string, string>();
  const nextSubjects = [...prev.subjects];
  for (const sub of pkg.subjects) {
    const matched = nextSubjects.find(
      (s) =>
        s.code.trim().toLowerCase() === sub.code.trim().toLowerCase() ||
        s.name.trim().toLowerCase() === sub.name.trim().toLowerCase(),
    );
    if (matched) {
      subjectIdMap.set(sub.id, matched.id);
    } else {
      const newSubId = nextSubjects.some((s) => s.id === sub.id)
        ? `sub_ho_${sub.code.toLowerCase()}_${Date.now().toString(36)}`
        : sub.id;
      nextSubjects.push({ ...sub, id: newSubId });
      subjectIdMap.set(sub.id, newSubId);
    }
  }

  // 4. Match or upsert Students by code inside targetClass
  const studentIdMap = new Map<string, string>();
  const nextStudents = [...prev.students];
  let addedStudents = 0;
  for (const st of pkg.students) {
    const existingIdx = nextStudents.findIndex(
      (s) =>
        s.classId === targetClass!.id &&
        s.code.trim().toLowerCase() === st.code.trim().toLowerCase(),
    );
    if (existingIdx >= 0) {
      const existing = nextStudents[existingIdx];
      studentIdMap.set(st.id, existing.id);
      nextStudents[existingIdx] = {
        ...existing,
        ...st,
        id: existing.id,
        classId: targetClass.id,
      };
    } else {
      const newStudentId = nextStudents.some((s) => s.id === st.id)
        ? `hs_ho_${Date.now().toString(36)}_${addedStudents}`
        : st.id;
      const inserted: Student = { ...st, id: newStudentId, classId: targetClass.id };
      nextStudents.push(inserted);
      studentIdMap.set(st.id, newStudentId);
      addedStudents++;
    }
  }

  // 5. Merge Grades (deduplicate by studentId + subjectId + term)
  const gradeMap = new Map(
    prev.grades.map((g) => [`${g.studentId}__${g.subjectId}__${g.term}`, g]),
  );
  let mergedGrades = 0;
  for (const gr of pkg.grades) {
    const mappedStudentId = studentIdMap.get(gr.studentId);
    const mappedSubjectId = subjectIdMap.get(gr.subjectId) || gr.subjectId;
    if (!mappedStudentId) continue;
    const compositeKey = `${mappedStudentId}__${mappedSubjectId}__${gr.term}`;
    const existing = gradeMap.get(compositeKey);
    const id = existing?.id || `gr_${mappedStudentId}_${mappedSubjectId}_${gr.term}`;
    gradeMap.set(compositeKey, {
      ...gr,
      id,
      studentId: mappedStudentId,
      classId: targetClass.id,
      subjectId: mappedSubjectId,
    });
    mergedGrades++;
  }

  // 6. Merge Attendance (deduplicate by studentId + date)
  const attMap = new Map(
    (prev.attendance || []).map((a) => [`${a.studentId}__${a.date}`, a]),
  );
  let mergedAttendance = 0;
  for (const att of pkg.attendance) {
    const mappedStudentId = studentIdMap.get(att.studentId);
    if (!mappedStudentId) continue;
    const compositeKey = `${mappedStudentId}__${att.date}`;
    const existing = attMap.get(compositeKey);
    const id = existing?.id || `att_${mappedStudentId}_${att.date}`;
    attMap.set(compositeKey, {
      ...att,
      id,
      studentId: mappedStudentId,
      classId: targetClass.id,
    });
    mergedAttendance++;
  }

  // 7. Merge DailyLogs (idempotent by id)
  const existingLogIds = new Set(prev.dailyLogs.map((l) => l.id));
  const addedLogs = [];
  for (const log of pkg.dailyLogs) {
    const mappedStudentId = studentIdMap.get(log.studentId);
    if (!mappedStudentId || existingLogIds.has(log.id)) continue;
    addedLogs.push({
      ...log,
      studentId: mappedStudentId,
      classId: targetClass.id,
    });
  }

  const nextState: AppDatabaseState = {
    ...prev,
    gradeLevels: nextGradeLevels,
    classes: nextClasses,
    subjects: nextSubjects,
    students: nextStudents,
    grades: Array.from(gradeMap.values()),
    attendance: Array.from(attMap.values()),
    dailyLogs: [...addedLogs, ...prev.dailyLogs],
  };

  return {
    nextState,
    summary: `Lớp ${targetClass.name}: ${pkg.students.length} học sinh (${addedStudents} mới), ${mergedGrades} bảng điểm, ${mergedAttendance} lượt điểm danh, ${addedLogs.length} nhật ký.`,
  };
}
