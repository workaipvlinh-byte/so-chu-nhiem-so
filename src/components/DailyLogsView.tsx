import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck,
  Check,
  CheckCircle2,
  ClipboardList,
  LayoutGrid,
  Loader2,
  Mic,
  MicOff,
  Plus,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  Trash2,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  AppDatabaseState,
  AttendanceRecord,
  AttendanceStatus,
  DailyLog,
  LogSentiment,
  Student,
  TeacherAccount,
} from '../types';
import { canResolveUrgentLog, getAccessibleClasses } from '../lib/rbac';
import {
  classifyDailyLogAI,
  classifyDailyLogLocal,
  parseBatchDailyLogsAI,
  type ParsedBatchLogItem,
} from '../lib/api';
import { formatDisplayDate, formatIsoDate } from '../lib/grades';
import { generateId } from '../lib/crypto';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import {
  DEFAULT_QUICK_PRESETS,
  type ClassSeatingConfig,
  type QuickLogPreset,
} from '../lib/teacherPrefs';
import { SeatingChartPanel } from './SeatingChartPanel';

interface SpeechRecognitionEventLike {
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [altIndex: number]: { transcript: string };
    };
  };
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

interface DailyLogsViewProps {
  db: AppDatabaseState;
  currentUser: TeacherAccount;
  controlledClassId?: string;
  initialViewMode?: 'logs' | 'attendance' | 'seating';
  quickPresets?: QuickLogPreset[];
  seatingByClass?: Record<string, ClassSeatingConfig>;
  onSelectClassId?: (classId: string) => void;
  onAddQuickPreset?: (label: string, template: string, sentiment: LogSentiment) => void;
  onDeleteQuickPreset?: (id: string) => void;
  onSaveSeatingConfig?: (classId: string, config: ClassSeatingConfig) => void;
  onOpenStudent360?: (student: Student) => void;
  onAddLog: (log: DailyLog) => void;
  onAddLogsBatch: (logs: DailyLog[]) => void;
  onUpdateLog: (log: DailyLog) => void;
  onDeleteLog: (logId: string) => void;
  onUpsertAttendance: (records: AttendanceRecord[]) => void;
  onOpenStudentReport: (studentId: string) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

const BATCH_EXAMPLE =
  'Hôm nay trong tiết học có em phát biểu tích cực giải đúng bài khó trên bảng; một số em nói chuyện riêng cần nhắc nhở; nhắc thêm bài tập về nhà cuối giờ.';

const ATTENDANCE_OPTIONS: {
  status: AttendanceStatus;
  label: string;
  shortLabel: string;
  activeClass: string;
}[] = [
  {
    status: 'present',
    label: 'Có mặt',
    shortLabel: 'Có mặt',
    activeClass:
      'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 font-semibold',
  },
  {
    status: 'late',
    label: 'Đi muộn',
    shortLabel: 'Muộn',
    activeClass:
      'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 font-semibold',
  },
  {
    status: 'excused',
    label: 'Vắng có phép',
    shortLabel: 'Có phép',
    activeClass:
      'border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 font-semibold',
  },
  {
    status: 'unexcused',
    label: 'Không phép',
    shortLabel: 'K.phép',
    activeClass:
      'border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-950/50 text-red-800 dark:text-red-300 font-semibold',
  },
];

export const DailyLogsView: React.FC<DailyLogsViewProps> = ({
  db,
  currentUser,
  controlledClassId,
  initialViewMode,
  quickPresets = DEFAULT_QUICK_PRESETS,
  seatingByClass = {},
  onSelectClassId,
  onAddQuickPreset,
  onDeleteQuickPreset,
  onSaveSeatingConfig,
  onOpenStudent360,
  onAddLog,
  onAddLogsBatch,
  onUpdateLog,
  onDeleteLog,
  onUpsertAttendance,
  onOpenStudentReport,
  onNotify,
}) => {
  const isOnline = useOnlineStatus();
  const accessibleClasses = useMemo(
    () => getAccessibleClasses(currentUser, db.classes),
    [currentUser, db.classes],
  );
  const accessibleClassIds = useMemo(
    () => new Set(accessibleClasses.map((c) => c.id)),
    [accessibleClasses],
  );

  // Top sub-tab: Daily AI Logs vs Daily 1-Tap Attendance vs Seating Chart
  const [viewMode, setViewMode] = useState<'logs' | 'attendance' | 'seating'>(
    initialViewMode || 'logs',
  );
  useEffect(() => {
    if (initialViewMode) setViewMode(initialViewMode);
  }, [initialViewMode]);

  // Composer mode: Single student vs AI Batch multi-student split
  const [entryMode, setEntryMode] = useState<'single' | 'batch'>('single');
  const [instantPresetSave, setInstantPresetSave] = useState(false);
  const [showAddPreset, setShowAddPreset] = useState(false);
  const [newPresetLabel, setNewPresetLabel] = useState('');
  const [newPresetTemplate, setNewPresetTemplate] = useState('');
  const [newPresetSentiment, setNewPresetSentiment] = useState<LogSentiment>('positive');

  const [selectedClassId, setSelectedClassIdState] = useState<string>(
    controlledClassId || currentUser.homeroomClassId || accessibleClasses[0]?.id || '',
  );
  useEffect(() => {
    if (controlledClassId && accessibleClasses.some((c) => c.id === controlledClassId)) {
      setSelectedClassIdState(controlledClassId);
    }
  }, [controlledClassId, accessibleClasses]);

  const setSelectedClassId = (id: string) => {
    setSelectedClassIdState(id);
    onSelectClassId?.(id);
  };
  const classStudents = useMemo(
    () => db.students.filter((s) => s.classId === selectedClassId && s.status === 'active'),
    [db.students, selectedClassId],
  );
  const [selectedStudentId, setSelectedStudentId] = useState<string>(classStudents[0]?.id || '');
  const [subjectName, setSubjectName] = useState<string>(
    db.subjects[0]?.name || 'Sinh hoạt lớp',
  );
  const [logDate, setLogDate] = useState<string>(formatIsoDate(new Date()));
  const [content, setContent] = useState<string>('');
  const [analyzing, setAnalyzing] = useState(false);
  const [syncingOffline, setSyncingOffline] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  // Batch AI parsed preview items
  const [batchPreview, setBatchPreview] = useState<ParsedBatchLogItem[]>([]);

  // Voice-to-Log (Web Speech API)
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const [isListening, setIsListening] = useState(false);

  // Attendance state
  const [attendanceDate, setAttendanceDate] = useState<string>(formatIsoDate(new Date()));
  const [attendanceNotes, setAttendanceNotes] = useState<Record<string, string>>({});

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterClassId, setFilterClassId] = useState<string>('all');
  const [filterSentiment, setFilterSentiment] = useState<'all' | LogSentiment>('all');
  const [filterUrgentOnly, setFilterUrgentOnly] = useState(false);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
    };
  }, []);

  // Keep selected student synced when class changes
  const effectiveStudentId = useMemo(() => {
    if (classStudents.some((s) => s.id === selectedStudentId)) return selectedStudentId;
    return classStudents[0]?.id || '';
  }, [classStudents, selectedStudentId]);

  // Smart Vietnamese auto-detect class & student name from typed observation
  const handleContentChange = (val: string) => {
    setContent(val);
    setAiError(null);
    const lower = val.toLowerCase();
    const normTokens = lower
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
    const normFull = normTokens.join(' ');

    const matchedClass = accessibleClasses.find((c) => lower.includes(c.name.toLowerCase()));
    const targetClassId = matchedClass ? matchedClass.id : selectedClassId;
    if (matchedClass && matchedClass.id !== selectedClassId) {
      setSelectedClassId(matchedClass.id);
    }

    if (entryMode === 'single') {
      const candidates = db.students.filter(
        (s) =>
          s.status === 'active' &&
          (matchedClass ? s.classId === targetClassId : accessibleClassIds.has(s.classId)),
      );
      const matchedStudent = candidates.find((s) => {
        const normName = s.fullName
          .toLowerCase()
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/đ/g, 'd')
          .trim();
        const parts = normName.split(/\s+/).filter(Boolean);
        const lastTwo = parts.slice(-2).join(' ');
        const lastOne = parts[parts.length - 1] || '';
        return (
          (normName.length >= 4 && normFull.includes(normName)) ||
          (lastTwo.length >= 4 && normFull.includes(lastTwo)) ||
          (lastOne.length >= 3 && normTokens.includes(lastOne))
        );
      });
      if (matchedStudent) {
        if (matchedStudent.classId !== selectedClassId) {
          setSelectedClassId(matchedStudent.classId);
        }
        setSelectedStudentId(matchedStudent.id);
      }
    }
  };

  const handleToggleVoice = () => {
    if (isListening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      setIsListening(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      onNotify(
        'warning',
        'Trình duyệt hiện tại chưa hỗ trợ nhập giọng nói tiếng Việt. Khuyến nghị dùng Chrome hoặc Edge.',
      );
      return;
    }

    try {
      const recognition = new SpeechRec();
      recognition.lang = 'vi-VN';
      recognition.continuous = true;
      recognition.interimResults = false;

      recognition.onresult = (event) => {
        let spoken = '';
        for (let i = 0; i < event.results.length; i++) {
          if (event.results[i]?.isFinal) {
            spoken += `${event.results[i][0]?.transcript || ''} `;
          }
        }
        const cleaned = spoken.trim();
        if (cleaned) {
          setContent((prev) => {
            const nextVal = prev.trim() ? `${prev.trim()} ${cleaned}` : cleaned;
            return nextVal;
          });
        }
      };

      recognition.onerror = (ev) => {
        setIsListening(false);
        if (ev.error === 'not-allowed') {
          onNotify('warning', 'Vui lòng cấp quyền truy cập micro để đọc ghi nhận bằng giọng nói.');
        } else if (ev.error !== 'aborted') {
          onNotify('info', 'Đã dừng nhận diện giọng nói.');
        }
      };

      recognition.onend = () => {
        setIsListening(false);
      };

      recognitionRef.current = recognition;
      recognition.start();
      setIsListening(true);
      onNotify('info', 'Đang nghe giọng nói tiếng Việt... Hãy đọc nhận xét của bạn.');
    } catch {
      setIsListening(false);
      onNotify('error', 'Không thể khởi động micro trên thiết bị này.');
    }
  };

  const handleSubmitLog = async (e: React.FormEvent) => {
    e.preventDefault();
    setAiError(null);
    const trimmed = content.trim();
    if (!trimmed) {
      onNotify('warning', 'Vui lòng nhập hoặc đọc nội dung ghi nhận học sinh.');
      return;
    }

    const cls = db.classes.find((c) => c.id === selectedClassId);
    if (!cls) {
      onNotify('warning', 'Vui lòng chọn lớp học trước khi lưu.');
      return;
    }

    // Batch multi-student AI splitting mode
    if (entryMode === 'batch') {
      if (classStudents.length === 0) {
        onNotify('warning', 'Lớp này chưa có học sinh để AI đối chiếu.');
        return;
      }
      setAnalyzing(true);
      try {
        const result = await parseBatchDailyLogsAI({
          content: trimmed,
          className: cls.name,
          subjectName,
          students: classStudents.map((s) => ({ id: s.id, fullName: s.fullName })),
        });
        if (!result.items || result.items.length === 0) {
          onNotify(
            'warning',
            `AI chưa nhận diện được tên học sinh nào thuộc lớp ${cls.name} trong đoạn ghi chú. Hãy kiểm tra lại tên lớp hoặc tên học sinh.`,
          );
          return;
        }
        setBatchPreview(result.items);
        onNotify(
          'success',
          `AI đã tách thành công ${result.items.length} học sinh. Kiểm tra và bấm "Lưu tất cả".`,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi kết nối AI';
        setAiError(msg);
        onNotify('error', msg);
      } finally {
        setAnalyzing(false);
      }
      return;
    }

    // Single student mode
    const student = db.students.find((s) => s.id === effectiveStudentId);
    if (!student) {
      onNotify('warning', 'Vui lòng chọn học sinh trước khi lưu.');
      return;
    }

    setAnalyzing(true);
    try {
      const aiResult = await classifyDailyLogAI({
        content: trimmed,
        studentName: student.fullName,
        className: cls.name,
        subjectName,
      });

      const newLog: DailyLog = {
        id: generateId('log'),
        studentId: student.id,
        classId: cls.id,
        teacherId: currentUser.id,
        teacherName: currentUser.fullName,
        subjectName,
        date: logDate,
        createdAt: new Date().toISOString(),
        content: trimmed,
        aiStatus: 'analyzed',
        sentiment: aiResult.sentiment,
        urgentAction: aiResult.urgentAction,
        urgencyReason: aiResult.urgencyReason,
        category: aiResult.category,
        suggestedAction: aiResult.suggestedAction,
        resolutionStatus: aiResult.sentiment === 'positive' ? 'resolved' : 'open',
        resolvedNote: '',
      };

      onAddLog(newLog);
      setContent('');
      onNotify(
        aiResult.urgentAction ? 'warning' : 'success',
        aiResult.urgentAction
          ? `Đã lưu & AI đánh dấu CẦN XỬ LÝ NGAY cho em ${student.fullName}.`
          : `Đã lưu & AI phân loại (${aiResult.sentiment === 'positive' ? 'Tích cực' : aiResult.sentiment === 'negative' ? 'Cần lưu ý' : 'Trung tính'}).`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi kết nối AI';
      if (msg === 'OFFLINE' || !navigator.onLine) {
        const queuedLog: DailyLog = {
          id: generateId('log'),
          studentId: student.id,
          classId: cls.id,
          teacherId: currentUser.id,
          teacherName: currentUser.fullName,
          subjectName,
          date: logDate,
          createdAt: new Date().toISOString(),
          content: trimmed,
          aiStatus: 'pending_offline',
          sentiment: 'neutral',
          urgentAction: false,
          urgencyReason: 'Đang chờ kết nối mạng để AI phân loại tự động.',
          category: 'Chờ phân tích AI',
          suggestedAction: 'Nhấn "Phân tích AI ngay" khi có kết nối mạng.',
          resolutionStatus: 'open',
          resolvedNote: '',
        };
        onAddLog(queuedLog);
        setContent('');
        onNotify('info', 'Thiết bị đang ngoại tuyến — đã lưu cục bộ vào hàng chờ phân tích AI.');
      } else {
        setAiError(msg);
        const fallbackSavedLog: DailyLog = {
          id: generateId('log'),
          studentId: student.id,
          classId: cls.id,
          teacherId: currentUser.id,
          teacherName: currentUser.fullName,
          subjectName,
          date: logDate,
          createdAt: new Date().toISOString(),
          content: trimmed,
          aiStatus: 'error',
          sentiment: 'neutral',
          urgentAction: false,
          urgencyReason: 'Chưa thể gọi AI lúc này — có thể bấm phân tích lại.',
          category: 'Chưa phân loại AI',
          suggestedAction: 'Kiểm tra kết nối hoặc bấm nút Phân tích lại bằng AI.',
          resolutionStatus: 'open',
          resolvedNote: '',
        };
        onAddLog(fallbackSavedLog);
        setContent('');
        onNotify('error', `Đã lưu ghi nhận nhưng AI chưa phản hồi: ${msg}`);
      }
    } finally {
      setAnalyzing(false);
    }
  };

  const handleSaveLocalLanLog = async () => {
    setAiError(null);
    const trimmed = content.trim();
    if (!trimmed) {
      onNotify('warning', 'Vui lòng nhập nội dung ghi nhận học sinh.');
      return;
    }
    const student = db.students.find((s) => s.id === effectiveStudentId);
    const cls = db.classes.find((c) => c.id === selectedClassId);
    if (!student || !cls) {
      onNotify('warning', 'Vui lòng chọn lớp và học sinh trước khi lưu.');
      return;
    }

    setAnalyzing(true);
    try {
      const localResult = await classifyDailyLogLocal({ content: trimmed });
      const newLog: DailyLog = {
        id: generateId('log'),
        studentId: student.id,
        classId: cls.id,
        teacherId: currentUser.id,
        teacherName: currentUser.fullName,
        subjectName,
        date: logDate,
        createdAt: new Date().toISOString(),
        content: trimmed,
        aiStatus: 'analyzed',
        sentiment: localResult.sentiment,
        urgentAction: localResult.urgentAction,
        urgencyReason: localResult.urgencyReason,
        category: localResult.category,
        suggestedAction: localResult.suggestedAction,
        resolutionStatus: localResult.sentiment === 'positive' ? 'resolved' : 'open',
        resolvedNote: '',
      };
      onAddLog(newLog);
      setContent('');
      onNotify(
        localResult.urgentAction ? 'warning' : 'success',
        localResult.urgentAction
          ? `Đã lưu & bộ quy tắc nội bộ LAN đánh dấu CẦN XỬ LÝ NGAY cho em ${student.fullName}.`
          : `Đã lưu & phân loại nội bộ LAN không cần Internet cho em ${student.fullName}.`,
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Không thể kết nối máy chủ LAN.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleConfirmBatchSave = () => {
    if (batchPreview.length === 0 || !selectedClassId) return;
    const now = new Date().toISOString();
    const newLogs: DailyLog[] = batchPreview.map((item) => ({
      id: generateId('log'),
      studentId: item.studentId,
      classId: selectedClassId,
      teacherId: currentUser.id,
      teacherName: currentUser.fullName,
      subjectName,
      date: logDate,
      createdAt: now,
      content: item.content,
      aiStatus: 'analyzed',
      sentiment: item.sentiment,
      urgentAction: item.urgentAction,
      urgencyReason: item.urgencyReason,
      category: item.category,
      suggestedAction: item.suggestedAction,
      resolutionStatus: item.sentiment === 'positive' ? 'resolved' : 'open',
      resolvedNote: '',
    }));

    onAddLogsBatch(newLogs);
    setBatchPreview([]);
    setContent('');
    onNotify('success', `Đã lưu đồng loạt ${newLogs.length} ghi nhận học sinh đã phân loại AI.`);
  };

  const pendingLogs = useMemo(
    () =>
      db.dailyLogs.filter(
        (l) =>
          accessibleClassIds.has(l.classId) &&
          (l.aiStatus === 'pending_offline' || l.aiStatus === 'error'),
      ),
    [db.dailyLogs, accessibleClassIds],
  );

  const handleAnalyzePending = async (targetLog?: DailyLog) => {
    if (!isOnline) {
      onNotify('warning', 'Cần kết nối mạng để thực hiện phân tích AI.');
      return;
    }
    const items = targetLog ? [targetLog] : pendingLogs;
    if (items.length === 0) return;

    setSyncingOffline(true);
    let successCount = 0;
    try {
      for (const item of items) {
        const student = db.students.find((s) => s.id === item.studentId);
        const cls = db.classes.find((c) => c.id === item.classId);
        if (!student || !cls) continue;
        const aiResult = await classifyDailyLogAI({
          content: item.content,
          studentName: student.fullName,
          className: cls.name,
          subjectName: item.subjectName,
        });
        onUpdateLog({
          ...item,
          aiStatus: 'analyzed',
          sentiment: aiResult.sentiment,
          urgentAction: aiResult.urgentAction,
          urgencyReason: aiResult.urgencyReason,
          category: aiResult.category,
          suggestedAction: aiResult.suggestedAction,
          resolutionStatus: aiResult.sentiment === 'positive' ? 'resolved' : item.resolutionStatus,
        });
        successCount++;
      }
      onNotify('success', `AI đã phân tích thành công ${successCount} ghi nhận.`);
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Không thể phân tích AI lúc này.',
      );
    } finally {
      setSyncingOffline(false);
    }
  };

  // Attendance helpers
  const attendanceMap = useMemo(() => {
    const map = new Map<string, AttendanceRecord>();
    for (const rec of db.attendance || []) {
      if (rec.classId === selectedClassId && rec.date === attendanceDate) {
        map.set(rec.studentId, rec);
      }
    }
    return map;
  }, [db.attendance, selectedClassId, attendanceDate]);

  const attendanceCounts = useMemo(() => {
    let present = 0;
    let late = 0;
    let excused = 0;
    let unexcused = 0;
    for (const s of classStudents) {
      const rec = attendanceMap.get(s.id);
      if (!rec) continue;
      if (rec.status === 'present') present++;
      else if (rec.status === 'late') late++;
      else if (rec.status === 'excused') excused++;
      else if (rec.status === 'unexcused') unexcused++;
    }
    return { present, late, excused, unexcused, unmarked: classStudents.length - (present + late + excused + unexcused) };
  }, [classStudents, attendanceMap]);

  const handleSetAttendance = (studentId: string, status: AttendanceStatus, customNote?: string) => {
    if (!selectedClassId) return;
    const existing = attendanceMap.get(studentId);
    const note = customNote !== undefined ? customNote : (attendanceNotes[studentId] ?? existing?.note ?? '');
    const record: AttendanceRecord = {
      id: existing?.id || `att_${studentId}_${attendanceDate}`,
      studentId,
      classId: selectedClassId,
      date: attendanceDate,
      status,
      note,
      updatedBy: currentUser.fullName,
      updatedAt: new Date().toISOString(),
    };
    onUpsertAttendance([record]);
  };

  const handleMarkAllPresent = () => {
    if (!selectedClassId || classStudents.length === 0) return;
    const now = new Date().toISOString();
    const records: AttendanceRecord[] = classStudents.map((s) => {
      const existing = attendanceMap.get(s.id);
      return {
        id: existing?.id || `att_${s.id}_${attendanceDate}`,
        studentId: s.id,
        classId: selectedClassId,
        date: attendanceDate,
        status: existing ? existing.status : 'present',
        note: existing?.note || '',
        updatedBy: currentUser.fullName,
        updatedAt: now,
      };
    });
    // If all were already marked, allow forcing everyone to 'present'
    const allAlreadyMarked = classStudents.every((s) => attendanceMap.has(s.id));
    const finalRecords = allAlreadyMarked
      ? records.map((r) => ({ ...r, status: 'present' as AttendanceStatus }))
      : records;

    onUpsertAttendance(finalRecords);
    onNotify(
      'success',
      allAlreadyMarked
        ? `Đã đánh dấu tất cả ${classStudents.length} học sinh có mặt ngày ${formatDisplayDate(attendanceDate)}.`
        : `Đã đánh dấu có mặt cho các học sinh chưa điểm danh ngày ${formatDisplayDate(attendanceDate)}.`,
    );
  };

  const filteredLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return db.dailyLogs
      .filter((l) => accessibleClassIds.has(l.classId))
      .filter((l) => (filterClassId === 'all' ? true : l.classId === filterClassId))
      .filter((l) => (filterSentiment === 'all' ? true : l.sentiment === filterSentiment))
      .filter((l) => (filterUrgentOnly ? l.urgentAction : true))
      .filter((l) => {
        if (!q) return true;
        const studentName = db.students.find((s) => s.id === l.studentId)?.fullName.toLowerCase() || '';
        const className = db.classes.find((c) => c.id === l.classId)?.name.toLowerCase() || '';
        return (
          studentName.includes(q) ||
          className.includes(q) ||
          l.content.toLowerCase().includes(q) ||
          l.category.toLowerCase().includes(q) ||
          l.teacherName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [
    db.dailyLogs,
    db.students,
    db.classes,
    accessibleClassIds,
    filterClassId,
    filterSentiment,
    filterUrgentOnly,
    searchQuery,
  ]);

  const primaryColor = db.schoolConfig.primaryColor || '#3730A3';

  return (
    <div className="space-y-6">
      {/* Sub-module Switcher: Nhật ký AI | Điểm danh ngày */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center p-1 rounded-xl bg-stone-200/70 dark:bg-slate-800 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setViewMode('logs')}
            className={`min-h-[38px] px-4 py-2 rounded-lg flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer ${
              viewMode === 'logs'
                ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-white shadow-xs'
                : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
            }`}
          >
            <ClipboardList className="w-4 h-4" />
            <span>Nhật ký AI &amp; Giọng nói</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('attendance')}
            className={`min-h-[38px] px-4 py-2 rounded-lg flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer ${
              viewMode === 'attendance'
                ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-white shadow-xs'
                : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
            }`}
          >
            <CalendarCheck className="w-4 h-4" />
            <span>Điểm danh ngày (1 chạm)</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('seating')}
            className={`min-h-[38px] px-4 py-2 rounded-lg flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer ${
              viewMode === 'seating'
                ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-white shadow-xs'
                : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
            }`}
          >
            <LayoutGrid className="w-4 h-4" />
            <span>Sơ đồ chỗ ngồi &amp; Gọi bài</span>
          </button>
        </div>

        {!isOnline && (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
            <WifiOff className="w-3.5 h-3.5" />
            Đang ngoại tuyến (lưu cục bộ)
          </span>
        )}
      </div>

      {/* VIEW 3: INTERACTIVE SEATING CHART & SMART RANDOM PICKER */}
      {viewMode === 'seating' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={selectedClassId}
              onChange={(e) => setSelectedClassId(e.target.value)}
              className="min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 text-sm font-semibold text-stone-900 dark:text-slate-100"
            >
              {accessibleClasses.map((c) => (
                <option key={c.id} value={c.id}>
                  Lớp {c.name}
                </option>
              ))}
            </select>
            <select
              value={subjectName}
              onChange={(e) => setSubjectName(e.target.value)}
              className="min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm text-stone-900 dark:text-slate-100"
            >
              {db.subjects.map((sub) => (
                <option key={sub.id} value={sub.name}>
                  {sub.name}
                </option>
              ))}
              <option value="Sinh hoạt lớp">Sinh hoạt lớp</option>
            </select>
          </div>
          <SeatingChartPanel
            db={db}
            currentUser={currentUser}
            classId={selectedClassId}
            subjectName={subjectName}
            seatingConfig={seatingByClass[selectedClassId]}
            onSaveSeatingConfig={(cid, cfg) => onSaveSeatingConfig?.(cid, cfg)}
            onAddLog={onAddLog}
            onUpsertAttendance={onUpsertAttendance}
            onOpenStudent360={(stu) =>
              onOpenStudent360 ? onOpenStudent360(stu) : onOpenStudentReport(stu.id)
            }
            onNotify={onNotify}
          />
        </div>
      )}

      {/* VIEW 1: AI DAILY LOGS + VOICE + MULTI-STUDENT BATCH */}
      {viewMode === 'logs' && (
        <>
          <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-stone-200/80 dark:border-slate-800">
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold text-stone-900 dark:text-white">
                  Cập nhật ghi nhận học sinh trong ngày
                </h2>
                <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
                  Gõ hoặc đọc bằng giọng nói tiếng Việt — AI phân loại Tốt/Xấu, cảnh báo xử lý ngay hoặc tự tách nhiều học sinh từ 1 đoạn văn.
                </p>
              </div>

              <div className="inline-flex items-center p-1 rounded-xl bg-stone-100 dark:bg-slate-800 text-xs font-medium self-start">
                <button
                  type="button"
                  onClick={() => {
                    setEntryMode('single');
                    setBatchPreview([]);
                    setAiError(null);
                  }}
                  className={`min-h-[34px] px-3 py-1.5 rounded-lg whitespace-nowrap transition-colors cursor-pointer ${
                    entryMode === 'single'
                      ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-white shadow-xs font-semibold'
                      : 'text-stone-600 dark:text-slate-400'
                  }`}
                >
                  Ghi 1 học sinh
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEntryMode('batch');
                    setAiError(null);
                  }}
                  className={`min-h-[34px] px-3 py-1.5 rounded-lg flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                    entryMode === 'batch'
                      ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-white shadow-xs font-semibold'
                      : 'text-stone-600 dark:text-slate-400'
                  }`}
                >
                  <Users className="w-3.5 h-3.5" />
                  <span>AI tách nhiều học sinh</span>
                </button>
              </div>
            </div>

            <form onSubmit={handleSubmitLog} className="mt-4 space-y-4">
              <div
                className={`grid grid-cols-1 sm:grid-cols-2 ${
                  entryMode === 'single' ? 'lg:grid-cols-4' : 'lg:grid-cols-3'
                } gap-3`}
              >
                <div>
                  <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                    Lớp học
                  </label>
                  <select
                    value={selectedClassId}
                    onChange={(e) => {
                      setSelectedClassId(e.target.value);
                      setBatchPreview([]);
                    }}
                    className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-stone-900 dark:text-slate-100"
                  >
                    {accessibleClasses.map((c) => (
                      <option key={c.id} value={c.id}>
                        Lớp {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                {entryMode === 'single' && (
                  <div>
                    <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                      Học sinh
                    </label>
                    <select
                      value={effectiveStudentId}
                      onChange={(e) => setSelectedStudentId(e.target.value)}
                      className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-stone-900 dark:text-slate-100"
                    >
                      {classStudents.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.fullName} ({s.code})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                    Môn / Tiết học
                  </label>
                  <select
                    value={subjectName}
                    onChange={(e) => setSubjectName(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm text-stone-900 dark:text-slate-100"
                  >
                    {db.subjects.map((sub) => (
                      <option key={sub.id} value={sub.name}>
                        {sub.name}
                      </option>
                    ))}
                    <option value="Sinh hoạt lớp">Sinh hoạt lớp</option>
                    <option value="Ngoại khóa / Kỷ luật chung">Ngoại khóa / Kỷ luật chung</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                    Ngày ghi nhận
                  </label>
                  <input
                    type="date"
                    value={logDate}
                    onChange={(e) => setLogDate(e.target.value)}
                    className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono-num text-stone-900 dark:text-slate-100"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="daily-log-textarea"
                    className="block text-xs font-medium text-stone-600 dark:text-slate-400"
                  >
                    {entryMode === 'batch'
                      ? 'Nhập hoặc đọc đoạn nhận xét gộp nhiều học sinh trong lớp'
                      : 'Nội dung nhận xét chi tiết'}
                  </label>
                  <button
                    type="button"
                    onClick={handleToggleVoice}
                    className={`min-h-[34px] px-3 py-1 rounded-lg border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors cursor-pointer ${
                      isListening
                        ? 'border-red-300 dark:border-red-700 bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300'
                        : 'border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-800 text-stone-700 dark:text-slate-200 hover:bg-stone-100 dark:hover:bg-slate-700'
                    }`}
                  >
                    {isListening ? (
                      <>
                        <MicOff className="w-3.5 h-3.5" />
                        <span>Đang nghe... Bấm để dừng</span>
                      </>
                    ) : (
                      <>
                        <Mic className="w-3.5 h-3.5" />
                        <span>Đọc bằng giọng nói</span>
                      </>
                    )}
                  </button>
                </div>
                <textarea
                  id="daily-log-textarea"
                  rows={3}
                  value={content}
                  onChange={(e) => handleContentChange(e.target.value)}
                  placeholder={
                    entryMode === 'batch'
                      ? 'Ví dụ: Hôm nay em Hà Linh phát biểu tích cực; em Minh Quân nói chuyện riêng nhiều lần trong giờ; em Gia Bảo thiếu bài tập về nhà...'
                      : 'Ví dụ: Em Hà Linh lớp 8C1 phát biểu ý kiến tích cực... hoặc Em Quân nói chuyện riêng nhiều lần trong giờ...'
                  }
                  className="w-full rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-stone-900 dark:text-slate-100 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
                />
              </div>

              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-stone-600 dark:text-slate-300">
                      Thẻ nhận xét 1 chạm:
                    </span>
                    {entryMode === 'single' && (
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-stone-500 dark:text-slate-400 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={instantPresetSave}
                          onChange={(e) => setInstantPresetSave(e.target.checked)}
                          className="rounded border-stone-300 text-indigo-600 focus:ring-indigo-500"
                        />
                        <span>Bấm thẻ là lưu ngay không cần xác nhận</span>
                      </label>
                    )}
                  </div>
                  {entryMode === 'single' && onAddQuickPreset && (
                    <button
                      type="button"
                      onClick={() => setShowAddPreset((v) => !v)}
                      className="text-xs font-medium text-stone-600 dark:text-slate-300 hover:text-stone-950 dark:hover:text-white flex items-center gap-1 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{showAddPreset ? 'Đóng' : 'Thêm thẻ của tôi'}</span>
                    </button>
                  )}
                </div>

                {entryMode === 'batch' ? (
                  <button
                    type="button"
                    onClick={() => handleContentChange(BATCH_EXAMPLE)}
                    className="text-xs px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-stone-600 dark:text-slate-300 hover:bg-stone-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    Chèn câu gợi ý tách nhiều học sinh
                  </button>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {quickPresets.map((preset) => {
                      const activeStu = classStudents.find((s) => s.id === effectiveStudentId);
                      return (
                        <div key={preset.id} className="inline-flex items-center">
                          <button
                            type="button"
                            onClick={() => {
                              const stuName = activeStu?.fullName || 'học sinh';
                              const filled = preset.template.replace(/\{name\}/g, stuName);
                              if (instantPresetSave && activeStu && selectedClassId) {
                                onAddLog({
                                  id: generateId('log'),
                                  studentId: activeStu.id,
                                  classId: selectedClassId,
                                  teacherId: currentUser.id,
                                  teacherName: currentUser.fullName,
                                  subjectName,
                                  date: logDate,
                                  createdAt: new Date().toISOString(),
                                  content: filled,
                                  aiStatus: 'analyzed',
                                  sentiment: preset.sentiment,
                                  urgentAction: Boolean(preset.urgentAction),
                                  urgencyReason: preset.urgentAction
                                    ? 'Đánh dấu ưu tiên từ thẻ ghi nhận 1 chạm.'
                                    : '',
                                  category: preset.category,
                                  suggestedAction:
                                    preset.sentiment === 'positive'
                                      ? 'Khen ngợi trước lớp.'
                                      : 'Nhắc nhở và theo dõi tiến bộ.',
                                  resolutionStatus: preset.urgentAction ? 'open' : 'resolved',
                                  resolvedNote: '',
                                });
                                onNotify('success', `Đã lưu nhanh "${preset.label}" cho em ${activeStu.fullName}.`);
                              } else {
                                handleContentChange(filled);
                              }
                            }}
                            className={`text-xs px-2.5 py-1.5 rounded-lg border transition-colors cursor-pointer ${
                              preset.sentiment === 'positive'
                                ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/25 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100/70'
                                : 'border-amber-200 dark:border-amber-900/60 bg-amber-50/50 dark:bg-amber-950/25 text-amber-800 dark:text-amber-300 hover:bg-amber-100/70'
                            }`}
                          >
                            {preset.label}
                          </button>
                          {onDeleteQuickPreset && quickPresets.length > 2 && !preset.id.startsWith('pre_pos_') && !preset.id.startsWith('pre_neg_') && (
                            <button
                              type="button"
                              onClick={() => onDeleteQuickPreset(preset.id)}
                              aria-label="Xóa thẻ mẫu"
                              className="ml-0.5 p-1 text-stone-400 hover:text-red-600 cursor-pointer"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {showAddPreset && onAddQuickPreset && (
                  <div className="rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50/70 dark:bg-slate-950/50 p-3 grid sm:grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      value={newPresetLabel}
                      onChange={(e) => setNewPresetLabel(e.target.value)}
                      placeholder="Tên thẻ (VD: + Viết chữ đẹp)"
                      className="sm:col-span-3 min-h-[36px] px-2.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                    <input
                      type="text"
                      value={newPresetTemplate}
                      onChange={(e) => setNewPresetTemplate(e.target.value)}
                      placeholder="Nội dung (dùng {name} cho tên HS)..."
                      className="sm:col-span-5 min-h-[36px] px-2.5 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    />
                    <select
                      value={newPresetSentiment}
                      onChange={(e) => setNewPresetSentiment(e.target.value as LogSentiment)}
                      className="sm:col-span-2 min-h-[36px] px-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                    >
                      <option value="positive">Tích cực</option>
                      <option value="negative">Cần lưu ý</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => {
                        if (!newPresetLabel.trim() || !newPresetTemplate.trim()) return;
                        onAddQuickPreset(newPresetLabel, newPresetTemplate, newPresetSentiment);
                        setNewPresetLabel('');
                        setNewPresetTemplate('');
                        setShowAddPreset(false);
                        onNotify('success', 'Đã thêm thẻ nhận xét nhanh của riêng bạn.');
                      }}
                      className="sm:col-span-2 min-h-[36px] px-3 rounded-lg text-xs font-semibold text-white cursor-pointer"
                      style={{ backgroundColor: primaryColor }}
                    >
                      Lưu thẻ
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3">

                <div className="flex flex-wrap items-center gap-2">
                  {entryMode === 'single' && (
                    <button
                      type="button"
                      disabled={analyzing || !content.trim()}
                      onClick={() => void handleSaveLocalLanLog()}
                      className="min-h-[44px] px-4 py-2.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-800 text-xs sm:text-sm font-semibold text-stone-800 dark:text-slate-100 hover:bg-stone-100 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      Lưu nội bộ LAN
                    </button>
                  )}
                  <button
                    type="submit"
                    disabled={analyzing || !content.trim()}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-semibold text-white flex items-center gap-2 whitespace-nowrap shrink-0 hover:opacity-95 disabled:opacity-50 transition-opacity cursor-pointer"
                    style={{ backgroundColor: primaryColor }}
                  >
                    {analyzing ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>{entryMode === 'batch' ? 'AI đang tách học sinh...' : 'AI đang phân loại...'}</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        <span>
                          {entryMode === 'batch' ? 'AI tách & phân loại đồng loạt' : 'Lưu & Phân loại AI'}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {aiError && (
                <div
                  role="alert"
                  className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300"
                >
                  {aiError}
                </div>
              )}
            </form>

            {/* Batch Extraction Preview Panel */}
            {batchPreview.length > 0 && (
              <div className="mt-5 pt-5 border-t border-stone-200 dark:border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-stone-900 dark:text-white">
                      Xem trước kết quả AI tách ({batchPreview.length} học sinh)
                    </h3>
                    <p className="text-xs text-stone-500 dark:text-slate-400">
                      Kiểm tra lại từng học sinh trước khi lưu đồng loạt vào sổ nhật ký
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setBatchPreview([])}
                      className="min-h-[38px] px-3 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-medium text-stone-600 dark:text-slate-300 cursor-pointer"
                    >
                      Hủy
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmBatchSave}
                      className="min-h-[38px] px-4 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                      style={{ backgroundColor: primaryColor }}
                    >
                      <Check className="w-4 h-4" />
                      <span>Lưu tất cả {batchPreview.length} ghi nhận</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-2.5">
                  {batchPreview.map((item, idx) => (
                    <div
                      key={`${item.studentId}_${idx}`}
                      className="rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50/70 dark:bg-slate-950/60 p-3.5 flex items-start justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span className="font-semibold text-stone-900 dark:text-white">
                            {item.studentName}
                          </span>
                          <span className="text-stone-400">·</span>
                          <span
                            className={`font-semibold ${
                              item.sentiment === 'positive'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : item.sentiment === 'negative'
                                  ? 'text-amber-700 dark:text-amber-400'
                                  : 'text-stone-600 dark:text-slate-400'
                            }`}
                          >
                            {item.sentiment === 'positive'
                              ? 'Tích cực'
                              : item.sentiment === 'negative'
                                ? 'Cần lưu ý'
                                : 'Trung tính'}
                          </span>
                          {item.urgentAction && (
                            <>
                              <span className="text-stone-400">·</span>
                              <span className="font-semibold text-red-700 dark:text-red-400 inline-flex items-center gap-1">
                                <AlertTriangle className="w-3 h-3" />
                                Cần xử lý ngay
                              </span>
                            </>
                          )}
                          <span className="text-stone-400">·</span>
                          <span className="text-stone-500 dark:text-slate-400">{item.category}</span>
                        </div>
                        <p className="text-sm text-stone-800 dark:text-slate-100">{item.content}</p>
                        <p className="text-xs text-stone-500 dark:text-slate-400">
                          Đề xuất AI: {item.suggestedAction}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setBatchPreview((prev) => prev.filter((_, i) => i !== idx))
                        }
                        aria-label="Bỏ mục này"
                        className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg text-stone-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer shrink-0"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Pending Offline Queue Banner */}
          {pendingLogs.length > 0 && (
            <div className="rounded-2xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-sm text-amber-900 dark:text-amber-200">
                Có <strong className="font-mono-num">{pendingLogs.length}</strong> ghi nhận chưa được phân loại AI (do lưu ngoại tuyến hoặc gián đoạn mạng).
              </div>
              <button
                type="button"
                disabled={syncingOffline || !isOnline}
                onClick={() => void handleAnalyzePending()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-700 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:bg-amber-800 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingOffline ? 'animate-spin' : ''}`} />
                <span>{syncingOffline ? 'Đang phân tích...' : 'Phân tích AI ngay'}</span>
              </button>
            </div>
          )}

          {/* Filters & Log Feed */}
          <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-stone-200/80 dark:border-slate-800 flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="relative flex-1 max-w-md">
                <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm tên học sinh, lớp, nội dung..."
                  className="w-full min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50/60 dark:bg-slate-950 pl-10 pr-3 text-sm text-stone-900 dark:text-slate-100 placeholder:text-stone-400"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={filterClassId}
                  onChange={(e) => setFilterClassId(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-medium text-stone-700 dark:text-slate-200"
                >
                  <option value="all">Tất cả lớp</option>
                  {accessibleClasses.map((c) => (
                    <option key={c.id} value={c.id}>
                      Lớp {c.name}
                    </option>
                  ))}
                </select>

                <div className="flex items-center p-1 rounded-xl bg-stone-100 dark:bg-slate-800 text-xs font-medium">
                  {(
                    [
                      { id: 'all', label: 'Tất cả' },
                      { id: 'positive', label: 'Tích cực' },
                      { id: 'negative', label: 'Cần lưu ý' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFilterSentiment(tab.id)}
                      className={`px-3 py-1.5 rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                        filterSentiment === tab.id
                          ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-white shadow-xs'
                          : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setFilterUrgentOnly((v) => !v)}
                  className={`min-h-[40px] px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                    filterUrgentOnly
                      ? 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50 text-red-700 dark:text-red-300'
                      : 'border-stone-200 dark:border-slate-700 text-stone-600 dark:text-slate-300 hover:bg-stone-50 dark:hover:bg-slate-800'
                  }`}
                >
                  Chỉ mục xử lý ngay
                </button>
              </div>
            </div>

            <div className="divide-y divide-stone-100 dark:divide-slate-800">
              {filteredLogs.length === 0 ? (
                <div className="py-12 text-center text-sm text-stone-500 dark:text-slate-400">
                  Không có ghi nhận nào khớp bộ lọc hiện tại.
                </div>
              ) : (
                filteredLogs.map((log) => {
                  const student = db.students.find((s) => s.id === log.studentId);
                  const cls = db.classes.find((c) => c.id === log.classId);
                  const canResolve = canResolveUrgentLog(currentUser, log.classId);
                  const canDelete =
                    currentUser.role === 'ADMIN_BGH' || log.teacherId === currentUser.id;

                  const sentimentText =
                    log.aiStatus === 'pending_offline'
                      ? 'Chờ AI (Ngoại tuyến)'
                      : log.aiStatus === 'error'
                        ? 'Chưa phân loại AI'
                        : log.sentiment === 'positive'
                          ? 'Tích cực'
                          : log.sentiment === 'negative'
                            ? 'Cần lưu ý'
                            : 'Trung tính';

                  const sentimentClass =
                    log.sentiment === 'positive'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : log.sentiment === 'negative'
                        ? 'text-amber-700 dark:text-amber-400'
                        : 'text-stone-600 dark:text-slate-400';

                  return (
                    <article
                      key={log.id}
                      className="p-4 sm:p-5 hover:bg-stone-50/50 dark:hover:bg-slate-800/30 transition-colors"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                            <span className="font-semibold text-sm text-stone-900 dark:text-white">
                              {student?.fullName || 'Học sinh'}
                            </span>
                            <span className="text-stone-400" aria-hidden="true">·</span>
                            <span className="font-medium text-stone-700 dark:text-slate-300">
                              Lớp {cls?.name || '—'}
                            </span>
                            <span className="text-stone-400" aria-hidden="true">·</span>
                            <span className={`font-semibold ${sentimentClass}`}>
                              {sentimentText}
                            </span>
                            {log.urgentAction && (
                              <>
                                <span className="text-stone-400" aria-hidden="true">·</span>
                                <span className="inline-flex items-center gap-1 font-semibold text-red-700 dark:text-red-400">
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                  Cần xử lý ngay
                                </span>
                              </>
                            )}
                            <span className="text-stone-400" aria-hidden="true">·</span>
                            <span className="text-stone-500 dark:text-slate-400">
                              {log.category}
                            </span>
                          </div>

                          <p className="text-sm text-stone-800 dark:text-slate-100 leading-relaxed">
                            {log.content}
                          </p>

                          <div className="pt-1 text-xs text-stone-500 dark:text-slate-400 space-y-1">
                            <p>
                              <span className="font-medium text-stone-700 dark:text-slate-300">
                                Đề xuất sư phạm AI:
                              </span>{' '}
                              {log.suggestedAction}
                            </p>
                            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                              <span className="font-mono-num">{formatDisplayDate(log.date)}</span>
                              <span aria-hidden="true">·</span>
                              <span>{log.subjectName}</span>
                              <span aria-hidden="true">·</span>
                              <span>GV: {log.teacherName}</span>
                              {log.sentiment === 'negative' && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span
                                    className={
                                      log.resolutionStatus === 'resolved'
                                        ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                        : 'text-amber-700 dark:text-amber-400 font-medium'
                                    }
                                  >
                                    {log.resolutionStatus === 'resolved' ? 'Đã xử lý' : 'Đang theo dõi'}
                                  </span>
                                </>
                              )}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap sm:flex-col items-end gap-2 shrink-0">
                          {(log.aiStatus === 'pending_offline' || log.aiStatus === 'error') && (
                            <button
                              type="button"
                              disabled={syncingOffline || !isOnline}
                              onClick={() => void handleAnalyzePending(log)}
                              className="min-h-[34px] px-3 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 text-xs font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer flex items-center gap-1"
                            >
                              <RefreshCw className="w-3.5 h-3.5" />
                              <span>Phân tích AI</span>
                            </button>
                          )}

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => onOpenStudentReport(log.studentId)}
                              className="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 cursor-pointer flex items-center gap-1 whitespace-nowrap"
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>Nhắn PH</span>
                            </button>

                            {canResolve && log.sentiment === 'negative' && (
                              <button
                                type="button"
                                onClick={() =>
                                  onUpdateLog({
                                    ...log,
                                    resolutionStatus:
                                      log.resolutionStatus === 'resolved' ? 'open' : 'resolved',
                                    resolvedNote:
                                      log.resolutionStatus === 'resolved'
                                        ? ''
                                        : `Đã xử lý bởi ${currentUser.fullName}`,
                                  })
                                }
                                className="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 cursor-pointer flex items-center gap-1 whitespace-nowrap"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>
                                  {log.resolutionStatus === 'resolved' ? 'Mở lại' : 'Đã xử lý'}
                                </span>
                              </button>
                            )}

                            {canDelete && (
                              <button
                                type="button"
                                onClick={() => onDeleteLog(log.id)}
                                aria-label="Xóa ghi nhận"
                                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-stone-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </article>
                  );
                })
              )}
            </div>
          </section>
        </>
      )}

      {/* VIEW 2: 1-TAP DAILY ATTENDANCE */}
      {viewMode === 'attendance' && (
        <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="p-5 sm:p-6 border-b border-stone-200/80 dark:border-slate-800 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base sm:text-lg font-bold text-stone-900 dark:text-white">
                  Điểm danh chuyên cần nhanh trong ngày
                </h2>
                <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
                  Dữ liệu chuyên cần được tự động liên kết với Radar cảnh báo sớm, báo cáo cuối tuần/tháng và phiếu PDF gửi phụ huynh.
                </p>
              </div>
              <button
                type="button"
                onClick={handleMarkAllPresent}
                className="min-h-[42px] px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold text-white flex items-center justify-center gap-2 whitespace-nowrap shrink-0 hover:opacity-95 cursor-pointer"
                style={{ backgroundColor: primaryColor }}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>Đánh dấu cả lớp có mặt</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  value={selectedClassId}
                  onChange={(e) => setSelectedClassId(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm font-semibold text-stone-900 dark:text-slate-100"
                >
                  {accessibleClasses.map((c) => (
                    <option key={c.id} value={c.id}>
                      Lớp {c.name}
                    </option>
                  ))}
                </select>
                <input
                  type="date"
                  value={attendanceDate}
                  onChange={(e) => setAttendanceDate(e.target.value)}
                  className="min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm font-mono-num text-stone-900 dark:text-slate-100"
                />
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-stone-600 dark:text-slate-300">
                <span>
                  Có mặt:{' '}
                  <strong className="font-mono-num text-emerald-700 dark:text-emerald-400">
                    {attendanceCounts.present}
                  </strong>
                </span>
                <span className="text-stone-300 dark:text-slate-700" aria-hidden="true">·</span>
                <span>
                  Đi muộn:{' '}
                  <strong className="font-mono-num text-amber-700 dark:text-amber-400">
                    {attendanceCounts.late}
                  </strong>
                </span>
                <span className="text-stone-300 dark:text-slate-700" aria-hidden="true">·</span>
                <span>
                  Có phép:{' '}
                  <strong className="font-mono-num text-sky-700 dark:text-sky-400">
                    {attendanceCounts.excused}
                  </strong>
                </span>
                <span className="text-stone-300 dark:text-slate-700" aria-hidden="true">·</span>
                <span>
                  Không phép:{' '}
                  <strong className="font-mono-num text-red-700 dark:text-red-400">
                    {attendanceCounts.unexcused}
                  </strong>
                </span>
                {attendanceCounts.unmarked > 0 && (
                  <>
                    <span className="text-stone-300 dark:text-slate-700" aria-hidden="true">·</span>
                    <span className="text-stone-400">
                      Chưa điểm danh: <strong className="font-mono-num">{attendanceCounts.unmarked}</strong>
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="divide-y divide-stone-100 dark:divide-slate-800">
            {classStudents.length === 0 ? (
              <div className="py-12 text-center text-sm text-stone-500 dark:text-slate-400">
                Lớp này chưa có danh sách học sinh.
              </div>
            ) : (
              classStudents.map((student, idx) => {
                const rec = attendanceMap.get(student.id);
                const noteVal = attendanceNotes[student.id] ?? rec?.note ?? '';
                return (
                  <div
                    key={student.id}
                    className="p-4 sm:px-5 flex flex-col lg:flex-row lg:items-center justify-between gap-3 hover:bg-stone-50/50 dark:hover:bg-slate-800/30 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-6 text-xs font-mono-num text-stone-400 shrink-0">
                        {idx + 1}.
                      </span>
                      <div className="min-w-0">
                        <div className="font-semibold text-sm text-stone-900 dark:text-white truncate">
                          {student.fullName}
                        </div>
                        <div className="text-[11px] font-mono-num text-stone-500 dark:text-slate-400">
                          {student.code} · PH: {student.parentName || '—'}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                      <div className="grid grid-cols-4 gap-1.5">
                        {ATTENDANCE_OPTIONS.map((opt) => {
                          const isSelected = rec?.status === opt.status;
                          return (
                            <button
                              key={opt.status}
                              type="button"
                              onClick={() => handleSetAttendance(student.id, opt.status)}
                              className={`min-h-[38px] px-2.5 py-1.5 rounded-lg border text-xs whitespace-nowrap transition-colors cursor-pointer ${
                                isSelected
                                  ? opt.activeClass
                                  : 'border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-stone-600 dark:text-slate-400 hover:bg-stone-50 dark:hover:bg-slate-800'
                              }`}
                            >
                              <span className="hidden sm:inline">{opt.label}</span>
                              <span className="sm:hidden">{opt.shortLabel}</span>
                            </button>
                          );
                        })}
                      </div>

                      <input
                        type="text"
                        value={noteVal}
                        onChange={(e) =>
                          setAttendanceNotes((prev) => ({
                            ...prev,
                            [student.id]: e.target.value,
                          }))
                        }
                        onBlur={() => {
                          if (rec && noteVal !== rec.note) {
                            handleSetAttendance(student.id, rec.status, noteVal);
                          }
                        }}
                        placeholder="Ghi chú (lý do vắng/muộn)..."
                        className="sm:w-48 min-h-[38px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-stone-800 dark:text-slate-100 placeholder:text-stone-400"
                      />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      )}
    </div>
  );
};
