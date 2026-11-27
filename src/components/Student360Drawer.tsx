import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Calendar,
  Check,
  ClipboardList,
  Copy,
  FileText,
  Phone,
  Send,
  X,
} from 'lucide-react';
import type {
  AppDatabaseState,
  DailyLog,
  Student,
  TeacherAccount,
} from '../types';
import {
  formatDisplayDate,
  formatIsoDate,
  getAcademicTierLabel,
  getStudentOverallAverage,
  isDateInPeriod,
} from '../lib/grades';
import { generateId } from '../lib/crypto';
import type { QuickLogPreset } from '../lib/teacherPrefs';

interface Student360DrawerProps {
  student: Student | null;
  db: AppDatabaseState;
  currentUser: TeacherAccount;
  quickPresets: QuickLogPreset[];
  onClose: () => void;
  onAddLog: (log: DailyLog) => void;
  onOpenStudentReport: (studentId: string) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

type DrawerTab = 'grades' | 'logs' | 'attendance';

export const Student360Drawer: React.FC<Student360DrawerProps> = ({
  student,
  db,
  currentUser,
  quickPresets,
  onClose,
  onAddLog,
  onOpenStudentReport,
  onNotify,
}) => {
  const [tab, setTab] = useState<DrawerTab>('grades');
  const [quickNote, setQuickNote] = useState('');
  const [copiedPhone, setCopiedPhone] = useState(false);

  const classroom = useMemo(
    () => (student ? db.classes.find((c) => c.id === student.classId) : undefined),
    [student, db.classes],
  );

  const studentGrades = useMemo(
    () => (student ? db.grades.filter((g) => g.studentId === student.id) : []),
    [student, db.grades],
  );

  const studentLogs = useMemo(
    () =>
      student
        ? db.dailyLogs
            .filter((l) => l.studentId === student.id)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        : [],
    [student, db.dailyLogs],
  );

  const studentAttendance = useMemo(
    () =>
      student
        ? (db.attendance || [])
            .filter((a) => a.studentId === student.id)
            .sort((a, b) => b.date.localeCompare(a.date))
        : [],
    [student, db.attendance],
  );

  const studentMessages = useMemo(
    () =>
      student
        ? db.parentMessages
            .filter((m) => m.studentId === student.id)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        : [],
    [student, db.parentMessages],
  );

  if (!student) return null;

  const primaryColor = db.schoolConfig.primaryColor || '#3730A3';
  const overallAvg = getStudentOverallAverage(student.id, db.grades, undefined, db.subjects);
  const posCount = studentLogs.filter((l) => l.sentiment === 'positive').length;
  const negCount = studentLogs.filter((l) => l.sentiment === 'negative').length;
  const monthAtt = studentAttendance.filter((a) => isDateInPeriod(a.date, 'month'));
  const unexcusedCount = monthAtt.filter((a) => a.status === 'unexcused').length;
  const lateCount = monthAtt.filter((a) => a.status === 'late').length;

  const handleCopyPhone = async () => {
    if (!student.parentPhone) return;
    try {
      await navigator.clipboard.writeText(student.parentPhone);
      setCopiedPhone(true);
      onNotify('success', `Đã sao chép số điện thoại ${student.parentPhone}.`);
      setTimeout(() => setCopiedPhone(false), 2000);
    } catch {
      onNotify('warning', 'Không thể sao chép tự động — bạn hãy bôi đen số điện thoại.');
    }
  };

  const handleOneTapPreset = (preset: QuickLogPreset) => {
    const text = preset.template.replace(/\{name\}/g, student.fullName);
    const log: DailyLog = {
      id: generateId('log'),
      studentId: student.id,
      classId: student.classId,
      teacherId: currentUser.id,
      teacherName: currentUser.fullName,
      subjectName: db.subjects[0]?.name || 'Sinh hoạt lớp',
      date: formatIsoDate(new Date()),
      createdAt: new Date().toISOString(),
      content: text,
      aiStatus: 'analyzed',
      sentiment: preset.sentiment,
      urgentAction: Boolean(preset.urgentAction),
      urgencyReason: preset.urgentAction ? 'Đánh dấu ưu tiên từ thẻ ghi nhận nhanh.' : '',
      category: preset.category,
      suggestedAction:
        preset.sentiment === 'positive'
          ? 'Khen ngợi trước lớp và chia sẻ niềm vui với phụ huynh.'
          : 'Trao đổi trực tiếp với học sinh và phối hợp gia đình nhắc nhở.',
      resolutionStatus: preset.urgentAction ? 'open' : 'resolved',
      resolvedNote: '',
    };
    onAddLog(log);
    onNotify('success', `Đã ghi nhận nhanh cho em ${student.fullName}.`);
  };

  const handleQuickCustomSave = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = quickNote.trim();
    if (!trimmed) return;
    const isNeg = /(muộn|vắng|nói chuyện|quên|chưa làm|mất trật tự|đánh|khóc|mệt)/i.test(trimmed);
    const log: DailyLog = {
      id: generateId('log'),
      studentId: student.id,
      classId: student.classId,
      teacherId: currentUser.id,
      teacherName: currentUser.fullName,
      subjectName: db.subjects[0]?.name || 'Sinh hoạt lớp',
      date: formatIsoDate(new Date()),
      createdAt: new Date().toISOString(),
      content: trimmed,
      aiStatus: 'analyzed',
      sentiment: isNeg ? 'negative' : 'positive',
      urgentAction: false,
      urgencyReason: '',
      category: 'Ghi nhận Hồ sơ 360°',
      suggestedAction: isNeg
        ? 'Theo dõi tiến bộ trong tuần và trao đổi thêm với gia đình.'
        : 'Tiếp tục khích lệ học sinh phát huy.',
      resolutionStatus: 'resolved',
      resolvedNote: '',
    };
    onAddLog(log);
    setQuickNote('');
    onNotify('success', `Đã lưu ghi chú mới vào hồ sơ em ${student.fullName}.`);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-stone-950/45 backdrop-blur-xs flex justify-end"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Hồ sơ 360° của ${student.fullName}`}
    >
      <div
        className="w-full max-w-xl h-full bg-white dark:bg-slate-900 border-l border-stone-200 dark:border-slate-800 shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <div className="px-5 py-4 border-b border-stone-200 dark:border-slate-800 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-stone-500 dark:text-slate-400">
              Hồ sơ học sinh 360° · Lớp {classroom?.name || '—'} · Mã {student.code}
            </p>
            <h2 className="font-display text-lg sm:text-xl font-bold text-stone-900 dark:text-white mt-0.5 truncate">
              {student.fullName}
            </h2>
            <p className="text-xs text-stone-500 dark:text-slate-400 mt-1">
              {student.gender} · Sinh ngày {formatDisplayDate(student.dob)}
              {student.note ? ` · ${student.note}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng hồ sơ"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-stone-200 dark:border-slate-800 text-stone-500 dark:text-slate-400 hover:bg-stone-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Parent Contact Strip */}
          <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-950/50 p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs text-stone-500 dark:text-slate-400">Liên hệ phụ huynh</p>
              <p className="text-sm font-semibold text-stone-900 dark:text-white truncate mt-0.5">
                {student.parentName || 'Chưa cập nhật tên phụ huynh'}
              </p>
              <p className="font-mono-num text-xs text-stone-600 dark:text-slate-300 mt-0.5">
                {student.parentPhone || 'Chưa có SĐT'}
                {student.parentEmail ? ` · ${student.parentEmail}` : ''}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {student.parentPhone && (
                <>
                  <a
                    href={`tel:${student.parentPhone.replace(/\s+/g, '')}`}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-stone-800 dark:text-slate-100 hover:bg-stone-100 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Phone className="w-3.5 h-3.5" />
                    <span>Gọi ngay</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleCopyPhone()}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    {copiedPhone ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedPhone ? 'Đã chép' : 'Chép SĐT'}</span>
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => {
                  onOpenStudentReport(student.id);
                  onClose();
                }}
                className="min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-medium text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                style={{ backgroundColor: primaryColor }}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Soạn tin & PDF</span>
              </button>
            </div>
          </div>

          {/* 4-Metric Snapshot */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 p-3">
              <p className="text-[11px] text-stone-500 dark:text-slate-400">ĐTB chung</p>
              <p className="font-mono-num text-lg font-bold mt-1" style={{ color: primaryColor }}>
                {overallAvg !== null ? overallAvg.toFixed(2) : '—'}
              </p>
              <p className="text-[11px] text-stone-500 dark:text-slate-400">
                {getAcademicTierLabel(overallAvg)}
              </p>
            </div>
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 p-3">
              <p className="text-[11px] text-stone-500 dark:text-slate-400">Khen ngợi</p>
              <p className="font-mono-num text-lg font-bold text-emerald-700 dark:text-emerald-400 mt-1">
                {posCount}
              </p>
              <p className="text-[11px] text-stone-500 dark:text-slate-400">lượt ghi nhận</p>
            </div>
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 p-3">
              <p className="text-[11px] text-stone-500 dark:text-slate-400">Cần lưu ý</p>
              <p className="font-mono-num text-lg font-bold text-amber-700 dark:text-amber-400 mt-1">
                {negCount}
              </p>
              <p className="text-[11px] text-stone-500 dark:text-slate-400">lượt nhắc nhở</p>
            </div>
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 p-3">
              <p className="text-[11px] text-stone-500 dark:text-slate-400">Chuyên cần 30N</p>
              <p className="font-mono-num text-lg font-bold text-stone-900 dark:text-white mt-1">
                {unexcusedCount > 0 ? `${unexcusedCount} KP` : lateCount > 0 ? `${lateCount} muộn` : 'Đầy đủ'}
              </p>
              <p className="text-[11px] text-stone-500 dark:text-slate-400">
                {monthAtt.length} buổi chấm
              </p>
            </div>
          </div>

          {/* 1-Tap Quick Log Bar right inside Profile */}
          <div className="space-y-2.5 pt-1 border-t border-stone-200/80 dark:border-slate-800">
            <p className="text-xs font-semibold text-stone-700 dark:text-slate-200">
              Ghi nhận nhanh 1 chạm cho em {student.fullName}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {quickPresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => handleOneTapPreset(preset)}
                  className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer ${
                    preset.sentiment === 'positive'
                      ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/70'
                      : 'border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 hover:bg-amber-100/70'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <form onSubmit={handleQuickCustomSave} className="flex gap-2">
              <input
                type="text"
                value={quickNote}
                onChange={(e) => setQuickNote(e.target.value)}
                placeholder="Hoặc gõ nhanh ghi chú khác rồi nhấn Enter..."
                className="flex-1 min-h-[40px] px-3 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs sm:text-sm text-stone-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
              <button
                type="submit"
                disabled={!quickNote.trim()}
                className="min-h-[40px] px-3.5 rounded-xl text-xs font-medium text-white disabled:opacity-40 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                style={{ backgroundColor: primaryColor }}
              >
                <Send className="w-3.5 h-3.5" />
                <span>Lưu</span>
              </button>
            </form>
          </div>

          {/* Sub-tabs */}
          <div className="flex items-center gap-1 p-1 rounded-xl bg-stone-100 dark:bg-slate-800/80">
            <button
              type="button"
              onClick={() => setTab('grades')}
              className={`flex-1 min-h-[38px] px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                tab === 'grades'
                  ? 'bg-white dark:bg-slate-900 text-stone-950 dark:text-white shadow-xs'
                  : 'text-stone-600 dark:text-slate-400'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Điểm môn học</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('logs')}
              className={`flex-1 min-h-[38px] px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                tab === 'logs'
                  ? 'bg-white dark:bg-slate-900 text-stone-950 dark:text-white shadow-xs'
                  : 'text-stone-600 dark:text-slate-400'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              <span>Nhật ký ({studentLogs.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('attendance')}
              className={`flex-1 min-h-[38px] px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                tab === 'attendance'
                  ? 'bg-white dark:bg-slate-900 text-stone-950 dark:text-white shadow-xs'
                  : 'text-stone-600 dark:text-slate-400'
              }`}
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>Chuyên cần & PH</span>
            </button>
          </div>

          {/* Tab Content */}
          {tab === 'grades' && (
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-stone-50 dark:bg-slate-950/60 text-stone-500 dark:text-slate-400">
                  <tr>
                    <th className="text-left font-medium px-3.5 py-2.5">Môn học</th>
                    <th className="text-right font-medium px-3 py-2.5">HK1</th>
                    <th className="text-right font-medium px-3 py-2.5">HK2</th>
                    <th className="text-right font-medium px-3.5 py-2.5">Cả năm</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                  {db.subjects.map((sub) => {
                    const hk1 = studentGrades.find((g) => g.subjectId === sub.id && g.term === 'HK1');
                    const hk2 = studentGrades.find((g) => g.subjectId === sub.id && g.term === 'HK2');
                    const v1 = hk1?.average ?? null;
                    const v2 = hk2?.average ?? null;
                    const annual =
                      sub.evaluationType === 'numeric'
                        ? v1 !== null && v2 !== null
                          ? Math.round(((v1 + 2 * v2) / 3) * 10) / 10
                          : v2 ?? v1
                        : null;
                    return (
                      <tr key={sub.id}>
                        <td className="px-3.5 py-2.5 font-medium text-stone-900 dark:text-slate-100">
                          {sub.name}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num text-stone-700 dark:text-slate-300">
                          {sub.evaluationType === 'numeric'
                            ? v1 !== null
                              ? v1.toFixed(1)
                              : '—'
                            : hk1?.qualitativeResult || '—'}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono-num text-stone-700 dark:text-slate-300">
                          {sub.evaluationType === 'numeric'
                            ? v2 !== null
                              ? v2.toFixed(1)
                              : '—'
                            : hk2?.qualitativeResult || '—'}
                        </td>
                        <td
                          className={`px-3.5 py-2.5 text-right font-mono-num font-semibold ${
                            annual !== null && annual < 5.0
                              ? 'text-red-700 dark:text-red-400'
                              : 'text-stone-900 dark:text-white'
                          }`}
                        >
                          {sub.evaluationType === 'numeric'
                            ? annual !== null
                              ? annual.toFixed(1)
                              : '—'
                            : hk2?.qualitativeResult || hk1?.qualitativeResult || '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {tab === 'logs' && (
            <div className="space-y-2.5">
              {studentLogs.length === 0 ? (
                <p className="text-xs text-stone-500 dark:text-slate-400 py-6 text-center">
                  Chưa có nhật ký nào cho học sinh này.
                </p>
              ) : (
                studentLogs.slice(0, 15).map((log) => (
                  <div
                    key={log.id}
                    className="rounded-xl border border-stone-200 dark:border-slate-800 p-3.5 space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500 dark:text-slate-400">
                      <span>
                        {formatDisplayDate(log.date)} · {log.subjectName} · {log.teacherName}
                      </span>
                      <span
                        className={`font-semibold ${
                          log.sentiment === 'positive'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : log.sentiment === 'negative'
                              ? 'text-amber-700 dark:text-amber-400'
                              : 'text-stone-600 dark:text-slate-300'
                        }`}
                      >
                        {log.sentiment === 'positive'
                          ? 'Tích cực'
                          : log.sentiment === 'negative'
                            ? 'Cần lưu ý'
                            : 'Trung tính'}
                      </span>
                    </div>
                    <p className="text-xs text-stone-800 dark:text-slate-200 leading-relaxed">
                      {log.content}
                    </p>
                  </div>
                ))
              )}
            </div>
          )}

          {tab === 'attendance' && (
            <div className="space-y-4">
              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-stone-700 dark:text-slate-200">
                  Lịch sử điểm danh gần đây
                </h4>
                {studentAttendance.length === 0 ? (
                  <p className="text-xs text-stone-500 dark:text-slate-400">
                    Chưa có bản ghi điểm danh nào.
                  </p>
                ) : (
                  <div className="divide-y divide-stone-100 dark:divide-slate-800 rounded-xl border border-stone-200 dark:border-slate-800">
                    {studentAttendance.slice(0, 10).map((att) => (
                      <div
                        key={att.id}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="font-mono-num text-stone-700 dark:text-slate-300">
                          {formatDisplayDate(att.date)}
                        </span>
                        <span
                          className={`font-medium ${
                            att.status === 'present'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : att.status === 'unexcused'
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {att.status === 'present'
                            ? 'Có mặt'
                            : att.status === 'late'
                              ? 'Đi muộn'
                              : att.status === 'excused'
                                ? 'Vắng có phép'
                                : 'Vắng không phép'}
                          {att.note ? ` · ${att.note}` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-stone-700 dark:text-slate-200">
                  Lịch sử tin nhắn đã gửi phụ huynh ({studentMessages.length})
                </h4>
                {studentMessages.length === 0 ? (
                  <p className="text-xs text-stone-500 dark:text-slate-400">
                    Chưa có tin nhắn nào được lưu.
                  </p>
                ) : (
                  studentMessages.slice(0, 5).map((m) => (
                    <div
                      key={m.id}
                      className="rounded-xl border border-stone-200 dark:border-slate-800 p-3 space-y-1"
                    >
                      <p className="text-xs font-semibold text-stone-900 dark:text-white">
                        {m.subject}
                      </p>
                      <p className="text-[11px] text-stone-500 dark:text-slate-400">
                        {formatDisplayDate(m.createdAt.slice(0, 10))} · {m.periodLabel}
                      </p>
                      <p className="text-xs text-stone-600 dark:text-slate-300 line-clamp-3 whitespace-pre-line">
                        {m.message}
                      </p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
