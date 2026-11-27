import type { GradeRecord, Subject } from '../types';

export function computeWeightedAverage(
  scores: Record<string, number | string>,
  subject: Subject,
): number | null {
  if (subject.evaluationType === 'qualitative') return null;
  let weightedSum = 0;
  let totalWeight = 0;

  for (const criterion of subject.criteria) {
    const raw = scores[criterion.id];
    if (raw === undefined || raw === null || raw === '') continue;
    const val = typeof raw === 'number' ? raw : parseFloat(String(raw).replace(',', '.'));
    if (Number.isNaN(val)) continue;
    // Normalize to 10-point scale if maxScore differs from 10
    const normalized = criterion.maxScore > 0 ? (val / criterion.maxScore) * 10 : val;
    weightedSum += normalized * criterion.weight;
    totalWeight += criterion.weight;
  }

  if (totalWeight === 0) return null;
  return Math.round((weightedSum / totalWeight) * 100) / 100;
}

export function getAcademicTierLabel(avg: number | null): string {
  if (avg === null) return 'Chưa đủ điểm';
  if (avg >= 8.0) return 'Tốt / Giỏi';
  if (avg >= 6.5) return 'Khá';
  if (avg >= 5.0) return 'Đạt';
  return 'Cần hỗ trợ';
}

/**
 * Circular 22 annual subject average: (ĐTB_HK1 + 2 * ĐTB_HK2) / 3.
 * Falls back to whichever term has been entered if only one term exists.
 */
export function computeSubjectAnnualAverage(
  hk1: number | null,
  hk2: number | null,
): number | null {
  if (hk1 !== null && hk2 !== null) {
    return Math.round(((hk1 + hk2 * 2) / 3) * 100) / 100;
  }
  if (hk2 !== null) return hk2;
  if (hk1 !== null) return hk1;
  return null;
}

export function getStudentSubjectGradeSummary(
  studentId: string,
  subjectId: string,
  grades: GradeRecord[],
): {
  hk1: GradeRecord | undefined;
  hk2: GradeRecord | undefined;
  hk1Avg: number | null;
  hk2Avg: number | null;
  annualAvg: number | null;
  latestQualitative: 'Tốt' | 'Đạt' | 'Chưa đạt' | null;
} {
  const hk1 = grades.find(
    (g) => g.studentId === studentId && g.subjectId === subjectId && g.term === 'HK1',
  );
  const hk2 = grades.find(
    (g) => g.studentId === studentId && g.subjectId === subjectId && g.term === 'HK2',
  );
  const hk1Avg = hk1?.average ?? null;
  const hk2Avg = hk2?.average ?? null;
  const annualAvg = computeSubjectAnnualAverage(hk1Avg, hk2Avg);
  const latestQualitative = hk2?.qualitativeResult ?? hk1?.qualitativeResult ?? null;
  return { hk1, hk2, hk1Avg, hk2Avg, annualAvg, latestQualitative };
}

export function getStudentOverallAverage(
  studentId: string,
  grades: GradeRecord[],
  term?: 'HK1' | 'HK2',
  subjects?: Subject[],
): number | null {
  const qualitativeSubjectIds = subjects
    ? new Set(subjects.filter((s) => s.evaluationType === 'qualitative').map((s) => s.id))
    : null;

  const studentGrades = grades.filter(
    (g) =>
      g.studentId === studentId &&
      g.average !== null &&
      (!qualitativeSubjectIds || !qualitativeSubjectIds.has(g.subjectId)),
  );

  if (term) {
    const termRows = studentGrades.filter((g) => g.term === term);
    if (termRows.length === 0) return null;
    const sum = termRows.reduce((acc, g) => acc + (g.average ?? 0), 0);
    return Math.round((sum / termRows.length) * 100) / 100;
  }

  // Annual (Cả năm): group by subject and apply Circular 22 (HK1 + 2*HK2) / 3
  const bySubject = new Map<string, { hk1: number | null; hk2: number | null }>();
  for (const g of studentGrades) {
    const entry = bySubject.get(g.subjectId) || { hk1: null, hk2: null };
    if (g.term === 'HK1') entry.hk1 = g.average;
    if (g.term === 'HK2') entry.hk2 = g.average;
    bySubject.set(g.subjectId, entry);
  }

  const subjectAverages: number[] = [];
  for (const entry of bySubject.values()) {
    const ann = computeSubjectAnnualAverage(entry.hk1, entry.hk2);
    if (ann !== null) subjectAverages.push(ann);
  }
  if (subjectAverages.length === 0) return null;
  const sum = subjectAverages.reduce((acc, v) => acc + v, 0);
  return Math.round((sum / subjectAverages.length) * 100) / 100;
}

export function formatIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDisplayDate(isoDate: string): string {
  if (!isoDate) return '';
  const parts = isoDate.slice(0, 10).split('-');
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function daysAgoIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return formatIsoDate(d);
}

export function isDateInPeriod(isoDate: string, period: 'week' | 'month' | 'all'): boolean {
  if (period === 'all') return true;
  const target = new Date(`${isoDate.slice(0, 10)}T00:00:00`);
  if (Number.isNaN(target.getTime())) return false;
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.floor((today.getTime() - target.getTime()) / (1000 * 60 * 60 * 24));
  if (period === 'week') {
    return diffDays >= 0 && diffDays <= 7;
  }
  return diffDays >= 0 && diffDays <= 30;
}

export function getPeriodLabel(period: 'week' | 'month' | 'all'): string {
  const now = new Date();
  const m = now.getMonth() + 1;
  const y = now.getFullYear();
  if (period === 'week') {
    const start = daysAgoIso(6);
    const end = formatIsoDate(now);
    return `Tuần học (${formatDisplayDate(start)} – ${formatDisplayDate(end)})`;
  }
  if (period === 'month') {
    return `Tháng ${m}/${y}`;
  }
  return `Toàn học kỳ ${y}`;
}
