import React, { useState } from 'react';
import { Calendar, Plus, Trash2, X } from 'lucide-react';
import type { Classroom, Subject } from '../types';
import {
  DAY_OF_WEEK_LABELS,
  PERIOD_TIME_WINDOWS,
  type TimetableSlot,
} from '../lib/teacherPrefs';
import { generateId } from '../lib/crypto';

interface TimetableModalProps {
  open: boolean;
  classes: Classroom[];
  subjects: Subject[];
  primaryColor: string;
  timetable: TimetableSlot[];
  onSaveTimetable: (slots: TimetableSlot[]) => void;
  onClose: () => void;
}

export const TimetableModal: React.FC<TimetableModalProps> = ({
  open,
  classes,
  subjects,
  primaryColor,
  timetable,
  onSaveTimetable,
  onClose,
}) => {
  const [dayOfWeek, setDayOfWeek] = useState<number>(2);
  const [period, setPeriod] = useState<number>(1);
  const [classId, setClassId] = useState<string>(classes[0]?.id || '');
  const [subjectName, setSubjectName] = useState<string>(subjects[0]?.name || 'Sinh hoạt lớp');
  const [note, setNote] = useState<string>('');

  if (!open) return null;

  const effectiveClassId = classes.some((c) => c.id === classId)
    ? classId
    : classes[0]?.id || '';
  const classMap = new Map(classes.map((c) => [c.id, c.name]));

  const handleAddSlot = (e: React.FormEvent) => {
    e.preventDefault();
    if (!effectiveClassId) return;
    // Replace existing slot for the same day+period if present
    const filtered = timetable.filter(
      (s) => !(s.dayOfWeek === dayOfWeek && s.period === period),
    );
    const next: TimetableSlot[] = [
      ...filtered,
      {
        id: generateId('tkb'),
        dayOfWeek,
        period,
        classId: effectiveClassId,
        subjectName: subjectName.trim() || 'Sinh hoạt lớp',
        note: note.trim().slice(0, 80) || undefined,
      },
    ].sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.period - b.period);

    onSaveTimetable(next);
    setNote('');
  };

  const handleRemoveSlot = (id: string) => {
    onSaveTimetable(timetable.filter((s) => s.id !== id));
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-stone-950/50 backdrop-blur-xs flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Thời khóa biểu cá nhân"
    >
      <div
        className="w-full max-w-3xl max-h-[88vh] rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-stone-200 dark:border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Calendar className="w-5 h-5 text-stone-500 dark:text-slate-400" />
            <div>
              <h3 className="font-display text-base font-bold text-stone-900 dark:text-white">
                Thời khóa biểu giảng dạy cá nhân
              </h3>
              <p className="text-xs text-stone-500 dark:text-slate-400">
                Cài đặt 1 lần — đến giờ lên lớp ứng dụng tự gợi ý đúng Lớp & Môn ở Trang tổng quan.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng thời khóa biểu"
            className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Quick Add Slot Form */}
          <form
            onSubmit={handleAddSlot}
            className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-950/50 p-4 space-y-3"
          >
            <div className="grid sm:grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Ngày trong tuần
                </label>
                <select
                  value={dayOfWeek}
                  onChange={(e) => setDayOfWeek(Number(e.target.value))}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-stone-900 dark:text-white"
                >
                  {[2, 3, 4, 5, 6, 7].map((d) => (
                    <option key={d} value={d}>
                      {DAY_OF_WEEK_LABELS[d]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Tiết học
                </label>
                <select
                  value={period}
                  onChange={(e) => setPeriod(Number(e.target.value))}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-stone-900 dark:text-white"
                >
                  {PERIOD_TIME_WINDOWS.map((p) => (
                    <option key={p.period} value={p.period}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Lớp giảng dạy
                </label>
                <select
                  value={effectiveClassId}
                  onChange={(e) => setClassId(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-stone-900 dark:text-white"
                >
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      Lớp {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Môn / Hoạt động
                </label>
                <input
                  type="text"
                  list="tkb-subjects-list"
                  value={subjectName}
                  onChange={(e) => setSubjectName(e.target.value)}
                  className="w-full min-h-[40px] px-3 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-stone-900 dark:text-white"
                />
                <datalist id="tkb-subjects-list">
                  <option value="Sinh hoạt lớp" />
                  <option value="Chào cờ" />
                  {subjects.map((s) => (
                    <option key={s.id} value={s.name} />
                  ))}
                </datalist>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Ghi chú nhắc tiết dạy (VD: Kiểm tra 15 phút, mang thước đo độ)..."
                className="flex-1 min-h-[40px] px-3 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-stone-900 dark:text-white"
              />
              <button
                type="submit"
                disabled={!classId}
                className="min-h-[40px] px-4 rounded-xl text-xs font-semibold text-white flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-40"
                style={{ backgroundColor: primaryColor }}
              >
                <Plus className="w-4 h-4" />
                <span>Lưu vào TKB</span>
              </button>
            </div>
          </form>

          {/* Timetable List Grouped by Day */}
          {timetable.length === 0 ? (
            <div className="py-8 text-center space-y-1">
              <p className="text-sm font-medium text-stone-700 dark:text-slate-200">
                Chưa có tiết dạy nào trong thời khóa biểu
              </p>
              <p className="text-xs text-stone-500 dark:text-slate-400">
                Thêm vài tiết dạy chính của bạn ở phía trên để hệ thống tự nhắc khi đến giờ lên lớp.
              </p>
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 gap-3">
              {[2, 3, 4, 5, 6, 7].map((day) => {
                const daySlots = timetable
                  .filter((s) => s.dayOfWeek === day)
                  .sort((a, b) => a.period - b.period);
                if (daySlots.length === 0) return null;
                return (
                  <div
                    key={day}
                    className="rounded-xl border border-stone-200 dark:border-slate-800 p-3.5 space-y-2"
                  >
                    <p className="text-xs font-bold text-stone-900 dark:text-white">
                      {DAY_OF_WEEK_LABELS[day]}
                    </p>
                    <div className="divide-y divide-stone-100 dark:divide-slate-800">
                      {daySlots.map((slot) => (
                        <div
                          key={slot.id}
                          className="py-2 flex items-start justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-stone-800 dark:text-slate-100">
                              <span className="font-mono-num text-stone-500 dark:text-slate-400">
                                Tiết {slot.period}
                              </span>{' '}
                              · Lớp {classMap.get(slot.classId) || '—'} · {slot.subjectName}
                            </p>
                            {slot.note && (
                              <p className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5">
                                {slot.note}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveSlot(slot.id)}
                            aria-label="Xóa tiết"
                            className="p-1.5 rounded-lg text-stone-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
