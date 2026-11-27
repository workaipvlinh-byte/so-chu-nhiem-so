import type {
  AppDatabaseState,
  Student,
  Subject,
} from '../types';

export type Circular22Rating = 'Tốt' | 'Khá' | 'Đạt' | 'Chưa đạt' | 'Chưa đủ điểm';

export interface SubjectAnnualSummary {
  subjectId: string;
  subjectName: string;
  evaluationType: Subject['evaluationType'];
  hk1Avg: number | null;
  hk2Avg: number | null;
  annualAvg: number | null;
  qualitative: 'Tốt' | 'Đạt' | 'Chưa đạt' | null;
}

export interface BorderlineHint {
  subjectName: string;
  currentScore: number;
  targetThreshold: number;
  gap: number;
  message: string;
}

export interface StudentAnnualSummaryRow {
  student: Student;
  subjects: SubjectAnnualSummary[];
  hk1Overall: number | null;
  hk2Overall: number | null;
  annualOverall: number | null;
  rating: Circular22Rating;
  borderlineHints: BorderlineHint[];
  positiveLogs: number;
  negativeLogs: number;
  unexcusedAbsences: number;
  lateCount: number;
  suggestedComment: string;
}

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Compute Circular 22/2021/TT-BGDĐT annual academic summary for every active student in a class.
 * Formula for each numeric subject: Cả năm = (HK1 + 2 * HK2) / 3 (or HK1 if HK2 not yet entered).
 */
export function computeClassAnnualSummary(
  db: AppDatabaseState,
  classId: string,
): StudentAnnualSummaryRow[] {
  const students = db.students.filter((s) => s.classId === classId && s.status === 'active');
  const attendanceList = db.attendance || [];

  return students.map((student) => {
    const sGrades = db.grades.filter((g) => g.studentId === student.id && g.classId === classId);
    const sLogs = db.dailyLogs.filter((l) => l.studentId === student.id && l.classId === classId);
    const sAtt = attendanceList.filter((a) => a.studentId === student.id && a.classId === classId);

    const subjectSummaries: SubjectAnnualSummary[] = db.subjects.map((sub) => {
      const hk1 = sGrades.find((g) => g.subjectId === sub.id && g.term === 'HK1');
      const hk2 = sGrades.find((g) => g.subjectId === sub.id && g.term === 'HK2');

      if (sub.evaluationType === 'qualitative') {
        const qual = hk2?.qualitativeResult ?? hk1?.qualitativeResult ?? null;
        return {
          subjectId: sub.id,
          subjectName: sub.name,
          evaluationType: 'qualitative',
          hk1Avg: null,
          hk2Avg: null,
          annualAvg: null,
          qualitative: qual,
        };
      }

      const hk1Avg = hk1?.average ?? null;
      const hk2Avg = hk2?.average ?? null;
      let annualAvg: number | null = null;
      if (hk1Avg !== null && hk2Avg !== null) {
        annualAvg = round1((hk1Avg + hk2Avg * 2) / 3);
      } else if (hk2Avg !== null) {
        annualAvg = round1(hk2Avg);
      } else if (hk1Avg !== null) {
        annualAvg = round1(hk1Avg);
      }

      return {
        subjectId: sub.id,
        subjectName: sub.name,
        evaluationType: 'numeric',
        hk1Avg,
        hk2Avg,
        annualAvg,
        qualitative: null,
      };
    });

    const hk1Nums = subjectSummaries
      .map((s) => s.hk1Avg)
      .filter((v): v is number => v !== null);
    const hk2Nums = subjectSummaries
      .map((s) => s.hk2Avg)
      .filter((v): v is number => v !== null);
    const annualNums = subjectSummaries.filter(
      (s) => s.evaluationType === 'numeric' && s.annualAvg !== null,
    );
    const qualSubjects = subjectSummaries.filter(
      (s) => s.evaluationType === 'qualitative' && s.qualitative !== null,
    );

    const hk1Overall =
      hk1Nums.length > 0 ? round2(hk1Nums.reduce((a, b) => a + b, 0) / hk1Nums.length) : null;
    const hk2Overall =
      hk2Nums.length > 0 ? round2(hk2Nums.reduce((a, b) => a + b, 0) / hk2Nums.length) : null;
    const annualOverall =
      annualNums.length > 0
        ? round2(annualNums.reduce((a, b) => a + (b.annualAvg ?? 0), 0) / annualNums.length)
        : null;

    // Circular 22/2021 rating rules (adapted gracefully for partial subject catalogs)
    let rating: Circular22Rating = 'Chưa đủ điểm';
    if (annualNums.length > 0) {
      const qualUnmet = qualSubjects.filter((s) => s.qualitative === 'Chưa đạt').length;
      const minScore = Math.min(...annualNums.map((s) => s.annualAvg ?? 0));
      const countAtLeast8 = annualNums.filter((s) => (s.annualAvg ?? 0) >= 8.0).length;
      const countAtLeast65 = annualNums.filter((s) => (s.annualAvg ?? 0) >= 6.5).length;
      const countBelow5 = annualNums.filter((s) => (s.annualAvg ?? 0) < 5.0).length;
      const countBelow35 = annualNums.filter((s) => (s.annualAvg ?? 0) < 3.5).length;
      const highThresholdCount = Math.min(6, Math.max(1, Math.ceil(annualNums.length * 0.5)));

      if (qualUnmet === 0 && minScore >= 6.5 && countAtLeast8 >= highThresholdCount) {
        rating = 'Tốt';
      } else if (qualUnmet === 0 && minScore >= 5.0 && countAtLeast65 >= highThresholdCount) {
        rating = 'Khá';
      } else if (qualUnmet <= 1 && countBelow35 === 0 && countBelow5 <= 1) {
        rating = 'Đạt';
      } else {
        rating = 'Chưa đạt';
      }
    }

    // Borderline student hints (within 0.35 pts below 8.0, 6.5, or 5.0)
    const borderlineHints: BorderlineHint[] = [];
    for (const sub of annualNums) {
      const val = sub.annualAvg ?? 0;
      const thresholds = [8.0, 6.5, 5.0];
      for (const t of thresholds) {
        const gap = round1(t - val);
        if (gap > 0 && gap <= 0.35) {
          borderlineHints.push({
            subjectName: sub.subjectName,
            currentScore: val,
            targetThreshold: t,
            gap,
            message: `${sub.subjectName} (${val.toFixed(1)}) thiếu ${gap.toFixed(1)}đ đạt mốc ${t.toFixed(1)}`,
          });
          break;
        }
      }
    }

    const positiveLogs = sLogs.filter((l) => l.sentiment === 'positive').length;
    const negativeLogs = sLogs.filter((l) => l.sentiment === 'negative').length;
    const unexcusedAbsences = sAtt.filter((a) => a.status === 'unexcused').length;
    const lateCount = sAtt.filter((a) => a.status === 'late').length;

    const suggestedComment = generateOfflineReportCardComment({
      student,
      rating,
      annualOverall,
      annualSubjects: annualNums,
      positiveLogs,
      negativeLogs,
      unexcusedAbsences,
      lateCount,
    });

    return {
      student,
      subjects: subjectSummaries,
      hk1Overall,
      hk2Overall,
      annualOverall,
      rating,
      borderlineHints,
      positiveLogs,
      negativeLogs,
      unexcusedAbsences,
      lateCount,
      suggestedComment,
    };
  });
}

function generateOfflineReportCardComment(params: {
  student: Student;
  rating: Circular22Rating;
  annualOverall: number | null;
  annualSubjects: SubjectAnnualSummary[];
  positiveLogs: number;
  negativeLogs: number;
  unexcusedAbsences: number;
  lateCount: number;
}): string {
  const {
    rating,
    annualOverall,
    annualSubjects,
    positiveLogs,
    negativeLogs,
    unexcusedAbsences,
    lateCount,
  } = params;

  const sorted = annualSubjects
    .slice()
    .sort((a, b) => (b.annualAvg ?? 0) - (a.annualAvg ?? 0));
  const bestSub = sorted[0];
  const weakSub = sorted.length > 1 ? sorted[sorted.length - 1] : null;

  const parts: string[] = [];

  // 1. Academic evaluation
  if (rating === 'Tốt') {
    parts.push(
      `Có ý thức học tập rất tốt, nắm chắc kiến thức các môn${
        bestSub && (bestSub.annualAvg ?? 0) >= 8.0 ? `, nổi bật ở môn ${bestSub.subjectName}` : ''
      }.`,
    );
  } else if (rating === 'Khá') {
    parts.push(
      `Học tập chăm chỉ, đạt kết quả khá ổn định${
        bestSub && (bestSub.annualAvg ?? 0) >= 7.5 ? `, có thế mạnh ở môn ${bestSub.subjectName}` : ''
      }.`,
    );
  } else if (rating === 'Đạt') {
    parts.push(
      `Đáp ứng yêu cầu kiến thức cơ bản${
        weakSub && (weakSub.annualAvg ?? 10) < 6.5
          ? `, cần tăng cường ôn luyện thêm môn ${weakSub.subjectName}`
          : ''
      }.`,
    );
  } else if (rating === 'Chưa đạt') {
    parts.push(
      `Cần cố gắng nhiều hơn trong học tập và ôn tập kiến thức nền tảng${
        weakSub ? `, đặc biệt là môn ${weakSub.subjectName}` : ''
      }.`,
    );
  } else if (annualOverall !== null) {
    parts.push(`Đang duy trì quá trình học tập ổn định (ĐTB hiện tại ${annualOverall.toFixed(1)}).`);
  } else {
    parts.push('Tham gia học tập đầy đủ theo tiến độ của lớp.');
  }

  // 2. Conduct & daily logs
  if (positiveLogs >= 2 && negativeLogs === 0) {
    parts.push('Tích cực phát biểu xây dựng bài, lễ phép và hòa đồng với bạn bè.');
  } else if (negativeLogs >= 2) {
    parts.push('Cần chú ý rèn thêm tính tập trung trong giờ học và tự giác hoàn thành bài tập về nhà.');
  } else if (positiveLogs > 0) {
    parts.push('Chấp hành tốt nội quy trường lớp, tích cực tham gia hoạt động tập thể.');
  } else {
    parts.push('Ngoan, chấp hành tốt nội quy lớp học.');
  }

  // 3. Attendance note
  if (unexcusedAbsences > 0) {
    parts.push('Cần khắc phục tình trạng nghỉ học không phép và đi học chuyên cần hơn.');
  } else if (lateCount >= 2) {
    parts.push('Cần chú ý đi học đúng giờ hơn trong thời gian tới.');
  } else {
    parts.push('Đi học chuyên cần, đúng giờ.');
  }

  return parts.join(' ');
}
