import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Phone, Search, User, X } from 'lucide-react';
import type { AppDatabaseState, Student, TeacherAccount } from '../types';
import { getAccessibleClasses } from '../lib/rbac';
import { getStudentOverallAverage } from '../lib/grades';
import { normalizeVietnamese } from '../lib/teacherPrefs';

interface StudentQuickSearchProps {
  open: boolean;
  db: AppDatabaseState;
  currentUser: TeacherAccount;
  onClose: () => void;
  onSelectStudent: (student: Student) => void;
}

export const StudentQuickSearch: React.FC<StudentQuickSearchProps> = ({
  open,
  db,
  currentUser,
  onClose,
  onSelectStudent,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const accessibleClasses = useMemo(
    () => getAccessibleClasses(currentUser, db.classes),
    [currentUser, db.classes],
  );
  const accessibleClassMap = useMemo(
    () => new Map(accessibleClasses.map((c) => [c.id, c.name])),
    [accessibleClasses],
  );

  const results = useMemo(() => {
    const scoped = db.students.filter(
      (s) => s.status === 'active' && accessibleClassMap.has(s.classId),
    );
    const q = normalizeVietnamese(query);
    if (!q) {
      return scoped.slice(0, 12);
    }
    return scoped
      .filter((s) => {
        const clsName = accessibleClassMap.get(s.classId) || '';
        const haystack = normalizeVietnamese(
          `${s.fullName} ${s.code} ${clsName} ${s.parentName} ${s.parentPhone}`,
        );
        return haystack.includes(q);
      })
      .slice(0, 16);
  }, [db.students, accessibleClassMap, query]);

  useEffect(() => {
    if (open) {
      setQuery('');
      setActiveIndex(0);
      setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (results.length > 0 ? (prev + 1) % results.length : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        results.length > 0 ? (prev - 1 + results.length) % results.length : 0,
      );
    } else if (e.key === 'Enter' && results[activeIndex]) {
      e.preventDefault();
      onSelectStudent(results[activeIndex]);
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-stone-950/50 backdrop-blur-xs flex items-start justify-center pt-16 sm:pt-24 px-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Tìm nhanh học sinh"
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-stone-200 dark:border-slate-800">
          <Search className="w-5 h-5 text-stone-400 dark:text-slate-500 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Gõ tên học sinh, mã HS, lớp hoặc SĐT phụ huynh (không cần dấu)..."
            className="flex-1 bg-transparent text-sm text-stone-900 dark:text-white placeholder:text-stone-400 dark:placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Đóng tìm kiếm"
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-stone-500 dark:text-slate-400 hover:bg-stone-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto divide-y divide-stone-100 dark:divide-slate-800/70">
          {results.length === 0 ? (
            <div className="py-10 px-6 text-center space-y-1">
              <p className="text-sm font-medium text-stone-700 dark:text-slate-200">
                Không tìm thấy học sinh phù hợp
              </p>
              <p className="text-xs text-stone-500 dark:text-slate-400">
                Thử gõ không dấu (VD: &ldquo;ha linh&rdquo;, &ldquo;8c1&rdquo;, hoặc 4 số cuối SĐT phụ huynh).
              </p>
            </div>
          ) : (
            results.map((student, idx) => {
              const clsName = accessibleClassMap.get(student.classId) || '—';
              const avg = getStudentOverallAverage(student.id, db.grades);
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={student.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => {
                    onSelectStudent(student);
                    onClose();
                  }}
                  className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-stone-100 dark:bg-slate-800/90'
                      : 'hover:bg-stone-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-9 h-9 rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-800 flex items-center justify-center text-stone-600 dark:text-slate-300 shrink-0">
                      <User className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-stone-900 dark:text-white truncate">
                        {student.fullName}
                      </p>
                      <p className="text-xs text-stone-500 dark:text-slate-400 truncate mt-0.5">
                        Lớp {clsName} · Mã {student.code}
                        {student.parentName ? ` · PH: ${student.parentName}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="font-mono-num text-xs font-semibold text-stone-900 dark:text-slate-100">
                      {avg !== null ? `ĐTB ${avg.toFixed(2)}` : 'Chưa có điểm'}
                    </p>
                    {student.parentPhone && (
                      <p className="font-mono-num text-[11px] text-stone-500 dark:text-slate-400 flex items-center justify-end gap-1 mt-0.5">
                        <Phone className="w-3 h-3" />
                        <span>{student.parentPhone}</span>
                      </p>
                    )}
                  </div>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2.5 border-t border-stone-200 dark:border-slate-800 bg-stone-50 dark:bg-slate-950/60 flex items-center justify-between text-[11px] text-stone-500 dark:text-slate-400">
          <span>↑↓ chọn học sinh · Enter mở Hồ sơ 360°</span>
          <span>Esc để đóng</span>
        </div>
      </div>
    </div>
  );
};
