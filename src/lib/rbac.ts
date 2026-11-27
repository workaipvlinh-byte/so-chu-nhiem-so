import type { Classroom, Role, Subject, TeacherAccount } from '../types';

export function getRoleLabel(role: Role): string {
  switch (role) {
    case 'ADMIN_BGH':
      return 'Ban Giám Hiệu';
    case 'GVCN':
      return 'Giáo viên Chủ nhiệm';
    case 'GVBM':
      return 'Giáo viên Bộ môn';
  }
}

export function getRoleShortLabel(role: Role): string {
  switch (role) {
    case 'ADMIN_BGH':
      return 'BGH / Quản trị';
    case 'GVCN':
      return 'GV Chủ nhiệm';
    case 'GVBM':
      return 'GV Bộ môn';
  }
}

export function canManageTeachers(user: TeacherAccount): boolean {
  return user.role === 'ADMIN_BGH';
}

export function canCustomizeSchool(user: TeacherAccount): boolean {
  return user.role === 'ADMIN_BGH';
}

export function canViewSchoolAnalytics(user: TeacherAccount): boolean {
  return user.role === 'ADMIN_BGH';
}

export function canManageGradeLevelsAndClasses(user: TeacherAccount): boolean {
  return user.role === 'ADMIN_BGH';
}

export function canManageStudentsInClass(user: TeacherAccount, classId: string): boolean {
  if (user.role === 'ADMIN_BGH') return true;
  if (user.role === 'GVCN' && user.homeroomClassId === classId) return true;
  return false;
}

export function canContactParentsForClass(user: TeacherAccount, classId: string): boolean {
  if (user.role === 'ADMIN_BGH') return true;
  if (user.role === 'GVCN' && user.homeroomClassId === classId) return true;
  return false;
}

export function canResolveUrgentLog(user: TeacherAccount, classId: string): boolean {
  if (user.role === 'ADMIN_BGH') return true;
  if (user.role === 'GVCN' && user.homeroomClassId === classId) return true;
  return false;
}

export function getAccessibleClasses(user: TeacherAccount, allClasses: Classroom[]): Classroom[] {
  if (user.role === 'ADMIN_BGH') return allClasses;
  const allowedIds = new Set<string>();
  if (user.homeroomClassId) allowedIds.add(user.homeroomClassId);
  for (const assign of user.assignments) {
    allowedIds.add(assign.classId);
  }
  return allClasses.filter((c) => allowedIds.has(c.id));
}

export function canEditGradeForClassSubject(
  user: TeacherAccount,
  classId: string,
  subjectId: string,
): boolean {
  if (user.role === 'ADMIN_BGH') return true;
  return user.assignments.some((a) => a.classId === classId && a.subjectId === subjectId);
}

export function canViewGradeForClassSubject(
  user: TeacherAccount,
  classId: string,
  subjectId: string,
): boolean {
  if (user.role === 'ADMIN_BGH') return true;
  if (user.role === 'GVCN' && user.homeroomClassId === classId) return true;
  return user.assignments.some((a) => a.classId === classId && a.subjectId === subjectId);
}

export function getAccessibleSubjectsForClass(
  user: TeacherAccount,
  classId: string,
  allSubjects: Subject[],
): Subject[] {
  if (user.role === 'ADMIN_BGH') return allSubjects;
  if (user.role === 'GVCN' && user.homeroomClassId === classId) return allSubjects;
  const subjectIds = new Set(
    user.assignments.filter((a) => a.classId === classId).map((a) => a.subjectId),
  );
  return allSubjects.filter((s) => subjectIds.has(s.id));
}

export function canCustomizeSubjectCriteria(user: TeacherAccount, subjectId: string): boolean {
  if (user.role === 'ADMIN_BGH') return true;
  return user.assignments.some((a) => a.subjectId === subjectId);
}
