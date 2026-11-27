import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckSquare,
  Copy,
  FileDown,
  FileText,
  Loader2,
  Mail,
  MessageSquare,
  Phone,
  Presentation,
  Printer,
  Sparkles,
  Square,
  UserCheck,
  Users,
} from 'lucide-react';
import type {
  AppDatabaseState,
  ParentMessageChannel,
  ParentMessageRecord,
  ParentMessageTone,
  Student,
  TeacherAccount,
} from '../types';
import { canContactParentsForClass, getAccessibleClasses } from '../lib/rbac';
import {
  formatDisplayDate,
  getAcademicTierLabel,
  getPeriodLabel,
  getStudentOverallAverage,
  getStudentSubjectGradeSummary,
  isDateInPeriod,
} from '../lib/grades';
import {
  draftBatchParentMessagesAI,
  draftParentMeetingSummaryAI,
  draftParentMeetingSummaryLocal,
  draftParentMessageAI,
  draftParentMessageLocal,
  type BatchParentMessageDraft,
  type ParentMeetingBriefing,
} from '../lib/api';
import {
  exportBatchParentSlipsPdf,
  exportParentMeetingSignInPdf,
  exportStudentPdfReport,
} from '../lib/pdf';
import { computeClassAnnualSummary } from '../lib/circular22';
import { generateId } from '../lib/crypto';

interface ReportsAndParentViewProps {
  db: AppDatabaseState;
  currentUser: TeacherAccount;
  controlledClassId?: string;
  onSelectClassId?: (classId: string) => void;
  initialStudentId: string | null;
  savedReportComments?: Record<string, string>;
  onAddParentMessage: (record: ParentMessageRecord) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

type PeriodFilter = 'week' | 'month' | 'all';
type ReportViewMode = 'individual' | 'batch' | 'meeting';

export const ReportsAndParentView: React.FC<ReportsAndParentViewProps> = ({
  db,
  currentUser,
  controlledClassId,
  onSelectClassId,
  initialStudentId,
  savedReportComments,
  onAddParentMessage,
  onNotify,
}) => {
  const accessibleClasses = useMemo(
    () => getAccessibleClasses(currentUser, db.classes),
    [currentUser, db.classes],
  );

  const initialStudent = initialStudentId
    ? db.students.find((s) => s.id === initialStudentId)
    : undefined;

  const [reportMode, setReportMode] = useState<ReportViewMode>('individual');
  const [selectedClassId, setSelectedClassIdState] = useState<string>(
    initialStudent?.classId ||
      controlledClassId ||
      currentUser.homeroomClassId ||
      accessibleClasses[0]?.id ||
      '',
  );

  useEffect(() => {
    if (initialStudent) {
      setSelectedClassIdState(initialStudent.classId);
      setSelectedStudentId(initialStudent.id);
      setReportMode('individual');
      setDraftSubject('');
      setDraftMessage('');
      setDraftHighlights([]);
      setCustomNote('');
    } else if (controlledClassId && accessibleClasses.some((c) => c.id === controlledClassId)) {
      setSelectedClassIdState(controlledClassId);
    }
  }, [initialStudent, controlledClassId, accessibleClasses]);

  const setSelectedClassId = (id: string) => {
    setSelectedClassIdState(id);
    onSelectClassId?.(id);
  };

  const [period, setPeriod] = useState<PeriodFilter>('week');
  const [selectedStudentId, setSelectedStudentId] = useState<string>(
    initialStudent?.id || '',
  );
  const [printingBatchSlips, setPrintingBatchSlips] = useState(false);

  // Individual Parent Message Studio state
  const [tone, setTone] = useState<ParentMessageTone>('praise');
  const [customNote, setCustomNote] = useState('');
  const [draftSubject, setDraftSubject] = useState('');
  const [draftMessage, setDraftMessage] = useState('');
  const [draftHighlights, setDraftHighlights] = useState<string[]>([]);
  const [draftingAi, setDraftingAi] = useState(false);
  const [exportingPdfId, setExportingPdfId] = useState<string | null>(null);
  const [copiedFlag, setCopiedFlag] = useState(false);

  // Batch Weekend Messaging state
  const [batchSelectedIds, setBatchSelectedIds] = useState<string[]>([]);
  const [batchDrafting, setBatchDrafting] = useState(false);
  const [batchDrafts, setBatchDrafts] = useState<
    Record<string, BatchParentMessageDraft & { sent?: boolean }>
  >({});

  // Parent-Teacher Meeting Briefing state
  const [meetingDrafting, setMeetingDrafting] = useState(false);
  const [meetingBriefing, setMeetingBriefing] = useState<ParentMeetingBriefing | null>(null);
  const [copiedMeeting, setCopiedMeeting] = useState(false);

  const currentClass = db.classes.find((c) => c.id === selectedClassId);
  const classStudents = useMemo(
    () => db.students.filter((s) => s.classId === selectedClassId && s.status === 'active'),
    [db.students, selectedClassId],
  );

  const effectiveStudentId = useMemo(() => {
    if (classStudents.some((s) => s.id === selectedStudentId)) return selectedStudentId;
    return classStudents[0]?.id || '';
  }, [classStudents, selectedStudentId]);

  const activeStudent: Student | undefined = classStudents.find(
    (s) => s.id === effectiveStudentId,
  );
  const periodLabel = getPeriodLabel(period);
  const primaryColor = db.schoolConfig.primaryColor || '#3730A3';

  // Build weekly/monthly summary rows with attendance integrated
  const summaryRows = useMemo(() => {
    return classStudents.map((student) => {
      const sLogs = db.dailyLogs.filter(
        (l) => l.studentId === student.id && isDateInPeriod(l.date, period),
      );
      const pos = sLogs.filter((l) => l.sentiment === 'positive').length;
      const neg = sLogs.filter((l) => l.sentiment === 'negative').length;
      const urgent = sLogs.filter((l) => l.urgentAction).length;
      const avg = getStudentOverallAverage(student.id, db.grades, undefined, db.subjects);

      const sAtt = (db.attendance || []).filter(
        (a) => a.studentId === student.id && isDateInPeriod(a.date, period),
      );
      const lateCount = sAtt.filter((a) => a.status === 'late').length;
      const excusedCount = sAtt.filter((a) => a.status === 'excused').length;
      const unexcusedCount = sAtt.filter((a) => a.status === 'unexcused').length;

      const attParts: string[] = [];
      if (unexcusedCount > 0) attParts.push(`Vắng không phép ${unexcusedCount}`);
      if (excusedCount > 0) attParts.push(`Vắng có phép ${excusedCount}`);
      if (lateCount > 0) attParts.push(`Đi muộn ${lateCount}`);
      const attendanceSummary =
        attParts.length > 0 ? attParts.join(', ') : 'Đi học đầy đủ, đúng giờ';

      const recommendedTone: ParentMessageTone =
        urgent > 0 || unexcusedCount > 0 ? 'urgent' : neg > pos || lateCount >= 2 ? 'reminder' : 'praise';

      return {
        student,
        logs: sLogs,
        pos,
        neg,
        urgent,
        avg,
        lateCount,
        excusedCount,
        unexcusedCount,
        attendanceSummary,
        recommendedTone,
      };
    });
  }, [classStudents, db.dailyLogs, db.grades, db.attendance, period]);

  const activeRow = summaryRows.find((r) => r.student.id === activeStudent?.id);

  const activeStudentGrades = useMemo(() => {
    if (!activeStudent) return [];
    return db.grades.filter((g) => g.studentId === activeStudent.id);
  }, [activeStudent, db.grades]);

  const activeStudentMessageHistory = useMemo(() => {
    if (!activeStudent) return [];
    return db.parentMessages
      .filter((m) => m.studentId === activeStudent.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [activeStudent, db.parentMessages]);

  const canContact = Boolean(
    currentClass && canContactParentsForClass(currentUser, currentClass.id),
  );

  // Class aggregate metrics for Parent-Teacher Meeting Briefing
  const classMeetingStats = useMemo(() => {
    const avgs = summaryRows.map((r) => r.avg).filter((v): v is number => v !== null);
    const classAvg = avgs.length > 0 ? avgs.reduce((a, b) => a + b, 0) / avgs.length : null;
    const totalPos = summaryRows.reduce((s, r) => s + r.pos, 0);
    const totalNeg = summaryRows.reduce((s, r) => s + r.neg, 0);
    const totalUrgent = summaryRows.reduce((s, r) => s + r.urgent, 0);
    const totalLate = summaryRows.reduce((s, r) => s + r.lateCount, 0);
    const totalUnexcused = summaryRows.reduce((s, r) => s + r.unexcusedCount, 0);
    const topList = [...summaryRows]
      .filter((r) => r.avg !== null)
      .sort((a, b) => (b.avg || 0) - (a.avg || 0))
      .slice(0, 4);
    const attentionList = summaryRows.filter(
      (r) => r.urgent > 0 || r.neg >= 2 || r.unexcusedCount > 0 || (r.avg !== null && r.avg < 6.5),
    );
    return {
      classAvg,
      totalPos,
      totalNeg,
      totalUrgent,
      totalLate,
      totalUnexcused,
      topList,
      attentionList,
    };
  }, [summaryRows]);

  const handleSelectStudent = (studentId: string, recTone: ParentMessageTone) => {
    setSelectedStudentId(studentId);
    setTone(recTone);
    setDraftSubject('');
    setDraftMessage('');
    setDraftHighlights([]);
    setCustomNote('');
  };

  const handleGenerateAiDraft = async (useLocalLan = false) => {
    if (!activeStudent || !currentClass || !activeRow) return;
    setDraftingAi(true);
    try {
      const subjectSummary = db.subjects
        .map((sub) => {
          const s = getStudentSubjectGradeSummary(activeStudent.id, sub.id, activeStudentGrades);
          if (sub.evaluationType === 'numeric' && s.annualAvg !== null) {
            if (s.hk1Avg !== null && s.hk2Avg !== null) {
              return `${sub.name}: ${s.annualAvg.toFixed(2)} (HK1 ${s.hk1Avg.toFixed(1)}, HK2 ${s.hk2Avg.toFixed(1)})`;
            }
            return `${sub.name}: ${s.annualAvg.toFixed(2)}`;
          }
          if (s.latestQualitative) {
            return `${sub.name}: ${s.latestQualitative}`;
          }
          return null;
        })
        .filter(Boolean)
        .join(', ');

      const positiveLogs = activeRow.logs
        .filter((l) => l.sentiment === 'positive')
        .map((l) => `[${formatDisplayDate(l.date)} - ${l.subjectName}] ${l.content}`);
      const negativeLogs = activeRow.logs
        .filter((l) => l.sentiment === 'negative')
        .map((l) => `[${formatDisplayDate(l.date)} - ${l.subjectName}] ${l.content}`);

      const combinedCustomNote = [
        activeRow.attendanceSummary !== 'Đi học đầy đủ, đúng giờ'
          ? `Chuyên cần: ${activeRow.attendanceSummary}.`
          : '',
        customNote.trim(),
      ]
        .filter(Boolean)
        .join(' ');

      const payload = {
        studentName: activeStudent.fullName,
        className: currentClass.name,
        parentName: activeStudent.parentName || 'Quý phụ huynh',
        schoolName: db.schoolConfig.schoolName,
        teacherName: currentUser.fullName,
        periodLabel,
        tone,
        averageScore: activeRow.avg !== null ? activeRow.avg.toFixed(2) : 'Chưa tổng kết',
        subjectSummary,
        positiveLogs,
        negativeLogs,
        customNote: combinedCustomNote,
      };

      const res = useLocalLan
        ? await draftParentMessageLocal(payload)
        : await draftParentMessageAI(payload);

      setDraftSubject(res.subject);
      setDraftMessage(res.message);
      setDraftHighlights(res.highlights);
      onNotify(
        'success',
        useLocalLan
          ? `Đã tạo mẫu tin nhắn nội bộ LAN (không cần Internet) cho phụ huynh em ${activeStudent.fullName}.`
          : `AI đã soạn xong tin nhắn gửi phụ huynh em ${activeStudent.fullName}.`,
      );
    } catch (err) {
      onNotify(
        'error',
        err instanceof Error ? err.message : 'Không thể soạn tin nhắn lúc này.',
      );
    } finally {
      setDraftingAi(false);
    }
  };

  const recordContactLogForStudent = (
    student: Student,
    channel: ParentMessageChannel,
    subjectLine: string,
    messageBody: string,
    msgTone: ParentMessageTone,
  ) => {
    if (!currentClass) return;
    onAddParentMessage({
      id: generateId('pm'),
      studentId: student.id,
      classId: currentClass.id,
      teacherId: currentUser.id,
      teacherName: currentUser.fullName,
      periodLabel,
      tone: msgTone,
      channel,
      subject:
        subjectLine.trim() ||
        `Thông báo học tập ${periodLabel} — ${student.fullName} (${currentClass.name})`,
      message:
        messageBody.trim() ||
        `Gửi phiếu báo cáo kết quả học tập ${periodLabel} của em ${student.fullName}.`,
      createdAt: new Date().toISOString(),
    });
  };

  const handleCopyZaloSms = async () => {
    if (!activeStudent) return;
    if (!draftMessage.trim()) {
      onNotify('warning', 'Hãy nhấn "AI soạn tin nhắn" hoặc nhập nội dung trước khi sao chép.');
      return;
    }
    const fullText = draftSubject.trim()
      ? `${draftSubject.trim()}\n\n${draftMessage.trim()}`
      : draftMessage.trim();
    try {
      await navigator.clipboard.writeText(fullText);
      setCopiedFlag(true);
      setTimeout(() => setCopiedFlag(false), 2000);
      recordContactLogForStudent(activeStudent, 'zalo_sms', draftSubject, draftMessage, tone);
      onNotify('success', 'Đã sao chép nội dung — sẵn sàng dán gửi qua Zalo hoặc SMS.');
    } catch {
      onNotify('error', 'Trình duyệt chặn sao chép tự động. Vui lòng chọn văn bản và copy thủ công.');
    }
  };

  const handleOpenSmsApp = (student?: Student, messageBody?: string, subjectLine?: string, msgTone?: ParentMessageTone) => {
    const targetStu = student || activeStudent;
    const bodyText = (messageBody ?? draftMessage).trim();
    if (!targetStu || !bodyText) {
      onNotify('warning', 'Cần có nội dung tin nhắn trước khi mở ứng dụng SMS.');
      return;
    }
    const phone = targetStu.parentPhone.replace(/[^0-9+]/g, '');
    if (!phone) {
      onNotify('warning', `Chưa có số điện thoại phụ huynh của em ${targetStu.fullName}.`);
      return;
    }
    recordContactLogForStudent(
      targetStu,
      'zalo_sms',
      subjectLine ?? draftSubject,
      bodyText,
      msgTone ?? tone,
    );
    window.location.href = `sms:${phone}?body=${encodeURIComponent(bodyText)}`;
  };

  const handleOpenEmail = (student?: Student, messageBody?: string, subjectLine?: string, msgTone?: ParentMessageTone) => {
    const targetStu = student || activeStudent;
    const bodyText = (messageBody ?? draftMessage).trim();
    const subjText = (subjectLine ?? draftSubject).trim();
    if (!targetStu) return;
    if (!bodyText) {
      onNotify('warning', 'Hãy soạn nội dung tin nhắn trước khi mở Email.');
      return;
    }
    const to = targetStu.parentEmail || '';
    const subject = encodeURIComponent(subjText || `Thông báo học tập — ${targetStu.fullName}`);
    const body = encodeURIComponent(bodyText);
    recordContactLogForStudent(targetStu, 'email', subjText, bodyText, msgTone ?? tone);
    window.location.href = `mailto:${encodeURIComponent(to)}?subject=${subject}&body=${body}`;
    onNotify('info', `Đã mở trình soạn Email cho phụ huynh em ${targetStu.fullName}.`);
  };

  const handleExportPdf = async (
    student: Student,
    includeDraft = false,
    overrideDraftText?: string,
    overrideTone?: ParentMessageTone,
  ) => {
    if (!currentClass) return;
    setExportingPdfId(student.id);
    try {
      const sGrades = db.grades.filter((g) => g.studentId === student.id);
      const sLogs = db.dailyLogs
        .filter((l) => l.studentId === student.id && isDateInPeriod(l.date, period))
        .sort((a, b) => b.date.localeCompare(a.date));
      const row = summaryRows.find((r) => r.student.id === student.id);
      const finalDraft = overrideDraftText !== undefined ? overrideDraftText : draftMessage;

      await exportStudentPdfReport({
        schoolConfig: db.schoolConfig,
        classroom: currentClass,
        student,
        subjects: db.subjects,
        grades: sGrades,
        logs: sLogs,
        periodLabel,
        teacherName: currentUser.fullName,
        parentMessageDraft: includeDraft ? finalDraft : undefined,
        attendanceSummary: row?.attendanceSummary,
      });

      if (includeDraft) {
        recordContactLogForStudent(
          student,
          'pdf',
          `Phiếu báo cáo PDF — ${student.fullName}`,
          finalDraft,
          overrideTone || tone,
        );
      }
      onNotify('success', `Đã xuất báo cáo PDF cá nhân cho em ${student.fullName}.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Có lỗi khi tạo tệp PDF.');
    } finally {
      setExportingPdfId(null);
    }
  };

  // Batch Weekend Messaging handlers
  const toggleBatchStudent = (studentId: string) => {
    setBatchSelectedIds((prev) => {
      if (prev.includes(studentId)) return prev.filter((id) => id !== studentId);
      if (prev.length >= 15) {
        onNotify('warning', 'Mỗi lượt AI soạn đồng loạt tối đa 15 học sinh để đảm bảo chất lượng cá nhân hóa.');
        return prev;
      }
      return [...prev, studentId];
    });
  };

  const handleBatchQuickSelect = (mode: 'all' | 'praise' | 'attention' | 'clear') => {
    if (mode === 'clear') {
      setBatchSelectedIds([]);
      return;
    }
    if (mode === 'all') {
      setBatchSelectedIds(summaryRows.slice(0, 15).map((r) => r.student.id));
      return;
    }
    if (mode === 'praise') {
      setBatchSelectedIds(
        summaryRows
          .filter((r) => r.recommendedTone === 'praise')
          .slice(0, 15)
          .map((r) => r.student.id),
      );
      return;
    }
    setBatchSelectedIds(
      summaryRows
        .filter((r) => r.recommendedTone !== 'praise')
        .slice(0, 15)
        .map((r) => r.student.id),
    );
  };

  const handleGenerateBatchMessages = async () => {
    if (!currentClass || batchSelectedIds.length === 0) {
      onNotify('warning', 'Hãy tích chọn ít nhất 1 học sinh để AI soạn tin đồng loạt.');
      return;
    }
    const targets = summaryRows.filter((r) => batchSelectedIds.includes(r.student.id)).slice(0, 15);
    setBatchDrafting(true);
    try {
      const res = await draftBatchParentMessagesAI({
        className: currentClass.name,
        schoolName: db.schoolConfig.schoolName,
        teacherName: currentUser.fullName,
        periodLabel,
        students: targets.map((r) => ({
          studentId: r.student.id,
          studentName: r.student.fullName,
          parentName: r.student.parentName || 'Quý phụ huynh',
          tone: r.recommendedTone,
          averageScore: r.avg !== null ? r.avg.toFixed(2) : 'Chưa tổng kết',
          attendanceSummary: r.attendanceSummary,
          positiveSummary:
            r.logs
              .filter((l) => l.sentiment === 'positive')
              .map((l) => l.content)
              .slice(0, 2)
              .join('; ') || 'Học tập ổn định',
          negativeSummary:
            r.logs
              .filter((l) => l.sentiment === 'negative')
              .map((l) => l.content)
              .slice(0, 2)
              .join('; ') || 'Không có vi phạm đáng chú ý',
        })),
      });

      const nextMap: Record<string, BatchParentMessageDraft & { sent?: boolean }> = { ...batchDrafts };
      for (const m of res.messages) {
        nextMap[m.studentId] = { ...m, sent: false };
      }
      setBatchDrafts(nextMap);
      onNotify(
        'success',
        `AI đã soạn xong ${res.messages.length} tin nhắn cá nhân hóa cho phụ huynh lớp ${currentClass.name}.`,
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Không thể soạn tin hàng loạt lúc này.');
    } finally {
      setBatchDrafting(false);
    }
  };

  const handleCopyBatchMessage = async (
    student: Student,
    draft: BatchParentMessageDraft,
    recTone: ParentMessageTone,
  ) => {
    const text = draft.subject ? `${draft.subject}\n\n${draft.message}` : draft.message;
    try {
      await navigator.clipboard.writeText(text);
      recordContactLogForStudent(student, 'zalo_sms', draft.subject, draft.message, recTone);
      setBatchDrafts((prev) => ({
        ...prev,
        [student.id]: { ...prev[student.id], sent: true },
      }));
      onNotify('success', `Đã chép tin nhắn gửi phụ huynh em ${student.fullName}.`);
    } catch {
      onNotify('error', 'Không thể sao chép tự động.');
    }
  };

  // Parent-Teacher Meeting Briefing handlers
  const handleGenerateMeetingBriefing = async (useLocalLan = false) => {
    if (!currentClass) return;
    setMeetingDrafting(true);
    try {
      const statsSummary = [
        `Sĩ số: ${classStudents.length} học sinh.`,
        `Điểm trung bình chung của lớp: ${
          classMeetingStats.classAvg !== null ? classMeetingStats.classAvg.toFixed(2) : 'Đang cập nhật'
        }.`,
        `Nhật ký rèn luyện trong kỳ: ${classMeetingStats.totalPos} ghi nhận tích cực, ${classMeetingStats.totalNeg} nhắc nhở (${classMeetingStats.totalUrgent} trường hợp cần lưu ý sát).`,
        `Chuyên cần: ${classMeetingStats.totalLate} lượt đi muộn, ${classMeetingStats.totalUnexcused} lượt vắng không phép.`,
      ].join(' ');

      const topStudents =
        classMeetingStats.topList
          .map((r) => `${r.student.fullName} (ĐTB ${r.avg?.toFixed(2)}, +${r.pos} tích cực)`)
          .join('; ') || 'Nhiều em duy trì tinh thần học tập ổn định';

      const attentionAreas =
        classMeetingStats.attentionList.length > 0
          ? `${classMeetingStats.attentionList.length} học sinh cần tăng cường kèm cặp học tập/chuyên cần (không nêu tên riêng để bảo mật, chỉ nêu xu hướng chung: hoàn thành BTVN, tập trung trong giờ, đi học đúng giờ).`
          : 'Tình hình chung của lớp rất ổn định, cần duy trì nề nếp tự học tại nhà.';

      const payload = {
        className: currentClass.name,
        schoolName: db.schoolConfig.schoolName,
        academicYear: db.schoolConfig.academicYear,
        teacherName: currentUser.fullName,
        periodLabel,
        statsSummary,
        topStudents,
        attentionAreas,
      };

      const briefing = useLocalLan
        ? await draftParentMeetingSummaryLocal(payload)
        : await draftParentMeetingSummaryAI(payload);

      setMeetingBriefing(briefing);
      onNotify(
        'success',
        useLocalLan
          ? `Đã tạo kịch bản họp phụ huynh nội bộ LAN (không cần Internet) cho lớp ${currentClass.name}.`
          : `AI đã hoàn thiện kịch bản họp phụ huynh lớp ${currentClass.name}.`,
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Không thể tạo kịch bản họp phụ huynh.');
    } finally {
      setMeetingDrafting(false);
    }
  };

  const handleCopyMeetingBriefing = async () => {
    if (!meetingBriefing) return;
    const text = [
      meetingBriefing.title.toUpperCase(),
      '',
      '1. LỜI MỞ ĐẦU',
      meetingBriefing.openingRemark,
      '',
      '2. THÀNH TÍCH HỌC TẬP NỔI BẬT',
      ...meetingBriefing.academicHighlights.map((x) => `- ${x}`),
      '',
      '3. ĐIỂM SÁNG NỀ NẾP & CHUYÊN CẦN',
      ...meetingBriefing.conductHighlights.map((x) => `- ${x}`),
      '',
      '4. KHÓ KHĂN & GIẢI PHÁP PHỐI HỢP GIA ĐÌNH',
      ...meetingBriefing.challengesAndSolutions.map((x) => `- ${x}`),
      '',
      '5. MỤC TIÊU KỲ TỚI',
      ...meetingBriefing.upcomingGoals.map((x) => `- ${x}`),
      '',
      '6. LỜI KẾT',
      meetingBriefing.closingMessage,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(text);
      setCopiedMeeting(true);
      setTimeout(() => setCopiedMeeting(false), 2000);
      onNotify('success', 'Đã sao chép toàn bộ kịch bản họp phụ huynh.');
    } catch {
      onNotify('error', 'Không thể sao chép tự động.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Period, Class & Mode Controls */}
      <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={selectedClassId}
              onChange={(e) => {
                setSelectedClassId(e.target.value);
                setBatchSelectedIds([]);
                setBatchDrafts({});
                setMeetingBriefing(null);
              }}
              className="min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm font-semibold text-stone-900 dark:text-slate-100"
            >
              {accessibleClasses.map((c) => (
                <option key={c.id} value={c.id}>
                  Lớp {c.name}
                </option>
              ))}
            </select>

            <div className="flex items-center p-1 rounded-xl bg-stone-100 dark:bg-slate-800 text-xs font-medium">
              {(
                [
                  { id: 'week', label: 'Tổng hợp Tuần' },
                  { id: 'month', label: 'Tổng hợp Tháng' },
                  { id: 'all', label: 'Toàn học kỳ' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPeriod(tab.id)}
                  className={`min-h-[34px] px-3 py-1.5 rounded-lg whitespace-nowrap transition-colors cursor-pointer ${
                    period === tab.id
                      ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-white shadow-xs font-semibold'
                      : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!currentClass || summaryRows.length === 0 || printingBatchSlips}
              onClick={async () => {
                if (!currentClass) return;
                setPrintingBatchSlips(true);
                try {
                  const annualRows = computeClassAnnualSummary(db, currentClass.id);
                  const commentMap = new Map(
                    annualRows.map((r) => [r.student.id, r.suggestedComment]),
                  );
                  await exportBatchParentSlipsPdf({
                    schoolConfig: db.schoolConfig,
                    classroom: currentClass,
                    subjects: db.subjects,
                    periodLabel,
                    teacherName: currentUser.fullName,
                    items: summaryRows.map((r) => ({
                      student: r.student,
                      grades: db.grades.filter((g) => g.studentId === r.student.id),
                      attendanceSummary: r.attendanceSummary,
                      positiveCount: r.pos,
                      negativeCount: r.neg,
                      teacherNote:
                        batchDrafts[r.student.id]?.message ||
                        savedReportComments?.[r.student.id] ||
                        commentMap.get(r.student.id) ||
                        'Học tập ổn định, chấp hành tốt nội quy lớp.',
                    })),
                  });
                  onNotify(
                    'success',
                    `Đã tạo PDF phiếu báo điểm cả lớp ${currentClass.name} (2 phiếu / trang A4 có đường cắt).`,
                  );
                } catch {
                  onNotify('error', 'Không thể tạo phiếu báo điểm hàng loạt lúc này.');
                } finally {
                  setPrintingBatchSlips(false);
                }
              }}
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-40"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{printingBatchSlips ? 'Đang tạo PDF...' : 'In phiếu điểm cả lớp (2/A4)'}</span>
            </button>

            <button
              type="button"
              disabled={!currentClass || classStudents.length === 0}
              onClick={() => {
                if (!currentClass) return;
                void exportParentMeetingSignInPdf({
                  schoolConfig: db.schoolConfig,
                  classroom: currentClass,
                  students: classStudents,
                  teacherName: currentUser.fullName,
                }).then(() => {
                  onNotify('success', `Đã xuất Bảng ký tên họp phụ huynh A4 lớp ${currentClass.name}.`);
                });
              }}
              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-40"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>Bảng ký tên họp PH</span>
            </button>
          </div>
        </div>

        {/* Mode Switcher */}
        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-stone-200/80 dark:border-slate-800">
          {(
            [
              { id: 'individual', label: 'Báo cáo cá nhân & Nhắn tin', icon: FileText },
              { id: 'batch', label: 'Gửi hàng loạt cả lớp (Cuối tuần)', icon: Users },
              { id: 'meeting', label: 'Trợ lý Họp phụ huynh', icon: Presentation },
            ] as const
          ).map((m) => {
            const Icon = m.icon;
            const active = reportMode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => setReportMode(m.id)}
                className={`min-h-[40px] px-4 py-2 rounded-xl border text-xs sm:text-sm font-semibold flex items-center gap-2 whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'text-white border-transparent'
                    : 'border-stone-200 dark:border-slate-700 bg-stone-50/70 dark:bg-slate-950/60 text-stone-700 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800'
                }`}
                style={active ? { backgroundColor: primaryColor } : undefined}
              >
                <Icon className="w-4 h-4" />
                <span>{m.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* MODE 1: INDIVIDUAL PROGRESS & PARENT MESSAGING */}
      {reportMode === 'individual' && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          {/* Left: Weekly / Monthly Class Summary Table */}
          <section className="lg:col-span-6 rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="px-5 py-4 border-b border-stone-200/80 dark:border-slate-800">
              <h2 className="font-display text-base font-bold text-stone-900 dark:text-white">
                Bảng tổng hợp lớp {currentClass?.name || ''}
              </h2>
              <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
                Chọn một học sinh để xem biểu đồ tiến trình, chuyên cần, soạn tin phụ huynh AI hoặc xuất báo cáo PDF cá nhân
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-stone-200/80 dark:border-slate-800 text-xs font-medium text-stone-500 dark:text-slate-400 bg-stone-50/70 dark:bg-slate-950/50">
                    <th className="px-4 py-3">Học sinh</th>
                    <th className="px-3 py-3 text-right">ĐTB</th>
                    <th className="px-3 py-3 text-right">Tốt</th>
                    <th className="px-3 py-3 text-right">Lưu ý</th>
                    <th className="px-4 py-3 text-right">PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100 dark:divide-slate-800/80">
                  {summaryRows.map((row) => {
                    const isSelected = row.student.id === activeStudent?.id;
                    return (
                      <tr
                        key={row.student.id}
                        onClick={() => handleSelectStudent(row.student.id, row.recommendedTone)}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-indigo-50/70 dark:bg-indigo-950/30'
                            : 'hover:bg-stone-50/70 dark:hover:bg-slate-800/40'
                        }`}
                      >
                        <td className="px-4 py-3">
                          <div className="font-semibold text-stone-900 dark:text-white">
                            {row.student.fullName}
                          </div>
                          <div className="text-[11px] text-stone-500 dark:text-slate-400">
                            {row.student.code} · {getAcademicTierLabel(row.avg)}
                            {row.unexcusedCount > 0 && (
                              <span className="text-red-700 dark:text-red-400 font-semibold ml-1.5">
                                · {row.unexcusedCount} vắng KP
                              </span>
                            )}
                            {row.urgent > 0 && (
                              <span className="text-red-700 dark:text-red-400 font-semibold ml-1.5">
                                · {row.urgent} khẩn
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-mono-num font-bold text-stone-900 dark:text-white">
                          {row.avg !== null ? row.avg.toFixed(2) : '—'}
                        </td>
                        <td className="px-3 py-3 text-right font-mono-num text-emerald-700 dark:text-emerald-400">
                          +{row.pos}
                        </td>
                        <td className="px-3 py-3 text-right font-mono-num text-amber-700 dark:text-amber-400">
                          {row.neg}
                        </td>
                        <td
                          className="px-4 py-3 text-right"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            disabled={exportingPdfId === row.student.id}
                            onClick={() => void handleExportPdf(row.student, false)}
                            title="Xuất báo cáo PDF cá nhân"
                            className="min-h-[34px] px-2.5 py-1 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-white dark:hover:bg-slate-800 inline-flex items-center gap-1 cursor-pointer"
                          >
                            {exportingPdfId === row.student.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <FileDown className="w-3.5 h-3.5" />
                            )}
                            <span>PDF</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* Right: Student Learning Progress & AI Parent Message Studio */}
          <section className="lg:col-span-6 space-y-5">
            {activeStudent && activeRow ? (
              <>
                {/* Student Profile & Progress Card */}
                <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-stone-200/80 dark:border-slate-800">
                    <div>
                      <h3 className="font-display text-lg font-bold text-stone-900 dark:text-white">
                        {activeStudent.fullName} · Lớp {currentClass?.name}
                      </h3>
                      <p className="text-xs text-stone-500 dark:text-slate-400 mt-1">
                        Phụ huynh:{' '}
                        <strong className="text-stone-700 dark:text-slate-200">
                          {activeStudent.parentName || 'Chưa cập nhật'}
                        </strong>
                        {' · '}
                        <span className="font-mono-num">{activeStudent.parentPhone || '—'}</span>
                        {activeStudent.parentEmail ? ` · ${activeStudent.parentEmail}` : ''}
                      </p>
                      <p className="text-xs text-stone-600 dark:text-slate-300 mt-1">
                        Chuyên cần ({periodLabel}):{' '}
                        <strong
                          className={
                            activeRow.unexcusedCount > 0
                              ? 'text-red-700 dark:text-red-400'
                              : activeRow.lateCount > 0
                                ? 'text-amber-700 dark:text-amber-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                          }
                        >
                          {activeRow.attendanceSummary}
                        </strong>
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={exportingPdfId === activeStudent.id}
                      onClick={() => void handleExportPdf(activeStudent, Boolean(draftMessage.trim()))}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-semibold text-stone-800 dark:text-slate-100 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    >
                      {exportingPdfId === activeStudent.id ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <FileDown className="w-3.5 h-3.5" />
                      )}
                      <span>Xuất phiếu PDF A4</span>
                    </button>
                  </div>

                  {/* Subject Learning Progress Bars */}
                  <div className="space-y-3">
                    <p className="text-xs font-semibold text-stone-700 dark:text-slate-300">
                      Tiến trình điểm các môn học
                    </p>
                    <div className="space-y-2.5">
                      {db.subjects.map((sub) => {
                        const s = getStudentSubjectGradeSummary(
                          activeStudent.id,
                          sub.id,
                          activeStudentGrades,
                        );
                        if (!s.hk1 && !s.hk2) return null;
                        const val = s.annualAvg ?? 0;
                        const pct =
                          sub.evaluationType === 'numeric' ? Math.min(100, (val / 10) * 100) : 100;
                        return (
                          <div key={sub.id} className="space-y-1">
                            <div className="flex items-center justify-between text-xs gap-2">
                              <span className="text-stone-700 dark:text-slate-300 font-medium">
                                {sub.name}
                              </span>
                              <span className="font-mono-num font-semibold text-stone-900 dark:text-white text-right">
                                {sub.evaluationType === 'numeric' ? (
                                  s.annualAvg !== null ? (
                                    <>
                                      {s.annualAvg.toFixed(2)}
                                      {s.hk1Avg !== null && s.hk2Avg !== null && (
                                        <span className="ml-1.5 text-[10px] font-normal text-stone-400 dark:text-slate-500">
                                          (HK1: {s.hk1Avg.toFixed(1)} · HK2: {s.hk2Avg.toFixed(1)})
                                        </span>
                                      )}
                                    </>
                                  ) : (
                                    '—'
                                  )
                                ) : (
                                  s.latestQualitative || 'Đạt'
                                )}
                              </span>
                            </div>
                            {sub.evaluationType === 'numeric' && (
                              <div className="h-2 w-full rounded-full bg-stone-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className="h-full rounded-full"
                                  style={{
                                    width: `${s.annualAvg !== null ? pct : 0}%`,
                                    backgroundColor:
                                      val >= 8 ? primaryColor : val >= 6.5 ? '#0D9488' : '#D97706',
                                  }}
                                />
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>

                  {/* Period Logs Summary */}
                  <div className="space-y-2 pt-2 border-t border-stone-200/80 dark:border-slate-800">
                    <p className="text-xs font-semibold text-stone-700 dark:text-slate-300">
                      Nhật ký rèn luyện trong kỳ ({activeRow.logs.length} mục)
                    </p>
                    {activeRow.logs.length === 0 ? (
                      <p className="text-xs text-stone-500 dark:text-slate-400">
                        Chưa có ghi nhận nào trong khoảng thời gian này.
                      </p>
                    ) : (
                      <ul className="space-y-2 max-h-44 overflow-y-auto pr-1">
                        {activeRow.logs.map((l) => (
                          <li
                            key={l.id}
                            className="text-xs rounded-xl bg-stone-50 dark:bg-slate-950/60 border border-stone-200/70 dark:border-slate-800 px-3 py-2"
                          >
                            <span
                              className={`font-semibold ${
                                l.sentiment === 'positive'
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : l.urgentAction
                                    ? 'text-red-700 dark:text-red-400'
                                    : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {l.sentiment === 'positive'
                                ? 'Tích cực'
                                : l.urgentAction
                                  ? 'Xử lý ngay'
                                  : 'Lưu ý'}
                            </span>
                            <span className="text-stone-400 mx-1.5">·</span>
                            <span className="font-mono-num text-stone-500">
                              {formatDisplayDate(l.date)}
                            </span>
                            <span className="text-stone-400 mx-1.5">·</span>
                            <span className="text-stone-700 dark:text-slate-200">{l.content}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>

                {/* AI Parent Messaging Studio */}
                <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 className="font-display text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
                        <MessageSquare className="w-4 h-4" />
                        <span>Soạn tin nhắn gửi Phụ huynh bằng AI</span>
                      </h3>
                      <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
                        Tổng hợp tự động từ điểm số, chuyên cần và nhật ký thực tế để khen ngợi hoặc phối hợp nhắc nhở
                      </p>
                    </div>
                  </div>

                  {!canContact ? (
                    <p className="text-xs text-stone-500 dark:text-slate-400 rounded-xl bg-stone-50 dark:bg-slate-950 p-3.5 border border-stone-200 dark:border-slate-800">
                      Chỉ Giáo viên Chủ nhiệm lớp {currentClass?.name} hoặc Ban Giám Hiệu mới có quyền gửi thông báo chính thức tới phụ huynh.
                    </p>
                  ) : (
                    <>
                      <div className="grid grid-cols-3 p-1 rounded-xl bg-stone-100 dark:bg-slate-800 text-xs font-medium">
                        {(
                          [
                            { id: 'praise', label: 'Khen ngợi' },
                            { id: 'reminder', label: 'Nhắc nhở nhẹ' },
                            { id: 'urgent', label: 'Phối hợp gấp' },
                          ] as const
                        ).map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => setTone(t.id)}
                            className={`min-h-[36px] rounded-lg transition-colors cursor-pointer ${
                              tone === t.id
                                ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-white shadow-xs font-semibold'
                                : 'text-stone-600 dark:text-slate-400'
                            }`}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>

                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={customNote}
                          onChange={(e) => setCustomNote(e.target.value)}
                          placeholder="Ghi chú riêng muốn nhấn mạnh (tùy chọn)..."
                          className="flex-1 min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm text-stone-900 dark:text-slate-100"
                        />
                        <button
                          type="button"
                          disabled={draftingAi}
                          onClick={() => void handleGenerateAiDraft(true)}
                          className="min-h-[42px] px-3.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-800 text-xs font-semibold text-stone-800 dark:text-slate-100 whitespace-nowrap shrink-0 hover:bg-stone-100 dark:hover:bg-slate-700 disabled:opacity-60 cursor-pointer"
                        >
                          Mẫu nội bộ LAN
                        </button>
                        <button
                          type="button"
                          disabled={draftingAi}
                          onClick={() => void handleGenerateAiDraft(false)}
                          className="min-h-[42px] px-4 rounded-xl text-sm font-semibold text-white flex items-center justify-center gap-2 whitespace-nowrap shrink-0 hover:opacity-95 disabled:opacity-60 cursor-pointer"
                          style={{ backgroundColor: primaryColor }}
                        >
                          {draftingAi ? (
                            <>
                              <Loader2 className="w-4 h-4 animate-spin" />
                              <span>Đang soạn...</span>
                            </>
                          ) : (
                            <>
                              <Sparkles className="w-4 h-4" />
                              <span>AI soạn tin</span>
                            </>
                          )}
                        </button>
                      </div>

                      {draftHighlights.length > 0 && (
                        <div className="text-xs text-stone-600 dark:text-slate-300 bg-stone-50 dark:bg-slate-950/60 border border-stone-200/80 dark:border-slate-800 rounded-xl p-3 space-y-1">
                          <p className="font-semibold text-stone-800 dark:text-slate-200">
                            Điểm nhấn AI đã tổng hợp:
                          </p>
                          <ul className="list-disc pl-4 space-y-0.5">
                            {draftHighlights.map((h, i) => (
                              <li key={i}>{h}</li>
                            ))}
                          </ul>
                        </div>
                      )}

                      <div className="space-y-2.5">
                        <input
                          type="text"
                          value={draftSubject}
                          onChange={(e) => setDraftSubject(e.target.value)}
                          placeholder="Tiêu đề thông báo (dùng cho Email / dòng mở đầu Zalo)"
                          className="w-full min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm font-medium text-stone-900 dark:text-slate-100"
                        />
                        <textarea
                          rows={7}
                          value={draftMessage}
                          onChange={(e) => setDraftMessage(e.target.value)}
                          placeholder="Bấm 'AI soạn tin nhắn' để tạo nội dung cá nhân hóa dựa trên dữ liệu học sinh, hoặc gõ trực tiếp tại đây..."
                          className="w-full rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm leading-relaxed text-stone-900 dark:text-slate-100"
                        />
                      </div>

                      {/* Multi-channel Delivery Actions */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => void handleCopyZaloSms()}
                          className="min-h-[42px] px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-800 text-xs font-semibold text-stone-900 dark:text-white hover:bg-stone-100 dark:hover:bg-slate-700 flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          {copiedFlag ? (
                            <Check className="w-4 h-4 text-emerald-600" />
                          ) : (
                            <Copy className="w-4 h-4" />
                          )}
                          <span>{copiedFlag ? 'Đã chép' : 'Copy Zalo'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleOpenSmsApp()}
                          className="min-h-[42px] px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-stone-800 dark:text-slate-100 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Phone className="w-4 h-4" />
                          <span>Mở SMS</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleOpenEmail()}
                          className="min-h-[42px] px-3 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-stone-800 dark:text-slate-100 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <Mail className="w-4 h-4" />
                          <span>Mở Email</span>
                        </button>

                        <button
                          type="button"
                          disabled={exportingPdfId === activeStudent.id}
                          onClick={() => void handleExportPdf(activeStudent, true)}
                          className="min-h-[42px] px-3 py-2 rounded-xl text-xs font-semibold text-white flex items-center justify-center gap-1.5 cursor-pointer"
                          style={{ backgroundColor: primaryColor }}
                        >
                          <FileDown className="w-4 h-4" />
                          <span>PDF đính kèm</span>
                        </button>
                      </div>
                    </>
                  )}

                  {/* Parent Contact History */}
                  {activeStudentMessageHistory.length > 0 && (
                    <div className="pt-4 border-t border-stone-200/80 dark:border-slate-800 space-y-2">
                      <p className="text-xs font-semibold text-stone-600 dark:text-slate-400 flex items-center gap-1.5">
                        <UserCheck className="w-3.5 h-3.5" />
                        <span>Lịch sử liên hệ phụ huynh ({activeStudentMessageHistory.length})</span>
                      </p>
                      <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                        {activeStudentMessageHistory.map((m) => (
                          <div
                            key={m.id}
                            className="text-xs rounded-xl border border-stone-200/70 dark:border-slate-800 p-3 space-y-1"
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500 dark:text-slate-400">
                              <span>
                                {m.channel === 'zalo_sms'
                                  ? 'Zalo / SMS'
                                  : m.channel === 'email'
                                    ? 'Email'
                                    : 'Phiếu PDF'}
                                {' · '}
                                {m.periodLabel}
                              </span>
                              <span className="font-mono-num">{formatDisplayDate(m.createdAt)}</span>
                            </div>
                            <p className="font-medium text-stone-800 dark:text-slate-200 truncate">
                              {m.subject}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </>
            ) : (
              <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center text-sm text-stone-500">
                Chọn lớp có học sinh để xem tổng hợp và soạn tin nhắn phụ huynh.
              </div>
            )}
          </section>
        </div>
      )}

      {/* MODE 2: BATCH WEEKEND PARENT MESSAGING */}
      {reportMode === 'batch' && (
        <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-stone-200/80 dark:border-slate-800">
            <div>
              <h2 className="font-display text-base sm:text-lg font-bold text-stone-900 dark:text-white">
                Soạn tin nhắn cuối tuần hàng loạt cho lớp {currentClass?.name}
              </h2>
              <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
                Chọn danh sách học sinh, bấm 1 lần để AI viết tin cá nhân hóa riêng cho từng phụ huynh (tối đa 15 HS/lượt), sau đó sao chép gửi Zalo/SMS cực nhanh.
              </p>
            </div>
            <button
              type="button"
              disabled={!canContact || batchDrafting || batchSelectedIds.length === 0}
              onClick={() => void handleGenerateBatchMessages()}
              className="min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-semibold text-white flex items-center justify-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50 cursor-pointer"
              style={{ backgroundColor: primaryColor }}
            >
              {batchDrafting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>AI đang soạn cho {batchSelectedIds.length} HS...</span>
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4" />
                  <span>AI soạn đồng loạt ({batchSelectedIds.length} HS)</span>
                </>
              )}
            </button>
          </div>

          {!canContact ? (
            <p className="text-xs text-stone-500 dark:text-slate-400 rounded-xl bg-stone-50 dark:bg-slate-950 p-4 border border-stone-200 dark:border-slate-800">
              Chỉ Giáo viên Chủ nhiệm lớp {currentClass?.name} hoặc Ban Giám Hiệu mới có quyền gửi thông báo hàng loạt tới phụ huynh.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs text-stone-500 dark:text-slate-400">Chọn nhanh:</span>
                <button
                  type="button"
                  onClick={() => handleBatchQuickSelect('all')}
                  className="min-h-[34px] px-3 py-1 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Cả lớp (tối đa 15)
                </button>
                <button
                  type="button"
                  onClick={() => handleBatchQuickSelect('praise')}
                  className="min-h-[34px] px-3 py-1 rounded-lg border border-emerald-200 dark:border-emerald-800/60 text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 cursor-pointer"
                >
                  Nhóm khen ngợi
                </button>
                <button
                  type="button"
                  onClick={() => handleBatchQuickSelect('attention')}
                  className="min-h-[34px] px-3 py-1 rounded-lg border border-amber-200 dark:border-amber-800/60 text-xs font-medium text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 cursor-pointer"
                >
                  Nhóm cần nhắc nhở
                </button>
                <button
                  type="button"
                  onClick={() => handleBatchQuickSelect('clear')}
                  className="min-h-[34px] px-3 py-1 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium text-stone-500 dark:text-slate-400 hover:bg-stone-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  Bỏ chọn
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {summaryRows.map((row) => {
                  const checked = batchSelectedIds.includes(row.student.id);
                  const draft = batchDrafts[row.student.id];
                  const toneLabel =
                    row.recommendedTone === 'praise'
                      ? 'Khen ngợi'
                      : row.recommendedTone === 'urgent'
                        ? 'Phối hợp gấp'
                        : 'Nhắc nhở nhẹ';

                  return (
                    <div
                      key={row.student.id}
                      className={`rounded-xl border p-4 space-y-3 transition-colors ${
                        checked
                          ? 'border-indigo-300 dark:border-indigo-700 bg-indigo-50/30 dark:bg-indigo-950/20'
                          : 'border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-950/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => toggleBatchStudent(row.student.id)}
                          className="flex items-start gap-2.5 text-left cursor-pointer min-w-0"
                        >
                          {checked ? (
                            <CheckSquare className="w-4 h-4 mt-0.5 shrink-0" style={{ color: primaryColor }} />
                          ) : (
                            <Square className="w-4 h-4 mt-0.5 shrink-0 text-stone-400" />
                          )}
                          <div className="min-w-0">
                            <div className="font-semibold text-sm text-stone-900 dark:text-white truncate">
                              {row.student.fullName}
                            </div>
                            <div className="text-[11px] text-stone-500 dark:text-slate-400">
                              PH: {row.student.parentName || '—'} · ĐTB:{' '}
                              <span className="font-mono-num">
                                {row.avg !== null ? row.avg.toFixed(2) : '—'}
                              </span>
                              {' · '}
                              <span
                                className={
                                  row.recommendedTone === 'praise'
                                    ? 'text-emerald-700 dark:text-emerald-400 font-medium'
                                    : row.recommendedTone === 'urgent'
                                      ? 'text-red-700 dark:text-red-400 font-medium'
                                      : 'text-amber-700 dark:text-amber-400 font-medium'
                                }
                              >
                                {toneLabel}
                              </span>
                            </div>
                          </div>
                        </button>
                        {draft?.sent && (
                          <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                            Đã chép/gửi
                          </span>
                        )}
                      </div>

                      {draft && (
                        <div className="space-y-2 pt-2 border-t border-stone-200/70 dark:border-slate-800">
                          <input
                            type="text"
                            value={draft.subject}
                            onChange={(e) =>
                              setBatchDrafts((prev) => ({
                                ...prev,
                                [row.student.id]: { ...draft, subject: e.target.value },
                              }))
                            }
                            className="w-full min-h-[34px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs font-semibold text-stone-900 dark:text-white"
                          />
                          <textarea
                            rows={4}
                            value={draft.message}
                            onChange={(e) =>
                              setBatchDrafts((prev) => ({
                                ...prev,
                                [row.student.id]: { ...draft, message: e.target.value },
                              }))
                            }
                            className="w-full rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2 text-xs leading-relaxed text-stone-800 dark:text-slate-100"
                          />
                          <div className="grid grid-cols-4 gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyBatchMessage(row.student, draft, row.recommendedTone)
                              }
                              className="min-h-[34px] px-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-800 text-[11px] font-semibold text-stone-900 dark:text-white flex items-center justify-center gap-1 cursor-pointer"
                            >
                              <Copy className="w-3 h-3" />
                              <span>Zalo</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenSmsApp(
                                  row.student,
                                  draft.message,
                                  draft.subject,
                                  row.recommendedTone,
                                )
                              }
                              className="min-h-[34px] px-2 rounded-lg border border-stone-200 dark:border-slate-700 text-[11px] font-semibold text-stone-700 dark:text-slate-200 flex items-center justify-center gap-1 cursor-pointer"
                            >
                              <Phone className="w-3 h-3" />
                              <span>SMS</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleOpenEmail(
                                  row.student,
                                  draft.message,
                                  draft.subject,
                                  row.recommendedTone,
                                )
                              }
                              className="min-h-[34px] px-2 rounded-lg border border-stone-200 dark:border-slate-700 text-[11px] font-semibold text-stone-700 dark:text-slate-200 flex items-center justify-center gap-1 cursor-pointer"
                            >
                              <Mail className="w-3 h-3" />
                              <span>Email</span>
                            </button>
                            <button
                              type="button"
                              disabled={exportingPdfId === row.student.id}
                              onClick={() =>
                                void handleExportPdf(
                                  row.student,
                                  true,
                                  draft.message,
                                  row.recommendedTone,
                                )
                              }
                              className="min-h-[34px] px-2 rounded-lg text-[11px] font-semibold text-white flex items-center justify-center gap-1 cursor-pointer"
                              style={{ backgroundColor: primaryColor }}
                            >
                              <FileDown className="w-3 h-3" />
                              <span>PDF</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>
      )}

      {/* MODE 3: AI PARENT-TEACHER MEETING ASSISTANT */}
      {reportMode === 'meeting' && (
        <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-4 border-b border-stone-200/80 dark:border-slate-800">
            <div>
              <h2 className="font-display text-base sm:text-lg font-bold text-stone-900 dark:text-white flex items-center gap-2">
                <Presentation className="w-5 h-5" style={{ color: primaryColor }} />
                <span>Trợ lý Họp phụ huynh — Lớp {currentClass?.name}</span>
              </h2>
              <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
                AI tự động tổng hợp dữ liệu điểm số, chuyên cần và nhật ký rèn luyện toàn lớp thành bài phát biểu &amp; kịch bản họp phụ huynh chuẩn mực (bảo mật danh tính học sinh cần kèm cặp).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={meetingDrafting}
                onClick={() => void handleGenerateMeetingBriefing(true)}
                className="min-h-[44px] px-4 py-2.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-800 text-xs sm:text-sm font-semibold text-stone-800 dark:text-slate-100 hover:bg-stone-100 dark:hover:bg-slate-700 whitespace-nowrap disabled:opacity-60 cursor-pointer"
              >
                Kịch bản nội bộ LAN
              </button>
              <button
                type="button"
                disabled={meetingDrafting}
                onClick={() => void handleGenerateMeetingBriefing(false)}
                className="min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-semibold text-white flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-60 cursor-pointer"
                style={{ backgroundColor: primaryColor }}
              >
                {meetingDrafting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang tổng hợp kịch bản...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-4 h-4" />
                    <span>AI tạo kịch bản họp</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Live Class Snapshot Used by AI */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-950/60 p-3.5">
              <div className="text-[11px] font-medium text-stone-500 dark:text-slate-400">
                Điểm TB chung cả lớp
              </div>
              <div className="font-display font-mono-num text-xl font-bold text-stone-900 dark:text-white mt-1">
                {classMeetingStats.classAvg !== null
                  ? classMeetingStats.classAvg.toFixed(2)
                  : '—'}
              </div>
            </div>
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-950/60 p-3.5">
              <div className="text-[11px] font-medium text-stone-500 dark:text-slate-400">
                Ghi nhận rèn luyện ({periodLabel})
              </div>
              <div className="font-display font-mono-num text-xl font-bold text-stone-900 dark:text-white mt-1">
                <span className="text-emerald-700 dark:text-emerald-400">
                  +{classMeetingStats.totalPos}
                </span>
                {' / '}
                <span className="text-amber-700 dark:text-amber-400">
                  {classMeetingStats.totalNeg}
                </span>
              </div>
            </div>
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-950/60 p-3.5">
              <div className="text-[11px] font-medium text-stone-500 dark:text-slate-400">
                Chuyên cần (Muộn / Vắng KP)
              </div>
              <div className="font-display font-mono-num text-xl font-bold text-stone-900 dark:text-white mt-1">
                {classMeetingStats.totalLate} / {classMeetingStats.totalUnexcused}
              </div>
            </div>
            <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-950/60 p-3.5">
              <div className="text-[11px] font-medium text-stone-500 dark:text-slate-400">
                Học sinh cần quan tâm thêm
              </div>
              <div className="font-display font-mono-num text-xl font-bold text-stone-900 dark:text-white mt-1">
                {classMeetingStats.attentionList.length} / {classStudents.length}
              </div>
            </div>
          </div>

          {meetingBriefing ? (
            <div className="rounded-2xl border border-stone-200 dark:border-slate-700 bg-stone-50/50 dark:bg-slate-950/60 p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-stone-200 dark:border-slate-800">
                <div>
                  <h3 className="font-display text-lg font-bold text-stone-900 dark:text-white">
                    {meetingBriefing.title}
                  </h3>
                  <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
                    {db.schoolConfig.schoolName} · Năm học {db.schoolConfig.academicYear} · GV: {currentUser.fullName}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleCopyMeetingBriefing()}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-stone-800 dark:text-slate-100 flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedMeeting ? (
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedMeeting ? 'Đã sao chép' : 'Sao chép kịch bản'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-stone-800 dark:text-slate-100 flex items-center gap-1.5 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>In kịch bản</span>
                  </button>
                </div>
              </div>

              <div className="space-y-4 text-sm text-stone-800 dark:text-slate-200 leading-relaxed">
                <div>
                  <h4 className="font-display font-bold text-stone-900 dark:text-white mb-1">
                    1. Lời mở đầu
                  </h4>
                  <p>{meetingBriefing.openingRemark}</p>
                </div>

                <div>
                  <h4 className="font-display font-bold text-stone-900 dark:text-white mb-1">
                    2. Thành tích học tập nổi bật
                  </h4>
                  <ul className="list-disc pl-5 space-y-1">
                    {meetingBriefing.academicHighlights.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h4 className="font-display font-bold text-stone-900 dark:text-white mb-1">
                    3. Điểm sáng nề nếp &amp; chuyên cần
                  </h4>
                  <ul className="list-disc pl-5 space-y-1">
                    {meetingBriefing.conductHighlights.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h4 className="font-display font-bold text-stone-900 dark:text-white mb-1">
                    4. Khó khăn &amp; Giải pháp phối hợp cùng gia đình
                  </h4>
                  <ul className="list-disc pl-5 space-y-1">
                    {meetingBriefing.challengesAndSolutions.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div>
                  <h4 className="font-display font-bold text-stone-900 dark:text-white mb-1">
                    5. Mục tiêu trọng tâm kỳ tới
                  </h4>
                  <ul className="list-disc pl-5 space-y-1">
                    {meetingBriefing.upcomingGoals.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>

                <div className="pt-2 border-t border-stone-200 dark:border-slate-800">
                  <h4 className="font-display font-bold text-stone-900 dark:text-white mb-1">
                    6. Lời kết &amp; Cảm ơn
                  </h4>
                  <p>{meetingBriefing.closingMessage}</p>
                </div>
              </div>
            </div>
          ) : (
            <div className="rounded-2xl border border-dashed border-stone-300 dark:border-slate-700 p-10 text-center space-y-2">
              <Presentation className="w-8 h-8 mx-auto text-stone-400" />
              <p className="text-sm font-semibold text-stone-800 dark:text-slate-200">
                Sẵn sàng tổng hợp kịch bản họp phụ huynh cho lớp {currentClass?.name}
              </p>
              <p className="text-xs text-stone-500 dark:text-slate-400 max-w-md mx-auto">
                Nhấn nút &ldquo;AI tạo kịch bản họp phụ huynh&rdquo; ở góc trên để AI tự động soạn bài phát biểu 6 phần dựa trên số liệu thực tế của lớp.
              </p>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
