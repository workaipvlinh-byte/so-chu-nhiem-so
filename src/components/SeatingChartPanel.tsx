import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Dices,
  RotateCcw,
  Sparkles,
  ThumbsUp,
  AlertCircle,
  User,
  X,
} from 'lucide-react';
import type {
  AppDatabaseState,
  AttendanceRecord,
  AttendanceStatus,
  DailyLog,
  Student,
  TeacherAccount,
} from '../types';
import { formatIsoDate } from '../lib/grades';
import { generateId } from '../lib/crypto';
import type { ClassSeatingConfig } from '../lib/teacherPrefs';

interface SeatingChartPanelProps {
  db: AppDatabaseState;
  currentUser: TeacherAccount;
  classId: string;
  subjectName: string;
  seatingConfig?: ClassSeatingConfig;
  onSaveSeatingConfig: (classId: string, config: ClassSeatingConfig) => void;
  onAddLog: (log: DailyLog) => void;
  onUpsertAttendance: (records: AttendanceRecord[]) => void;
  onOpenStudent360: (student: Student) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

export const SeatingChartPanel: React.FC<SeatingChartPanelProps> = ({
  db,
  currentUser,
  classId,
  subjectName,
  seatingConfig,
  onSaveSeatingConfig,
  onAddLog,
  onUpsertAttendance,
  onOpenStudent360,
  onNotify,
}) => {
  const classStudents = useMemo(
    () => db.students.filter((s) => s.classId === classId && s.status === 'active'),
    [db.students, classId],
  );
  const studentById = useMemo(
    () => new Map(classStudents.map((s) => [s.id, s])),
    [classStudents],
  );

  const todayIso = formatIsoDate(new Date());
  const todayAttendanceMap = useMemo(() => {
    const map = new Map<string, AttendanceStatus>();
    for (const att of db.attendance || []) {
      if (att.classId === classId && att.date === todayIso) {
        map.set(att.studentId, att.status);
      }
    }
    return map;
  }, [db.attendance, classId, todayIso]);

  // Effective seating layout (auto-populates sequentially if class has no saved map yet)
  const effectiveConfig: ClassSeatingConfig = useMemo(() => {
    const cols = seatingConfig?.cols || 6;
    const minRows = Math.max(3, Math.ceil(classStudents.length / cols));
    const rows = Math.max(seatingConfig?.rows || minRows, minRows);
    const cleanMap: Record<string, string> = {};
    const placedIds = new Set<string>();

    if (seatingConfig?.seatMap) {
      for (const [key, sid] of Object.entries(seatingConfig.seatMap)) {
        if (studentById.has(sid) && !placedIds.has(sid)) {
          cleanMap[key] = sid;
          placedIds.add(sid);
        }
      }
    }

    // Place any remaining unplaced students into the first available seats
    const unplaced = classStudents.filter((s) => !placedIds.has(s.id));
    let uIdx = 0;
    for (let r = 0; r < rows && uIdx < unplaced.length; r++) {
      for (let c = 0; c < cols && uIdx < unplaced.length; c++) {
        const key = `${r}-${c}`;
        if (!cleanMap[key]) {
          cleanMap[key] = unplaced[uIdx].id;
          uIdx += 1;
        }
      }
    }

    return {
      cols,
      rows,
      seatMap: cleanMap,
      calledHistory: (seatingConfig?.calledHistory || []).filter((id) => studentById.has(id)),
    };
  }, [seatingConfig, classStudents, studentById]);

  const [swapMode, setSwapMode] = useState(false);
  const [swapFirstKey, setSwapFirstKey] = useState<string | null>(null);
  const [activeStudentId, setActiveStudentId] = useState<string | null>(null);
  const [prioritizeUncalled, setPrioritizeUncalled] = useState(true);
  const [picking, setPicking] = useState(false);
  const [pickedStudentId, setPickedStudentId] = useState<string | null>(null);

  const primaryColor = db.schoolConfig.primaryColor || '#3730A3';
  const activeStudent = activeStudentId ? studentById.get(activeStudentId) || null : null;
  const pickedStudent = pickedStudentId ? studentById.get(pickedStudentId) || null : null;

  const updateConfig = (next: ClassSeatingConfig) => {
    onSaveSeatingConfig(classId, next);
  };

  const handleChangeCols = (newCols: number) => {
    const newRows = Math.max(3, Math.ceil(classStudents.length / newCols));
    const orderedIds = Object.values(effectiveConfig.seatMap).filter((id) => studentById.has(id));
    const freshMap: Record<string, string> = {};
    orderedIds.forEach((sid, idx) => {
      const r = Math.floor(idx / newCols);
      const c = idx % newCols;
      freshMap[`${r}-${c}`] = sid;
    });
    updateConfig({
      cols: newCols,
      rows: newRows,
      seatMap: freshMap,
      calledHistory: effectiveConfig.calledHistory,
    });
  };

  const handleSeatClick = (seatKey: string) => {
    if (swapMode) {
      if (!swapFirstKey) {
        setSwapFirstKey(seatKey);
        return;
      }
      if (swapFirstKey === seatKey) {
        setSwapFirstKey(null);
        return;
      }
      const nextMap = { ...effectiveConfig.seatMap };
      const a = nextMap[swapFirstKey];
      const b = nextMap[seatKey];
      if (b) nextMap[swapFirstKey] = b;
      else delete nextMap[swapFirstKey];
      if (a) nextMap[seatKey] = a;
      else delete nextMap[seatKey];

      updateConfig({ ...effectiveConfig, seatMap: nextMap });
      setSwapFirstKey(null);
      onNotify('success', 'Đã cập nhật vị trí chỗ ngồi trên sơ đồ lớp.');
      return;
    }

    const sid = effectiveConfig.seatMap[seatKey];
    if (sid && studentById.has(sid)) {
      setActiveStudentId(sid);
    }
  };

  const handleQuickLog = (student: Student, positive: boolean) => {
    const log: DailyLog = {
      id: generateId('log'),
      studentId: student.id,
      classId,
      teacherId: currentUser.id,
      teacherName: currentUser.fullName,
      subjectName: subjectName || db.subjects[0]?.name || 'Sinh hoạt lớp',
      date: todayIso,
      createdAt: new Date().toISOString(),
      content: positive
        ? `Em ${student.fullName} phát biểu tích cực, trả bài tốt trong giờ học.`
        : `Em ${student.fullName} cần tập trung hơn và giữ trật tự trong giờ học.`,
      aiStatus: 'analyzed',
      sentiment: positive ? 'positive' : 'negative',
      urgentAction: false,
      urgencyReason: '',
      category: positive ? 'Phát biểu & Trả bài' : 'Nề nếp lớp học',
      suggestedAction: positive
        ? 'Khen ngợi trước lớp.'
        : 'Nhắc nhở nhẹ nhàng tại chỗ.',
      resolutionStatus: 'resolved',
      resolvedNote: '',
    };
    onAddLog(log);
    onNotify(
      'success',
      positive
        ? `Đã cộng điểm phát biểu tích cực cho em ${student.fullName}.`
        : `Đã ghi nhắc nhở nề nếp cho em ${student.fullName}.`,
    );
  };

  const handleQuickAttendance = (student: Student, status: AttendanceStatus) => {
    const existing = (db.attendance || []).find(
      (a) => a.studentId === student.id && a.date === todayIso,
    );
    const rec: AttendanceRecord = {
      id: existing?.id || `att_${student.id}_${todayIso}`,
      studentId: student.id,
      classId,
      date: todayIso,
      status,
      note: existing?.note || '',
      updatedBy: currentUser.fullName,
      updatedAt: new Date().toISOString(),
    };
    onUpsertAttendance([rec]);
    const label =
      status === 'present'
        ? 'Có mặt'
        : status === 'late'
          ? 'Đi muộn'
          : status === 'excused'
            ? 'Vắng có phép'
            : 'Vắng không phép';
    onNotify('info', `Điểm danh hôm nay: ${student.fullName} — ${label}.`);
  };

  const handleRandomPick = () => {
    if (classStudents.length === 0 || picking) return;
    // Filter out absent students today
    const presentPool = classStudents.filter((s) => {
      const st = todayAttendanceMap.get(s.id);
      return st !== 'excused' && st !== 'unexcused';
    });
    const basePool = presentPool.length > 0 ? presentPool : classStudents;

    let candidates = basePool;
    if (prioritizeUncalled) {
      const uncalled = basePool.filter((s) => !effectiveConfig.calledHistory.includes(s.id));
      if (uncalled.length > 0) {
        candidates = uncalled;
      }
    }

    const chosen = candidates[Math.floor(Math.random() * candidates.length)];
    if (!chosen) return;

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reducedMotion || basePool.length <= 2) {
      setPickedStudentId(chosen.id);
      const nextHistory = Array.from(new Set([...effectiveConfig.calledHistory, chosen.id]));
      updateConfig({ ...effectiveConfig, calledHistory: nextHistory });
      return;
    }

    setPicking(true);
    let ticks = 0;
    const interval = window.setInterval(() => {
      const preview = basePool[Math.floor(Math.random() * basePool.length)];
      if (preview) setPickedStudentId(preview.id);
      ticks += 1;
      if (ticks >= 10) {
        window.clearInterval(interval);
        setPickedStudentId(chosen.id);
        setPicking(false);
        const nextHistory = Array.from(new Set([...effectiveConfig.calledHistory, chosen.id]));
        updateConfig({ ...effectiveConfig, calledHistory: nextHistory });
      }
    }, 75);
  };

  const handleResetCalledHistory = () => {
    updateConfig({ ...effectiveConfig, calledHistory: [] });
    setPickedStudentId(null);
    onNotify('info', 'Đã đặt lại danh sách lượt gọi trả bài của lớp.');
  };

  const calledCount = effectiveConfig.calledHistory.length;

  return (
    <div className="space-y-5">
      {/* Control Strip */}
      <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="font-display text-base font-bold text-stone-900 dark:text-white">
            Sơ đồ chỗ ngồi & Gọi trả bài thông minh
          </h3>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
            {swapMode
              ? 'Chế độ đổi chỗ: Chạm bàn thứ nhất rồi chạm bàn thứ hai để hoán đổi vị trí.'
              : 'Chạm trực tiếp vào chỗ ngồi học sinh để điểm danh, cộng điểm phát biểu hoặc mở Hồ sơ 360°.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 rounded-xl bg-stone-100 dark:bg-slate-800">
            {[4, 6, 8].map((cols) => (
              <button
                key={cols}
                type="button"
                onClick={() => handleChangeCols(cols)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer transition-colors ${
                  effectiveConfig.cols === cols
                    ? 'bg-white dark:bg-slate-900 text-stone-950 dark:text-white shadow-xs'
                    : 'text-stone-600 dark:text-slate-400'
                }`}
              >
                {cols / 2} tổ ({cols} chỗ/hàng)
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              setSwapMode((v) => !v);
              setSwapFirstKey(null);
            }}
            className={`min-h-[40px] px-3.5 py-2 rounded-xl border text-xs font-medium flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              swapMode
                ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-200'
                : 'border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800'
            }`}
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            <span>{swapMode ? 'Xong đổi chỗ' : 'Đổi chỗ ngồi'}</span>
          </button>

          <button
            type="button"
            onClick={handleRandomPick}
            disabled={classStudents.length === 0 || picking}
            className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: primaryColor }}
          >
            <Dices className="w-4 h-4" />
            <span>{picking ? 'Đang chọn...' : 'Gọi trả bài ngẫu nhiên'}</span>
          </button>
        </div>
      </div>

      {/* Random Student Picker Result Banner */}
      <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-xs text-stone-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={prioritizeUncalled}
              onChange={(e) => setPrioritizeUncalled(e.target.checked)}
              className="rounded border-stone-300 text-indigo-600 focus:ring-indigo-500"
            />
            <span>Ưu tiên học sinh chưa được gọi gần đây</span>
          </label>
          <span className="text-xs text-stone-400 dark:text-slate-500">·</span>
          <span className="font-mono-num text-xs text-stone-600 dark:text-slate-300">
            Đã gọi: {calledCount}/{classStudents.length} HS
          </span>
          {calledCount > 0 && (
            <button
              type="button"
              onClick={handleResetCalledHistory}
              className="text-xs text-stone-500 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Đặt lại lượt</span>
            </button>
          )}
        </div>

        {pickedStudent && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="text-xs">
              <span className="text-stone-500 dark:text-slate-400">Học sinh được chọn: </span>
              <strong className="font-display text-sm text-stone-950 dark:text-white">
                {pickedStudent.fullName}
              </strong>
              <span className="text-stone-500 dark:text-slate-400"> ({pickedStudent.code})</span>
            </div>
            <button
              type="button"
              onClick={() => handleQuickLog(pickedStudent, true)}
              className="min-h-[36px] px-3 rounded-lg border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 text-xs font-medium flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              <ThumbsUp className="w-3.5 h-3.5" />
              <span>Trả bài tốt</span>
            </button>
            <button
              type="button"
              onClick={() => onOpenStudent360(pickedStudent)}
              className="min-h-[36px] px-3 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-stone-700 dark:text-slate-200 text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              Hồ sơ 360°
            </button>
          </div>
        )}
      </div>

      {/* Classroom Visual Board & Desk Grid */}
      <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5 overflow-x-auto">
        {/* Front Board / Teacher Desk */}
        <div className="flex items-center justify-center">
          <div className="w-full max-w-md py-2.5 px-6 rounded-xl border border-stone-300 dark:border-slate-700 bg-stone-50 dark:bg-slate-800/70 text-center">
            <p className="text-xs font-semibold text-stone-700 dark:text-slate-200">
              Bảng lớp & Bàn Giáo viên
            </p>
          </div>
        </div>

        {classStudents.length === 0 ? (
          <p className="py-10 text-center text-sm text-stone-500 dark:text-slate-400">
            Lớp học này chưa có danh sách học sinh để sắp xếp sơ đồ chỗ ngồi.
          </p>
        ) : (
          <div
            className="grid gap-2.5 min-w-[600px]"
            style={{
              gridTemplateColumns: `repeat(${effectiveConfig.cols}, minmax(0, 1fr))`,
            }}
          >
            {Array.from({ length: effectiveConfig.rows }).map((_, r) =>
              Array.from({ length: effectiveConfig.cols }).map((__, c) => {
                const key = `${r}-${c}`;
                const sid = effectiveConfig.seatMap[key];
                const stu = sid ? studentById.get(sid) : undefined;
                const att = stu ? todayAttendanceMap.get(stu.id) : undefined;
                const isSwapSource = swapFirstKey === key;
                const isPicked = stu && pickedStudentId === stu.id;
                const wasCalled = stu && effectiveConfig.calledHistory.includes(stu.id);
                const isGroupDivider = c > 0 && c % 2 === 0;

                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => handleSeatClick(key)}
                    className={`min-h-[80px] p-2.5 rounded-xl border text-left transition-all flex flex-col justify-between cursor-pointer ${
                      isGroupDivider ? 'ml-1.5' : ''
                    } ${
                      isSwapSource
                        ? 'border-indigo-500 ring-2 ring-indigo-500/30 bg-indigo-50/70 dark:bg-indigo-950/40'
                        : isPicked
                          ? 'border-amber-500 ring-2 ring-amber-400/50 bg-amber-50/80 dark:bg-amber-950/40'
                          : stu
                            ? att === 'unexcused'
                              ? 'border-red-200 dark:border-red-900/60 bg-red-50/50 dark:bg-red-950/20'
                              : att === 'late' || att === 'excused'
                                ? 'border-amber-200 dark:border-amber-900/60 bg-amber-50/40 dark:bg-amber-950/20'
                                : 'border-stone-200 dark:border-slate-800 bg-stone-50/50 dark:bg-slate-950/40 hover:border-stone-400 dark:hover:border-slate-600'
                            : 'border-dashed border-stone-200 dark:border-slate-800 bg-transparent text-stone-400'
                    }`}
                  >
                    {stu ? (
                      <>
                        <div className="flex items-start justify-between gap-1">
                          <span className="text-xs font-semibold text-stone-900 dark:text-white leading-snug line-clamp-2">
                            {stu.fullName}
                          </span>
                          {wasCalled && (
                            <Check
                              className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0"
                              aria-label="Đã gọi trả bài"
                            />
                          )}
                        </div>
                        <div className="flex items-center justify-between gap-1 mt-1 text-[10px] text-stone-500 dark:text-slate-400">
                          <span className="font-mono-num">
                            Tổ {Math.floor(c / 2) + 1} · B{r + 1}
                          </span>
                          {att && (
                            <span
                              className={
                                att === 'present'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : att === 'unexcused'
                                    ? 'text-red-700 dark:text-red-400 font-semibold'
                                    : 'text-amber-700 dark:text-amber-400 font-medium'
                              }
                            >
                              {att === 'present'
                                ? 'Có mặt'
                                : att === 'late'
                                  ? 'Muộn'
                                  : att === 'excused'
                                    ? 'Có phép'
                                    : 'K.phép'}
                            </span>
                          )}
                        </div>
                      </>
                    ) : (
                      <span className="text-[11px] text-stone-400 dark:text-slate-600 self-center my-auto">
                        {swapMode ? 'Chỗ trống' : '—'}
                      </span>
                    )}
                  </button>
                );
              }),
            )}
          </div>
        )}
      </div>

      {/* Desk Quick Action Modal */}
      {activeStudent && (
        <div
          className="fixed inset-0 z-50 bg-stone-950/45 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setActiveStudentId(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs text-stone-500 dark:text-slate-400">
                  Thao tác nhanh tại chỗ ngồi · Mã {activeStudent.code}
                </p>
                <h4 className="font-display text-lg font-bold text-stone-900 dark:text-white mt-0.5">
                  {activeStudent.fullName}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setActiveStudentId(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-stone-700 dark:text-slate-200">
                Điểm danh nhanh hôm nay
              </p>
              <div className="grid grid-cols-2 gap-2">
                {(
                  [
                    { st: 'present', label: 'Có mặt' },
                    { st: 'late', label: 'Đi muộn' },
                    { st: 'excused', label: 'Vắng có phép' },
                    { st: 'unexcused', label: 'Vắng không phép' },
                  ] as const
                ).map((item) => {
                  const isCurrent = todayAttendanceMap.get(activeStudent.id) === item.st;
                  return (
                    <button
                      key={item.st}
                      type="button"
                      onClick={() => handleQuickAttendance(activeStudent, item.st)}
                      className={`min-h-[40px] px-3 rounded-xl border text-xs font-medium cursor-pointer transition-colors ${
                        isCurrent
                          ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-800 dark:text-indigo-200 font-semibold'
                          : 'border-stone-200 dark:border-slate-700 text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2 pt-2 border-t border-stone-200/80 dark:border-slate-800">
              <p className="text-xs font-semibold text-stone-700 dark:text-slate-200">
                Ghi nhận nhanh trong tiết học
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    handleQuickLog(activeStudent, true);
                    setActiveStudentId(null);
                  }}
                  className="min-h-[42px] px-3 rounded-xl border border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>+ Phát biểu tốt</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleQuickLog(activeStudent, false);
                    setActiveStudentId(null);
                  }}
                  className="min-h-[42px] px-3 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>Nhắc nhở nề nếp</span>
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                const target = activeStudent;
                setActiveStudentId(null);
                onOpenStudent360(target);
              }}
              className="w-full min-h-[42px] px-4 rounded-xl text-xs font-semibold text-white flex items-center justify-center gap-1.5 cursor-pointer"
              style={{ backgroundColor: primaryColor }}
            >
              <User className="w-4 h-4" />
              <span>Mở toàn bộ Hồ sơ 360°</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
