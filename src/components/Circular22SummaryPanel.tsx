import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  RefreshCw,
  User,
} from 'lucide-react';
import type { AppDatabaseState, Classroom, Student } from '../types';
import {
  computeClassAnnualSummary,
  type Circular22Rating,
} from '../lib/circular22';
import { exportYearEndSummaryToExcel } from '../lib/excel';

interface Circular22SummaryPanelProps {
  db: AppDatabaseState;
  classroom: Classroom | undefined;
  savedComments?: Record<string, string>;
  onSaveComment?: (studentId: string, comment: string) => void;
  onResetComments?: (studentIds: string[]) => void;
  onOpenStudent360?: (student: Student) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

export const Circular22SummaryPanel: React.FC<Circular22SummaryPanelProps> = ({
  db,
  classroom,
  savedComments,
  onSaveComment,
  onResetComments,
  onOpenStudent360,
  onNotify,
}) => {
  const [filterMode, setFilterMode] = useState<'all' | 'borderline' | Circular22Rating>('all');
  const [localComments, setLocalComments] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const customComments = savedComments ?? localComments;

  const primaryColor = db.schoolConfig.primaryColor || '#3730A3';

  const rows = useMemo(() => {
    if (!classroom) return [];
    return computeClassAnnualSummary(db, classroom.id);
  }, [db, classroom]);

  const stats = useMemo(() => {
    const counts: Record<Circular22Rating, number> = {
      Tốt: 0,
      Khá: 0,
      Đạt: 0,
      'Chưa đạt': 0,
      'Chưa đủ điểm': 0,
    };
    let borderlineCount = 0;
    for (const r of rows) {
      counts[r.rating] += 1;
      if (r.borderlineHints.length > 0) borderlineCount += 1;
    }
    return { counts, borderlineCount };
  }, [rows]);

  const filteredRows = useMemo(() => {
    if (filterMode === 'all') return rows;
    if (filterMode === 'borderline') {
      return rows.filter((r) => r.borderlineHints.length > 0);
    }
    return rows.filter((r) => r.rating === filterMode);
  }, [rows, filterMode]);

  const getComment = (studentId: string, fallback: string) =>
    customComments[studentId] !== undefined ? customComments[studentId] : fallback;

  const handleResetComments = () => {
    if (onResetComments) {
      onResetComments(rows.map((r) => r.student.id));
    } else {
      setLocalComments({});
    }
    onNotify('info', 'Đã tái tạo toàn bộ nhận xét học bạ từ dữ liệu điểm và nhật ký mới nhất.');
  };

  const handleCopyComment = async (studentId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(studentId);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      onNotify('warning', 'Không thể sao chép tự động — hãy bôi đen nội dung ô nhận xét.');
    }
  };

  const handleExportExcel = async () => {
    if (!classroom || rows.length === 0) return;
    setExporting(true);
    try {
      await exportYearEndSummaryToExcel(
        rows.map((r) => {
          const attParts: string[] = [];
          if (r.unexcusedAbsences > 0) attParts.push(`Vắng KP ${r.unexcusedAbsences}`);
          if (r.lateCount > 0) attParts.push(`Muộn ${r.lateCount}`);
          return {
            studentCode: r.student.code,
            studentName: r.student.fullName,
            hk1Overall: r.hk1Overall,
            hk2Overall: r.hk2Overall,
            annualOverall: r.annualOverall,
            rating: r.rating,
            attendanceSummary: attParts.length > 0 ? attParts.join(', ') : 'Đi học đầy đủ',
            comment: getComment(r.student.id, r.suggestedComment),
          };
        }),
        classroom,
        db.schoolConfig.academicYear,
      );
      onNotify(
        'success',
        `Đã xuất bảng tổng kết & nhận xét học bạ lớp ${classroom.name} ra Excel (sẵn sàng dán vào SMAS / vnEdu).`,
      );
    } catch {
      onNotify('error', 'Không thể xuất tệp Excel tổng kết học bạ.');
    } finally {
      setExporting(false);
    }
  };

  if (!classroom) {
    return (
      <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-sm text-stone-500 dark:text-slate-400">
        Vui lòng chọn lớp học để xem bảng tổng kết Thông tư 22.
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header & Actions */}
      <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="font-display text-base font-bold text-stone-900 dark:text-white">
            Tổng kết Cả năm chuẩn Thông tư 22 & Nhận xét học bạ — Lớp {classroom.name}
          </h3>
          <p className="text-xs text-stone-500 dark:text-slate-400 mt-1">
            Công thức ĐTB môn Cả năm = (HK1 + 2 × HK2) / 3 · Nhận xét được tổng hợp ngoại tuyến 100% từ điểm số, nhật ký và chuyên cần.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleResetComments}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Tạo lại nhận xét</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExportExcel()}
            disabled={exporting || rows.length === 0}
            className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
            style={{ backgroundColor: primaryColor }}
          >
            <Download className="w-3.5 h-3.5" />
            <span>{exporting ? 'Đang xuất...' : 'Xuất Excel Học bạ (SMAS / vnEdu)'}</span>
          </button>
        </div>
      </div>

      {/* Tier Summary & Filter Controls */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {(
          [
            { key: 'Tốt', label: 'Mức Tốt', count: stats.counts['Tốt'], tone: 'text-emerald-700 dark:text-emerald-400' },
            { key: 'Khá', label: 'Mức Khá', count: stats.counts['Khá'], tone: 'text-indigo-700 dark:text-indigo-400' },
            { key: 'Đạt', label: 'Mức Đạt', count: stats.counts['Đạt'], tone: 'text-stone-900 dark:text-white' },
            { key: 'Chưa đạt', label: 'Chưa đạt', count: stats.counts['Chưa đạt'], tone: 'text-red-700 dark:text-red-400' },
            { key: 'borderline', label: 'Mấp mé cần kéo', count: stats.borderlineCount, tone: 'text-amber-700 dark:text-amber-400' },
          ] as const
        ).map((card) => {
          const active = filterMode === card.key;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => setFilterMode(active ? 'all' : card.key)}
              className={`rounded-xl border p-3.5 text-left transition-colors cursor-pointer ${
                active
                  ? 'border-indigo-500 bg-indigo-50/60 dark:bg-indigo-950/30'
                  : 'border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-stone-50 dark:hover:bg-slate-800/50'
              }`}
            >
              <p className="text-xs text-stone-500 dark:text-slate-400">{card.label}</p>
              <p className={`font-mono-num text-2xl font-bold mt-1 ${card.tone}`}>{card.count}</p>
              <p className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5">
                {active ? 'Đang lọc · Bấm để xem tất cả' : 'Bấm để lọc danh sách'}
              </p>
            </button>
          );
        })}
      </div>

      {/* Main Summary & Editable Report Card Comments Table */}
      <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-stone-50 dark:bg-slate-950/70 text-stone-500 dark:text-slate-400 border-b border-stone-200 dark:border-slate-800">
              <tr>
                <th className="text-left font-medium px-4 py-3 w-48">Học sinh</th>
                <th className="text-right font-medium px-3 py-3 whitespace-nowrap">ĐTB HK1</th>
                <th className="text-right font-medium px-3 py-3 whitespace-nowrap">ĐTB HK2</th>
                <th className="text-right font-medium px-3 py-3 whitespace-nowrap">Cả năm</th>
                <th className="text-left font-medium px-3 py-3 whitespace-nowrap">Xếp loại TT22</th>
                <th className="text-left font-medium px-4 py-3 min-w-[320px]">
                  Nhận xét học bạ cuối kỳ (Chỉnh sửa trực tiếp)
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
              {filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-stone-500 dark:text-slate-400">
                    Không có học sinh nào khớp bộ lọc đang chọn.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row) => {
                  const commentVal = getComment(row.student.id, row.suggestedComment);
                  return (
                    <tr key={row.student.id} className="align-top hover:bg-stone-50/50 dark:hover:bg-slate-800/30">
                      <td className="px-4 py-3">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="font-semibold text-stone-900 dark:text-white">
                              {row.student.fullName}
                            </p>
                            <p className="font-mono-num text-[11px] text-stone-500 dark:text-slate-400 mt-0.5">
                              {row.student.code}
                            </p>
                          </div>
                          {onOpenStudent360 && (
                            <button
                              type="button"
                              onClick={() => onOpenStudent360(row.student)}
                              title="Mở Hồ sơ 360°"
                              className="p-1.5 rounded-lg text-stone-400 hover:text-stone-800 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                            >
                              <User className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        {row.borderlineHints.length > 0 && (
                          <div className="mt-2 space-y-1">
                            {row.borderlineHints.slice(0, 2).map((hint) => (
                              <p
                                key={hint.subjectName}
                                className="text-[11px] text-amber-700 dark:text-amber-400 flex items-start gap-1 leading-snug"
                              >
                                <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                                <span>{hint.message}</span>
                              </p>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 text-right font-mono-num text-stone-700 dark:text-slate-300">
                        {row.hk1Overall !== null ? row.hk1Overall.toFixed(2) : '—'}
                      </td>
                      <td className="px-3 py-3 text-right font-mono-num text-stone-700 dark:text-slate-300">
                        {row.hk2Overall !== null ? row.hk2Overall.toFixed(2) : '—'}
                      </td>
                      <td className="px-3 py-3 text-right font-mono-num font-bold text-stone-950 dark:text-white">
                        {row.annualOverall !== null ? row.annualOverall.toFixed(2) : '—'}
                      </td>
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span
                          className={`font-semibold ${
                            row.rating === 'Tốt'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : row.rating === 'Khá'
                                ? 'text-indigo-700 dark:text-indigo-400'
                                : row.rating === 'Chưa đạt'
                                  ? 'text-red-700 dark:text-red-400'
                                  : 'text-stone-700 dark:text-slate-300'
                          }`}
                        >
                          {row.rating}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-start gap-2">
                          <textarea
                            rows={2}
                            value={commentVal}
                            onChange={(e) => {
                              if (onSaveComment) {
                                onSaveComment(row.student.id, e.target.value);
                              } else {
                                setLocalComments((prev) => ({
                                  ...prev,
                                  [row.student.id]: e.target.value,
                                }));
                              }
                            }}
                            className="flex-1 px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-stone-800 dark:text-slate-200 leading-relaxed focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                          />
                          <button
                            type="button"
                            onClick={() => void handleCopyComment(row.student.id, commentVal)}
                            title="Sao chép nhận xét"
                            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg border border-stone-200 dark:border-slate-700 text-stone-500 hover:text-stone-900 dark:hover:text-white hover:bg-stone-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                          >
                            {copiedId === row.student.id ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
