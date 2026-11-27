import type { AppDatabaseState, Student } from '../types';
import { getStudentOverallAverage, isDateInPeriod } from './grades';

export interface EarlyWarningAlert {
  student: Student;
  className: string;
  riskLevel: 'high' | 'medium';
  riskScore: number;
  reasons: string[];
  recommendedStep: string;
  overallAvg: number | null;
}

export function computeEarlyWarnings(
  db: AppDatabaseState,
  accessibleClassIds: Set<string>,
): EarlyWarningAlert[] {
  const alerts: EarlyWarningAlert[] = [];
  const attendanceList = db.attendance || [];

  const scopedStudents = db.students.filter(
    (s) => s.status === 'active' && accessibleClassIds.has(s.classId),
  );

  for (const student of scopedStudents) {
    const reasons: string[] = [];
    let score = 0;

    // 1. Academic average & sudden criterion drop check
    const overallAvg = getStudentOverallAverage(student.id, db.grades);
    if (overallAvg !== null && overallAvg < 6.0) {
      reasons.push(`Điểm trung bình chung ở mức thấp (${overallAvg.toFixed(2)})`);
      score += overallAvg < 5.0 ? 4 : 2;
    }

    const studentGrades = db.grades.filter((g) => g.studentId === student.id);
    for (const rec of studentGrades) {
      const subject = db.subjects.find((s) => s.id === rec.subjectId);
      if (!subject || subject.evaluationType !== 'numeric') continue;
      const orderedNums = subject.criteria
        .map((c) => rec.scores[c.id])
        .filter((v): v is number => typeof v === 'number' && !Number.isNaN(v));
      if (orderedNums.length >= 2) {
        const first = orderedNums[0];
        const latest = orderedNums[orderedNums.length - 1];
        if (first - latest >= 1.5) {
          reasons.push(
            `Môn ${subject.name} giảm ${(first - latest).toFixed(1)} điểm (${first} → ${latest})`,
          );
          score += 2;
        }
      }
    }

    // 2. Repeated negative / urgent daily logs within 14–30 days
    const recentLogs = db.dailyLogs.filter(
      (l) => l.studentId === student.id && isDateInPeriod(l.date, 'month'),
    );
    const openUrgent = recentLogs.filter(
      (l) => l.urgentAction && l.resolutionStatus === 'open',
    );
    const negativeLogs = recentLogs.filter((l) => l.sentiment === 'negative');

    if (openUrgent.length > 0) {
      reasons.push(`Có ${openUrgent.length} cảnh báo AI cần xử lý ngay chưa đóng`);
      score += 4;
    } else if (negativeLogs.length >= 2) {
      reasons.push(`Lặp lại ${negativeLogs.length} ghi nhận cần lưu ý trong tháng`);
      score += 2;
    }

    // 3. Attendance risk (unexcused absences or repeated late arrivals)
    const recentAttendance = attendanceList.filter(
      (a) => a.studentId === student.id && isDateInPeriod(a.date, 'month'),
    );
    const unexcused = recentAttendance.filter((a) => a.status === 'unexcused').length;
    const lateCount = recentAttendance.filter((a) => a.status === 'late').length;

    if (unexcused >= 1) {
      reasons.push(`Nghỉ không phép ${unexcused} buổi trong 30 ngày qua`);
      score += 3;
    }
    if (lateCount >= 2) {
      reasons.push(`Đi học muộn ${lateCount} lần trong tháng`);
      score += 2;
    }

    if (score >= 2 && reasons.length > 0) {
      const cls = db.classes.find((c) => c.id === student.classId);
      const riskLevel: 'high' | 'medium' = score >= 4 ? 'high' : 'medium';
      const recommendedStep =
        riskLevel === 'high'
          ? 'GVCN nên trao đổi trực tiếp với học sinh hôm nay và gọi điện/nhắn tin phối hợp phụ huynh sớm.'
          : 'Theo dõi sát tiến độ bài tập tuần này và gửi lời nhắc nhẹ nhàng tới gia đình cuối tuần.';

      alerts.push({
        student,
        className: cls?.name || '—',
        riskLevel,
        riskScore: score,
        reasons: reasons.slice(0, 3),
        recommendedStep,
        overallAvg,
      });
    }
  }

  return alerts.sort((a, b) => b.riskScore - a.riskScore);
}
