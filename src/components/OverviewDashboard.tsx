import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BookOpen,
  Cake,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Plus,
  Trash2,
  TrendingUp,
  Users,
} from 'lucide-react';
import type {
  AppDatabaseState,
  DailyLog,
  NavTabId,
  Student,
  TeacherAccount,
  WorkspaceMode,
} from '../types';
import {
  canResolveUrgentLog,
  canViewSchoolAnalytics,
  getAccessibleClasses,
  getRoleLabel,
} from '../lib/rbac';
import {
  formatDisplayDate,
  formatIsoDate,
  getStudentOverallAverage,
  isDateInPeriod,
} from '../lib/grades';
import { computeEarlyWarnings } from '../lib/earlyWarning';
import {
  getActiveOrNextTimetableSlot,
  getUpcomingBirthdays,
  PERIOD_TIME_WINDOWS,
  type TeacherReminder,
  type TimetableSlot,
} from '../lib/teacherPrefs';

interface OverviewDashboardProps {
  workspaceMode?: WorkspaceMode;
  db: AppDatabaseState;
  currentUser: TeacherAccount;
  timetable?: TimetableSlot[];
  reminders?: TeacherReminder[];
  onNavigate: (tab: NavTabId) => void;
  onJumpToClassView?: (tab: NavTabId, classId: string, logsSubTab?: 'logs' | 'attendance' | 'seating') => void;
  onOpenStudentReport: (studentId: string) => void;
  onOpenStudent360?: (student: Student) => void;
  onOpenTimetable?: () => void;
  onAddReminder?: (text: string) => void;
  onToggleReminder?: (id: string) => void;
  onDeleteReminder?: (id: string) => void;
  onResolveLog: (logId: string, note: string) => void;
}

export const OverviewDashboard: React.FC<OverviewDashboardProps> = ({
  workspaceMode = 'school',
  db,
  currentUser,
  timetable = [],
  reminders = [],
  onNavigate,
  onJumpToClassView,
  onOpenStudentReport,
  onOpenStudent360,
  onOpenTimetable,
  onAddReminder,
  onToggleReminder,
  onDeleteReminder,
  onResolveLog,
}) => {
  const [newReminderText, setNewReminderText] = useState('');
  const isSolo = workspaceMode === 'solo';
  const isBgh = canViewSchoolAnalytics(currentUser);
  const accessibleClasses = useMemo(
    () => getAccessibleClasses(currentUser, db.classes),
    [currentUser, db.classes],
  );
  const accessibleClassIds = useMemo(
    () => new Set(accessibleClasses.map((c) => c.id)),
    [accessibleClasses],
  );

  const scopedStudents = useMemo(
    () => db.students.filter((s) => s.status === 'active' && accessibleClassIds.has(s.classId)),
    [db.students, accessibleClassIds],
  );
  const scopedLogs = useMemo(
    () => db.dailyLogs.filter((l) => accessibleClassIds.has(l.classId)),
    [db.dailyLogs, accessibleClassIds],
  );
  const activeStudentIds = useMemo(
    () => new Set(scopedStudents.map((s) => s.id)),
    [scopedStudents],
  );

  const scopedGrades = useMemo(
    () =>
      db.grades.filter(
        (g) =>
          accessibleClassIds.has(g.classId) &&
          activeStudentIds.has(g.studentId) &&
          g.average !== null,
      ),
    [db.grades, accessibleClassIds, activeStudentIds],
  );

  const overallAverage = useMemo(() => {
    const studentAvgs = scopedStudents
      .map((s) => getStudentOverallAverage(s.id, scopedGrades, undefined, db.subjects))
      .filter((v): v is number => v !== null);
    if (studentAvgs.length === 0) return null;
    const sum = studentAvgs.reduce((acc, v) => acc + v, 0);
    return Math.round((sum / studentAvgs.length) * 100) / 100;
  }, [scopedStudents, scopedGrades, db.subjects]);

  const monthLogs = useMemo(
    () => scopedLogs.filter((l) => isDateInPeriod(l.date, 'month')),
    [scopedLogs],
  );
  const positiveCount = monthLogs.filter((l) => l.sentiment === 'positive').length;
  const positiveRatio =
    monthLogs.length > 0 ? Math.round((positiveCount / monthLogs.length) * 100) : 0;

  const urgentOpenLogs = useMemo(
    () =>
      scopedLogs
        .filter((l) => l.urgentAction && l.resolutionStatus === 'open')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    [scopedLogs],
  );

  const earlyWarnings = useMemo(
    () => computeEarlyWarnings(db, accessibleClassIds),
    [db, accessibleClassIds],
  );

  // Grade-level academic averages (for BGH) or Subject averages (for GVCN/GVBM)
  const academicChartBars = useMemo(() => {
    if (isBgh) {
      return db.gradeLevels
        .slice()
        .sort((a, b) => a.order - b.order)
        .map((gl) => {
          const glClassIds = new Set(db.classes.filter((c) => c.gradeLevelId === gl.id).map((c) => c.id));
          const glStudents = db.students.filter((s) => glClassIds.has(s.classId) && s.status === 'active');
          const glAvgs = glStudents
            .map((s) => getStudentOverallAverage(s.id, db.grades, undefined, db.subjects))
            .filter((v): v is number => v !== null);
          const avg =
            glAvgs.length > 0
              ? Math.round((glAvgs.reduce((s, v) => s + v, 0) / glAvgs.length) * 100) / 100
              : 0;
          return { id: gl.id, label: gl.name, sub: `${glStudents.length} HS`, value: avg };
        });
    }
    return db.subjects
      .filter((s) => s.evaluationType === 'numeric')
      .map((sub) => {
        const subGrades = scopedGrades.filter((g) => g.subjectId === sub.id);
        const subStudentIds = Array.from(new Set(subGrades.map((g) => g.studentId)));
        const annuals = subStudentIds
          .map((sid) => getStudentOverallAverage(sid, subGrades, undefined, [sub]))
          .filter((v): v is number => v !== null);
        const avg =
          annuals.length > 0
            ? Math.round((annuals.reduce((s, v) => s + v, 0) / annuals.length) * 100) / 100
            : 0;
        return { id: sub.id, label: sub.name, sub: `${annuals.length} HS`, value: avg };
      });
  }, [isBgh, db.gradeLevels, db.classes, db.grades, db.students, db.subjects, scopedGrades]);

  // Class summary table
  const classSummaryRows = useMemo(() => {
    return accessibleClasses.map((cls) => {
      const clsStudents = db.students.filter((s) => s.classId === cls.id && s.status === 'active');
      const clsStudentIds = new Set(clsStudents.map((s) => s.id));
      const clsGrades = db.grades.filter(
        (g) => g.classId === cls.id && clsStudentIds.has(g.studentId) && g.average !== null,
      );
      const clsLogs = db.dailyLogs.filter(
        (l) => l.classId === cls.id && clsStudentIds.has(l.studentId) && isDateInPeriod(l.date, 'month'),
      );
      const stuAvgs = clsStudents
        .map((s) => getStudentOverallAverage(s.id, clsGrades, undefined, db.subjects))
        .filter((v): v is number => v !== null);
      const avg =
        stuAvgs.length > 0
          ? Math.round((stuAvgs.reduce((s, v) => s + v, 0) / stuAvgs.length) * 100) / 100
          : null;
      const pos = clsLogs.filter((l) => l.sentiment === 'positive').length;
      const neg = clsLogs.filter((l) => l.sentiment === 'negative').length;
      const urgent = clsLogs.filter((l) => l.urgentAction && l.resolutionStatus === 'open').length;
      const homeroomTeacher = db.teachers.find((t) => t.id === cls.homeroomTeacherId);
      const gradeLevel = db.gradeLevels.find((gl) => gl.id === cls.gradeLevelId);
      return {
        cls,
        gradeLevelName: gradeLevel?.name || '—',
        homeroomName: homeroomTeacher?.fullName || 'Chưa phân công',
        studentCount: clsStudents.length,
        avg,
        pos,
        neg,
        urgent,
      };
    });
  }, [accessibleClasses, db.students, db.grades, db.subjects, db.dailyLogs, db.teachers, db.gradeLevels]);

  // Top commended students in accessible scope
  const topStudents = useMemo(() => {
    return scopedStudents
      .map((student) => {
        const avg = getStudentOverallAverage(student.id, scopedGrades, undefined, db.subjects);
        const posLogs = scopedLogs.filter((l) => l.studentId === student.id && l.sentiment === 'positive').length;
        const cls = db.classes.find((c) => c.id === student.classId);
        return { student, className: cls?.name || '—', avg, posLogs };
      })
      .sort((a, b) => (b.avg ?? 0) + b.posLogs * 0.4 - ((a.avg ?? 0) + a.posLogs * 0.4))
      .slice(0, 5);
  }, [scopedStudents, scopedGrades, db.subjects, scopedLogs, db.classes]);

  const primaryColor = db.schoolConfig.primaryColor || '#3730A3';

  // Today's Action Hub computed insights
  const todayIso = formatIsoDate(new Date());
  const unmarkedAttendanceClasses = useMemo(() => {
    const attendanceToday = new Set(
      (db.attendance || []).filter((a) => a.date === todayIso).map((a) => a.classId),
    );
    return accessibleClasses.filter((c) => {
      const hasStudents = db.students.some((s) => s.classId === c.id && s.status === 'active');
      return hasStudents && !attendanceToday.has(c.id);
    });
  }, [accessibleClasses, db.attendance, db.students, todayIso]);

  const missingGradesSummary = useMemo(() => {
    const items: { classId: string; className: string; subjectName: string; missingCount: number }[] = [];
    const terms: ('HK1' | 'HK2')[] = ['HK2', 'HK1'];
    for (const cls of accessibleClasses) {
      const stuIds = db.students
        .filter((s) => s.classId === cls.id && s.status === 'active')
        .map((s) => s.id);
      if (stuIds.length === 0) continue;
      for (const sub of db.subjects) {
        if (sub.evaluationType !== 'numeric') continue;
        for (const term of terms) {
          const termGrades = db.grades.filter(
            (g) =>
              g.classId === cls.id &&
              g.subjectId === sub.id &&
              g.term === term &&
              g.average !== null,
          );
          if (termGrades.length === 0) continue;
          const gradedStuIds = new Set(termGrades.map((g) => g.studentId));
          const missing = stuIds.filter((id) => !gradedStuIds.has(id)).length;
          if (missing > 0) {
            items.push({
              classId: cls.id,
              className: cls.name,
              subjectName: `${sub.name} (${term})`,
              missingCount: missing,
            });
          }
          break; // Report the latest active term with missing scores for this subject
        }
      }
    }
    return items.slice(0, 4);
  }, [accessibleClasses, db.students, db.subjects, db.grades]);

  const upcomingBirthdays = useMemo(
    () => getUpcomingBirthdays(scopedStudents, 7),
    [scopedStudents],
  );

  const activeScheduleSlot = useMemo(() => {
    const validSlots = timetable.filter((s) => accessibleClassIds.has(s.classId));
    return getActiveOrNextTimetableSlot(validSlots);
  }, [timetable, accessibleClassIds]);

  const getStudentName = (id: string) =>
    db.students.find((s) => s.id === id)?.fullName || 'Học sinh';
  const getClassName = (id: string) =>
    db.classes.find((c) => c.id === id)?.name || '—';

  return (
    <div className="space-y-6">
      {/* Contextual Greeting Strip */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-2 border-b border-stone-200/80 dark:border-slate-800">
        <div>
          <p className="text-xs font-medium text-stone-500 dark:text-slate-400">
            {isSolo
              ? `Mô hình Giáo viên cá nhân (Dữ liệu riêng) · ${db.schoolConfig.schoolName} · Năm học ${db.schoolConfig.academicYear}`
              : `${getRoleLabel(currentUser.role)} · ${db.schoolConfig.schoolName} · Năm học ${db.schoolConfig.academicYear}`}
          </p>
          <h2 className="font-display text-xl sm:text-2xl font-bold text-stone-900 dark:text-white mt-1 text-balance">
            {isSolo
              ? `Xin chào ${currentUser.fullName}, tổng quan các lớp bạn quản lý`
              : isBgh
                ? 'Bảng điều khiển phân tích Ban Giám Hiệu'
                : `Chào ${currentUser.fullName}, tổng quan lớp phụ trách`}
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenTimetable && (
            <button
              type="button"
              onClick={onOpenTimetable}
              className="min-h-[40px] px-3.5 py-2 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>Thời khóa biểu</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Tổng hợp tuần / tháng
          </button>
          <button
            type="button"
            onClick={() => onNavigate('grades')}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Mở sổ điểm
          </button>
        </div>
      </div>

      {/* 4-Column Flat KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-stone-500 dark:text-slate-400">
            <span className="text-xs font-medium">
              {isSolo ? 'Học sinh bạn quản lý' : isBgh ? 'Học sinh toàn trường' : 'Học sinh phụ trách'}
            </span>
            <Users className="w-4 h-4" />
          </div>
          <p className="mt-3 font-mono-num text-2xl sm:text-3xl font-bold text-stone-900 dark:text-white">
            {scopedStudents.length}
          </p>
          <p className="mt-1 text-xs text-stone-500 dark:text-slate-400">
            {accessibleClasses.length} lớp · {db.gradeLevels.length} khối học
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-stone-500 dark:text-slate-400">
            <span className="text-xs font-medium">Điểm trung bình chung</span>
            <BookOpen className="w-4 h-4" />
          </div>
          <p
            className="mt-3 font-mono-num text-2xl sm:text-3xl font-bold"
            style={{ color: primaryColor }}
          >
            {overallAverage !== null ? overallAverage.toFixed(2) : '—'}
          </p>
          <p className="mt-1 text-xs text-stone-500 dark:text-slate-400">
            Từ {scopedGrades.length} bản ghi điểm môn học
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-stone-500 dark:text-slate-400">
            <span className="text-xs font-medium">Ghi nhận tích cực (30 ngày)</span>
            <TrendingUp className="w-4 h-4 text-emerald-700 dark:text-emerald-400" />
          </div>
          <p className="mt-3 font-mono-num text-2xl sm:text-3xl font-bold text-emerald-700 dark:text-emerald-400">
            {positiveRatio}%
          </p>
          <p className="mt-1 text-xs text-stone-500 dark:text-slate-400">
            {positiveCount}/{monthLogs.length} lượt ghi nhận tháng này
          </p>
        </div>

        <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
          <div className="flex items-center justify-between text-stone-500 dark:text-slate-400">
            <span className="text-xs font-medium">Cần xử lý ngay</span>
            <AlertTriangle
              className={`w-4 h-4 ${
                urgentOpenLogs.length > 0
                  ? 'text-red-700 dark:text-red-400'
                  : 'text-stone-400 dark:text-slate-500'
              }`}
            />
          </div>
          <p
            className={`mt-3 font-mono-num text-2xl sm:text-3xl font-bold ${
              urgentOpenLogs.length > 0
                ? 'text-red-700 dark:text-red-400'
                : 'text-stone-900 dark:text-white'
            }`}
          >
            {urgentOpenLogs.length}
          </p>
          <p className="mt-1 text-xs text-stone-500 dark:text-slate-400">
            {urgentOpenLogs.length > 0 ? 'AI đánh dấu ưu tiên cao' : 'Chưa có sự vụ tồn đọng'}
          </p>
        </div>
      </div>

      {/* Live Timetable Smart Banner (when current or next period is configured today) */}
      {activeScheduleSlot && (
        <section className="rounded-2xl border border-indigo-200/90 dark:border-indigo-900/60 bg-indigo-50/50 dark:bg-indigo-950/25 px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0">
            <Clock className="w-5 h-5 shrink-0 mt-0.5" style={{ color: primaryColor }} />
            <div className="min-w-0">
              <p className="text-xs font-medium text-stone-600 dark:text-slate-300">
                {activeScheduleSlot.status === 'now' ? 'Đang đến giờ lên lớp' : 'Tiết dạy sắp tới hôm nay'} ·{' '}
                {PERIOD_TIME_WINDOWS.find((w) => w.period === activeScheduleSlot.slot.period)?.label ||
                  `Tiết ${activeScheduleSlot.slot.period}`}
              </p>
              <p className="font-display text-sm sm:text-base font-bold text-stone-950 dark:text-white mt-0.5">
                Lớp {getClassName(activeScheduleSlot.slot.classId)} — {activeScheduleSlot.slot.subjectName}
                {activeScheduleSlot.slot.note ? ` · ${activeScheduleSlot.slot.note}` : ''}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() =>
                onJumpToClassView
                  ? onJumpToClassView('logs', activeScheduleSlot.slot.classId, 'attendance')
                  : onNavigate('logs')
              }
              className="min-h-[38px] px-3.5 rounded-xl text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
              style={{ backgroundColor: primaryColor }}
            >
              Điểm danh ngay
            </button>
            <button
              type="button"
              onClick={() =>
                onJumpToClassView
                  ? onJumpToClassView('logs', activeScheduleSlot.slot.classId, 'seating')
                  : onNavigate('logs')
              }
              className="min-h-[38px] px-3.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-stone-800 dark:text-slate-100 whitespace-nowrap cursor-pointer"
            >
              Sơ đồ chỗ ngồi
            </button>
            <button
              type="button"
              onClick={() =>
                onJumpToClassView
                  ? onJumpToClassView('grades', activeScheduleSlot.slot.classId)
                  : onNavigate('grades')
              }
              className="min-h-[38px] px-3.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-stone-800 dark:text-slate-100 whitespace-nowrap cursor-pointer"
            >
              Mở sổ điểm
            </button>
          </div>
        </section>
      )}

      {/* Today's Action Hub: Unmarked Attendance + Missing Grades + Birthdays + Personal Reminders */}
      <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-stone-200/80 dark:border-slate-800">
          <div>
            <h3 className="font-display text-base font-bold text-stone-900 dark:text-white">
              Việc cần làm hôm nay
            </h3>
            <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
              Tự động nhắc lớp chưa điểm danh, cột điểm còn sót, sinh nhật học sinh và ghi chú cá nhân
            </p>
          </div>
          <span className="font-mono-num text-xs text-stone-500 dark:text-slate-400">
            {formatDisplayDate(todayIso)}
          </span>
        </div>

        <div className="mt-4 grid lg:grid-cols-12 gap-5">
          {/* Left: Automatic School Checklist (Attendance + Missing Grades + Birthdays) */}
          <div className="lg:col-span-7 space-y-4">
            {/* Unmarked Attendance */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-stone-800 dark:text-slate-200 flex items-center gap-1.5">
                  <CalendarCheck className="w-3.5 h-3.5 text-stone-500" />
                  <span>Điểm danh hôm nay</span>
                </span>
                <span className="text-stone-500 dark:text-slate-400">
                  {unmarkedAttendanceClasses.length === 0
                    ? 'Đã hoàn tất tất cả lớp'
                    : `Còn ${unmarkedAttendanceClasses.length} lớp chưa chấm`}
                </span>
              </div>
              {unmarkedAttendanceClasses.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {unmarkedAttendanceClasses.map((cls) => (
                    <button
                      key={cls.id}
                      type="button"
                      onClick={() =>
                        onJumpToClassView
                          ? onJumpToClassView('logs', cls.id, 'attendance')
                          : onNavigate('logs')
                      }
                      className="min-h-[36px] px-3 rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/70 dark:bg-amber-950/30 text-xs font-medium text-amber-900 dark:text-amber-200 hover:bg-amber-100/80 transition-colors cursor-pointer"
                    >
                      Chấm điểm danh Lớp {cls.name} →
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Missing Grades */}
            {missingGradesSummary.length > 0 && (
              <div className="space-y-2 pt-3 border-t border-stone-100 dark:border-slate-800">
                <p className="text-xs font-semibold text-stone-800 dark:text-slate-200">
                  Sổ điểm còn học sinh thiếu điểm
                </p>
                <div className="flex flex-wrap gap-2">
                  {missingGradesSummary.map((item) => (
                    <button
                      key={`${item.classId}_${item.subjectName}`}
                      type="button"
                      onClick={() =>
                        onJumpToClassView
                          ? onJumpToClassView('grades', item.classId)
                          : onNavigate('grades')
                      }
                      className="min-h-[34px] px-3 rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-800/70 text-xs text-stone-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Lớp {item.className} · {item.subjectName} (thiếu {item.missingCount} HS)
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Upcoming Birthdays */}
            <div className="space-y-2 pt-3 border-t border-stone-100 dark:border-slate-800">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-stone-800 dark:text-slate-200 flex items-center gap-1.5">
                  <Cake className="w-3.5 h-3.5 text-stone-500" />
                  <span>Sinh nhật học sinh trong 7 ngày tới</span>
                </span>
                <span className="font-mono-num text-stone-500 dark:text-slate-400">
                  {upcomingBirthdays.length} em
                </span>
              </div>
              {upcomingBirthdays.length === 0 ? (
                <p className="text-xs text-stone-500 dark:text-slate-400">
                  Không có học sinh nào sinh nhật trong tuần này.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {upcomingBirthdays.map(({ student, daysUntil, displayDate }) => (
                    <button
                      key={student.id}
                      type="button"
                      onClick={() =>
                        onOpenStudent360 ? onOpenStudent360(student) : onOpenStudentReport(student.id)
                      }
                      className="min-h-[36px] px-3 rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/25 text-xs text-emerald-900 dark:text-emerald-200 hover:bg-emerald-100/70 cursor-pointer"
                    >
                      <strong>{student.fullName}</strong> (Lớp {getClassName(student.classId)}) ·{' '}
                      {daysUntil === 0 ? 'Hôm nay!' : `${displayDate} (còn ${daysUntil} ngày)`}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Right: Teacher Personal Reminders */}
          <div className="lg:col-span-5 lg:border-l lg:border-stone-200/80 dark:lg:border-slate-800 lg:pl-5 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-stone-800 dark:text-slate-200">
                Ghi chú nhắc việc cá nhân
              </p>
              <span className="font-mono-num text-[11px] text-stone-500 dark:text-slate-400">
                {reminders.filter((r) => !r.done).length} việc chờ
              </span>
            </div>

            {onAddReminder && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newReminderText.trim()) return;
                  onAddReminder(newReminderText.trim());
                  setNewReminderText('');
                }}
                className="flex gap-2"
              >
                <input
                  type="text"
                  value={newReminderText}
                  onChange={(e) => setNewReminderText(e.target.value)}
                  placeholder="VD: Thứ 6 kiểm tra 15p lớp 8C2..."
                  className="flex-1 min-h-[38px] px-3 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-stone-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                />
                <button
                  type="submit"
                  disabled={!newReminderText.trim()}
                  className="min-h-[38px] px-3 rounded-xl text-xs font-semibold text-white flex items-center gap-1 whitespace-nowrap cursor-pointer disabled:opacity-40"
                  style={{ backgroundColor: primaryColor }}
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Thêm</span>
                </button>
              </form>
            )}

            {reminders.length === 0 ? (
              <p className="text-xs text-stone-500 dark:text-slate-400">
                Chưa có nhắc việc nào. Thêm lịch kiểm tra, lịch thu hồ sơ hoặc việc cần dặn lớp tại đây.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-40 overflow-y-auto">
                {reminders.map((rem) => (
                  <div
                    key={rem.id}
                    className="flex items-center justify-between gap-2 py-1.5 px-2.5 rounded-lg hover:bg-stone-50 dark:hover:bg-slate-800/50 text-xs"
                  >
                    <label className="flex items-center gap-2 min-w-0 cursor-pointer flex-1">
                      <input
                        type="checkbox"
                        checked={rem.done}
                        onChange={() => onToggleReminder?.(rem.id)}
                        className="rounded border-stone-300 text-indigo-600 focus:ring-indigo-500 shrink-0"
                      />
                      <span
                        className={`truncate ${
                          rem.done
                            ? 'line-through text-stone-400 dark:text-slate-500'
                            : 'text-stone-800 dark:text-slate-200'
                        }`}
                      >
                        {rem.text}
                      </span>
                    </label>
                    {onDeleteReminder && (
                      <button
                        type="button"
                        onClick={() => onDeleteReminder(rem.id)}
                        aria-label="Xóa ghi chú"
                        className="p-1 text-stone-400 hover:text-red-600 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Main Analytics Split: Left Chart + Right Urgent Action Queue */}
      <div className="grid lg:grid-cols-12 gap-6">
        {/* Academic Comparison Bar Chart (SVG) */}
        <section className="lg:col-span-7 rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="font-display text-base font-bold text-stone-900 dark:text-white">
                {isBgh
                  ? 'So sánh điểm trung bình theo từng Khối'
                  : 'Điểm trung bình các môn trong phạm vi phụ trách'}
              </h3>
              <p className="text-xs text-stone-500 dark:text-slate-400 mt-1">
                Thang điểm 10 chuẩn hóa · Cập nhật tự động khi giáo viên nhập điểm
              </p>
            </div>
            <span className="font-mono-num text-xs text-stone-500 dark:text-slate-400 whitespace-nowrap">
              Thang 0 – 10
            </span>
          </div>

          <div className="mt-6 space-y-4">
            {academicChartBars.length === 0 ? (
              <p className="text-sm text-stone-500 dark:text-slate-400 py-8 text-center">
                Chưa có dữ liệu điểm số để vẽ biểu đồ.
              </p>
            ) : (
              academicChartBars.map((bar) => {
                const widthPct = Math.max(4, Math.min(100, (bar.value / 10) * 100));
                return (
                  <div key={bar.id} className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-semibold text-stone-800 dark:text-slate-100 truncate">
                          {bar.label}
                        </span>
                        <span className="text-stone-400 dark:text-slate-500" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-stone-500 dark:text-slate-400">{bar.sub}</span>
                      </div>
                      <span className="font-mono-num font-semibold text-stone-900 dark:text-white shrink-0">
                        {bar.value > 0 ? bar.value.toFixed(2) : '—'}
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-stone-100 dark:bg-slate-800 overflow-hidden">
                      <div
                        className="h-full rounded-full transition-all duration-300"
                        style={{
                          width: `${bar.value > 0 ? widthPct : 0}%`,
                          backgroundColor: primaryColor,
                        }}
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Behavioral Distribution Strip */}
          <div className="mt-6 pt-5 border-t border-stone-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4 text-xs">
            <div className="flex items-center gap-4 text-stone-600 dark:text-slate-300">
              <span>
                Tích cực:{' '}
                <strong className="font-mono-num text-emerald-700 dark:text-emerald-400">
                  {monthLogs.filter((l) => l.sentiment === 'positive').length}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Cần lưu ý:{' '}
                <strong className="font-mono-num text-amber-700 dark:text-amber-400">
                  {monthLogs.filter((l) => l.sentiment === 'negative').length}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                Trung tính:{' '}
                <strong className="font-mono-num text-stone-700 dark:text-slate-200">
                  {monthLogs.filter((l) => l.sentiment === 'neutral').length}
                </strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('logs')}
              className="font-medium hover:underline flex items-center gap-1 cursor-pointer"
              style={{ color: primaryColor }}
            >
              <span>Xem toàn bộ nhật ký</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </section>

        {/* Urgent Action Queue */}
        <section className="lg:col-span-5 rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 flex flex-col">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="font-display text-base font-bold text-stone-900 dark:text-white">
                Sự vụ cần ưu tiên xử lý
              </h3>
              <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
                AI phát hiện dấu hiệu cần phối hợp sớm
              </p>
            </div>
            <span className="font-mono-num text-xs font-semibold text-red-700 dark:text-red-400">
              {urgentOpenLogs.length} mở
            </span>
          </div>

          <div className="mt-4 flex-1 space-y-3">
            {urgentOpenLogs.length === 0 ? (
              <div className="py-10 text-center space-y-2">
                <CheckCircle2 className="w-8 h-8 text-emerald-600 dark:text-emerald-400 mx-auto" />
                <p className="text-sm font-medium text-stone-800 dark:text-slate-200">
                  Không có cảnh báo khẩn tồn đọng
                </p>
                <p className="text-xs text-stone-500 dark:text-slate-400">
                  Các ghi nhận cần lưu ý đều đã được giáo viên tiếp nhận và xử lý.
                </p>
              </div>
            ) : (
              urgentOpenLogs.slice(0, 4).map((log: DailyLog) => {
                const canResolve = canResolveUrgentLog(currentUser, log.classId);
                return (
                  <div
                    key={log.id}
                    className="rounded-xl border border-red-200/90 dark:border-red-900/50 bg-red-50/40 dark:bg-red-950/20 p-4 space-y-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-stone-900 dark:text-white">
                        {getStudentName(log.studentId)} · Lớp {getClassName(log.classId)}
                      </span>
                      <span className="font-mono-num text-red-700 dark:text-red-400 font-semibold whitespace-nowrap">
                        Xử lý ngay
                      </span>
                    </div>
                    <p className="text-xs text-stone-700 dark:text-slate-300 leading-relaxed">
                      {log.content}
                    </p>
                    <p className="text-xs text-stone-500 dark:text-slate-400">
                      Gợi ý AI: {log.suggestedAction}
                    </p>
                    <div className="pt-1 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-stone-500 dark:text-slate-400">
                        {formatDisplayDate(log.date)} · {log.subjectName}
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onOpenStudentReport(log.studentId)}
                          className="text-xs font-medium text-stone-700 dark:text-slate-200 hover:underline cursor-pointer"
                        >
                          Nhắn phụ huynh
                        </button>
                        {canResolve && (
                          <button
                            type="button"
                            onClick={() =>
                              onResolveLog(log.id, 'Đã trao đổi trực tiếp và ghi nhận hướng hỗ trợ.')
                            }
                            className="min-h-[32px] px-2.5 py-1 rounded-lg bg-stone-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-medium hover:opacity-90 cursor-pointer flex items-center gap-1"
                          >
                            <ClipboardCheck className="w-3.5 h-3.5" />
                            <span>Đã xử lý</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Early Warning Radar (Feature 3) */}
      <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-stone-200/80 dark:border-slate-800">
          <div>
            <h3 className="font-display text-base font-bold text-stone-900 dark:text-white">
              Cảnh báo sớm học sinh có dấu hiệu sa sút (Early Warning Radar)
            </h3>
            <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
              Tự động rà soát xu hướng giảm điểm kiểm tra, lặp lại vi phạm rèn luyện và chuyên cần suy giảm trong 30 ngày gần nhất
            </p>
          </div>
          <span className="font-mono-num text-xs font-semibold text-amber-700 dark:text-amber-400">
            {earlyWarnings.length} học sinh cần lưu tâm
          </span>
        </div>

        {earlyWarnings.length === 0 ? (
          <p className="text-sm text-stone-500 dark:text-slate-400 py-4">
            Chưa phát hiện học sinh nào có chuỗi tín hiệu sa sút học tập hoặc chuyên cần bất thường.
          </p>
        ) : (
          <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {earlyWarnings.slice(0, 6).map((alert) => (
              <div
                key={alert.student.id}
                className={`rounded-xl border p-4 flex flex-col justify-between gap-3 ${
                  alert.riskLevel === 'high'
                    ? 'border-red-200 dark:border-red-900/60 bg-red-50/35 dark:bg-red-950/20'
                    : 'border-amber-200 dark:border-amber-900/50 bg-amber-50/35 dark:bg-amber-950/15'
                }`}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-sm text-stone-900 dark:text-white truncate">
                      {alert.student.fullName} · {alert.className}
                    </span>
                    <span
                      className={`font-semibold whitespace-nowrap shrink-0 ${
                        alert.riskLevel === 'high'
                          ? 'text-red-700 dark:text-red-400'
                          : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {alert.riskLevel === 'high' ? 'Rủi ro cao' : 'Cần theo dõi'}
                    </span>
                  </div>
                  <ul className="space-y-1 text-xs text-stone-700 dark:text-slate-300 list-disc pl-4">
                    {alert.reasons.map((r, idx) => (
                      <li key={idx}>{r}</li>
                    ))}
                  </ul>
                  <p className="text-[11px] text-stone-500 dark:text-slate-400 leading-relaxed">
                    Gợi ý: {alert.recommendedStep}
                  </p>
                </div>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-stone-200/70 dark:border-slate-800 text-xs">
                  <span className="font-mono-num text-stone-500 dark:text-slate-400">
                    ĐTB: {alert.overallAvg !== null ? alert.overallAvg.toFixed(2) : '—'}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenStudentReport(alert.student.id)}
                    className="font-semibold hover:underline cursor-pointer"
                    style={{ color: primaryColor }}
                  >
                    Mở hồ sơ &amp; Nhắn PH
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Bottom Split: Class Comparison Table + Top Students */}
      <div className="grid lg:grid-cols-12 gap-6">
        <section className="lg:col-span-8 rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 sm:px-6 py-4 border-b border-stone-200/80 dark:border-slate-800 flex items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-stone-900 dark:text-white">
                Tổng hợp chất lượng theo lớp học
              </h3>
              <p className="text-xs text-stone-500 dark:text-slate-400">
                Học lực trung bình và tình hình nề nếp 30 ngày gần nhất
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('classes')}
              className="text-xs font-medium hover:underline whitespace-nowrap shrink-0 cursor-pointer"
              style={{ color: primaryColor }}
            >
              Quản lý lớp
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-stone-200/80 dark:border-slate-800 text-xs font-medium text-stone-500 dark:text-slate-400">
                  <th className="px-5 py-3">Lớp / Khối</th>
                  <th className="px-4 py-3">GV Chủ nhiệm</th>
                  <th className="px-4 py-3 text-right">Sĩ số</th>
                  <th className="px-4 py-3 text-right">ĐTB</th>
                  <th className="px-4 py-3 text-right">Tích cực</th>
                  <th className="px-5 py-3 text-right">Lưu ý</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-slate-800/80">
                {classSummaryRows.map((row) => (
                  <tr
                    key={row.cls.id}
                    className="hover:bg-stone-50/70 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="px-5 py-3">
                      <span className="font-semibold text-stone-900 dark:text-white">
                        {row.cls.name}
                      </span>
                      <span className="text-xs text-stone-500 dark:text-slate-400 ml-2">
                        {row.gradeLevelName}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-stone-600 dark:text-slate-300 text-xs sm:text-sm">
                      {row.homeroomName}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num text-stone-700 dark:text-slate-300">
                      {row.studentCount}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num font-semibold text-stone-900 dark:text-white">
                      {row.avg !== null ? row.avg.toFixed(2) : '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num text-emerald-700 dark:text-emerald-400">
                      +{row.pos}
                    </td>
                    <td className="px-5 py-3 text-right font-mono-num text-amber-700 dark:text-amber-400">
                      {row.neg}
                      {row.urgent > 0 && (
                        <span className="text-red-700 dark:text-red-400 ml-1.5 font-semibold">
                          ({row.urgent} khẩn)
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <section className="lg:col-span-4 rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
          <h3 className="font-display text-base font-bold text-stone-900 dark:text-white">
            Học sinh tiêu biểu
          </h3>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
            Kết hợp học lực và lượt khen ngợi tích cực
          </p>
          <div className="mt-4 divide-y divide-stone-100 dark:divide-slate-800">
            {topStudents.map((item, idx) => (
              <button
                key={item.student.id}
                type="button"
                onClick={() => onOpenStudentReport(item.student.id)}
                className="w-full py-3 flex items-center justify-between gap-3 text-left hover:opacity-80 transition-opacity cursor-pointer"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-stone-900 dark:text-white truncate">
                    {idx + 1}. {item.student.fullName}
                  </p>
                  <p className="text-xs text-stone-500 dark:text-slate-400">
                    Lớp {item.className} · {item.posLogs} khen ngợi
                  </p>
                </div>
                <span
                  className="font-mono-num text-sm font-bold shrink-0"
                  style={{ color: primaryColor }}
                >
                  {item.avg !== null ? item.avg.toFixed(2) : '—'}
                </span>
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
};
