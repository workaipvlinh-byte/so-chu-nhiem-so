import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  Camera,
  Download,
  FileSpreadsheet,
  Image as ImageIcon,
  Loader2,
  Lock,
  Plus,
  Save,
  Sliders,
  Sparkles,
  Trash2,
  Unlock,
  Upload,
} from 'lucide-react';
import type {
  AcademicTerm,
  AppDatabaseState,
  EvaluationType,
  GradeRecord,
  GradingCriterion,
  Student,
  Subject,
  TeacherAccount,
} from '../types';
import {
  canCustomizeSubjectCriteria,
  canEditGradeForClassSubject,
  getAccessibleClasses,
  getAccessibleSubjectsForClass,
} from '../lib/rbac';
import { computeWeightedAverage, formatDisplayDate, getAcademicTierLabel } from '../lib/grades';
import {
  downloadGradeTemplate,
  exportGradesToExcel,
  parseGradesExcel,
  type ParsedGradeImportRow,
} from '../lib/excel';
import { scanGradeSheetPhotoAI } from '../lib/api';
import { generateId } from '../lib/crypto';
import { Circular22SummaryPanel } from './Circular22SummaryPanel';

interface GradebookViewProps {
  db: AppDatabaseState;
  currentUser: TeacherAccount;
  controlledClassId?: string;
  onSelectClassId?: (classId: string) => void;
  savedReportComments?: Record<string, string>;
  onSaveReportComment?: (studentId: string, comment: string) => void;
  onResetReportComments?: (studentIds: string[]) => void;
  onOpenStudent360?: (student: Student) => void;
  onUpsertGrades: (records: GradeRecord[]) => void;
  onUpdateSubject: (subject: Subject) => void;
  onAddSubject: (subject: Subject) => void;
  onToggleGradeLock?: (term: AcademicTerm, locked: boolean, reason: string) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

type GradeSubTab = 'sheet' | 'summary' | 'criteria' | 'excel' | 'scan';

interface EditableScannedRow {
  studentId: string;
  studentCode: string;
  studentName: string;
  scores: Record<string, number | string>;
}

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

export const GradebookView: React.FC<GradebookViewProps> = ({
  db,
  currentUser,
  controlledClassId,
  onSelectClassId,
  savedReportComments,
  onSaveReportComment,
  onResetReportComments,
  onOpenStudent360,
  onUpsertGrades,
  onUpdateSubject,
  onAddSubject,
  onToggleGradeLock,
  onNotify,
}) => {
  const accessibleClasses = useMemo(
    () => getAccessibleClasses(currentUser, db.classes),
    [currentUser, db.classes],
  );

  const [subTab, setSubTab] = useState<GradeSubTab>('sheet');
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
  const [term, setTerm] = useState<AcademicTerm>('HK1');
  const [lockPromptOpen, setLockPromptOpen] = useState(false);
  const [lockReasonDraft, setLockReasonDraft] = useState('');

  const availableSubjects = useMemo(
    () => getAccessibleSubjectsForClass(currentUser, selectedClassId, db.subjects),
    [currentUser, selectedClassId, db.subjects],
  );

  const [selectedSubjectId, setSelectedSubjectId] = useState<string>(
    availableSubjects[0]?.id || db.subjects[0]?.id || '',
  );

  const effectiveSubjectId = useMemo(() => {
    if (availableSubjects.some((s) => s.id === selectedSubjectId)) return selectedSubjectId;
    return availableSubjects[0]?.id || '';
  }, [availableSubjects, selectedSubjectId]);

  const currentClass = db.classes.find((c) => c.id === selectedClassId);
  const currentSubject = db.subjects.find((s) => s.id === effectiveSubjectId);
  const classStudents = useMemo(
    () => db.students.filter((s) => s.classId === selectedClassId && s.status === 'active'),
    [db.students, selectedClassId],
  );

  const termLock = db.schoolConfig.gradeLocks?.[term];
  const isTermLocked = Boolean(termLock?.locked);
  const isAdmin = currentUser.role === 'ADMIN_BGH';

  const canEditSelected = Boolean(
    currentClass &&
      currentSubject &&
      !isTermLocked &&
      canEditGradeForClassSubject(currentUser, currentClass.id, currentSubject.id),
  );
  const canEditCriteria = Boolean(
    currentSubject && canCustomizeSubjectCriteria(currentUser, currentSubject.id),
  );

  // Criteria editor state
  const [newCriterionName, setNewCriterionName] = useState('');
  const [newCriterionWeight, setNewCriterionWeight] = useState(1);
  const [newCriterionMax, setNewCriterionMax] = useState(10);

  // New subject modal/inline creator (Admin)
  const [showNewSubjectForm, setShowNewSubjectForm] = useState(false);
  const [newSubName, setNewSubName] = useState('');
  const [newSubCode, setNewSubCode] = useState('');
  const [newSubType, setNewSubType] = useState<EvaluationType>('numeric');

  // Excel import preview state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [importPreview, setImportPreview] = useState<{
    matched: ParsedGradeImportRow[];
    unmatchedNames: string[];
  } | null>(null);

  // AI Camera / Photo Grade Sheet Scan state
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const galleryInputRef = useRef<HTMLInputElement | null>(null);
  const [scanImageDataUrl, setScanImageDataUrl] = useState<string | null>(null);
  const [scanMimeType, setScanMimeType] = useState<string>('image/jpeg');
  const [scanFileName, setScanFileName] = useState<string>('');
  const [scanningAi, setScanningAi] = useState(false);
  const [scanSummary, setScanSummary] = useState<string>('');
  const [scanRows, setScanRows] = useState<EditableScannedRow[]>([]);

  const primaryColor = db.schoolConfig.primaryColor || '#3730A3';

  const getRecord = (studentId: string): GradeRecord | undefined =>
    db.grades.find(
      (g) =>
        g.studentId === studentId &&
        g.classId === selectedClassId &&
        g.subjectId === effectiveSubjectId &&
        g.term === term,
    );

  const handleCellChange = (
    studentId: string,
    criterionId: string,
    rawVal: string,
    maxScore: number,
  ) => {
    if (!currentSubject || !currentClass || !canEditSelected) return;
    const existing = getRecord(studentId);
    const nextScores: Record<string, number | string> = { ...(existing?.scores || {}) };

    if (currentSubject.evaluationType === 'numeric') {
      if (rawVal.trim() === '') {
        delete nextScores[criterionId];
      } else {
        const parsed = parseFloat(rawVal.replace(',', '.'));
        if (Number.isNaN(parsed) || parsed < 0 || parsed > maxScore) return;
        nextScores[criterionId] = Math.round(parsed * 100) / 100;
      }
    } else {
      nextScores[criterionId] = rawVal;
    }

    const avg = computeWeightedAverage(nextScores, currentSubject);
    const updated: GradeRecord = {
      id: existing?.id || `gr_${studentId}_${currentSubject.id}_${term}`,
      studentId,
      classId: currentClass.id,
      subjectId: currentSubject.id,
      term,
      scores: nextScores,
      average: avg,
      qualitativeResult:
        existing?.qualitativeResult || (currentSubject.evaluationType === 'qualitative' ? 'Đạt' : null),
      updatedBy: currentUser.fullName,
      updatedAt: new Date().toISOString(),
    };
    onUpsertGrades([updated]);
  };

  const handleQualitativeResultChange = (
    studentId: string,
    result: 'Tốt' | 'Đạt' | 'Chưa đạt',
  ) => {
    if (!currentSubject || !currentClass || !canEditSelected) return;
    const existing = getRecord(studentId);
    const updated: GradeRecord = {
      id: existing?.id || `gr_${studentId}_${currentSubject.id}_${term}`,
      studentId,
      classId: currentClass.id,
      subjectId: currentSubject.id,
      term,
      scores: existing?.scores || {},
      average: null,
      qualitativeResult: result,
      updatedBy: currentUser.fullName,
      updatedAt: new Date().toISOString(),
    };
    onUpsertGrades([updated]);
  };

  // Criteria management handlers
  const handleAddCriterion = (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentSubject || !canEditCriteria) return;
    const name = newCriterionName.trim();
    if (!name) {
      onNotify('warning', 'Vui lòng nhập tên tiêu chí đánh giá.');
      return;
    }
    const newCriterion: GradingCriterion = {
      id: generateId('crit'),
      name,
      weight: Math.max(1, Number(newCriterionWeight) || 1),
      maxScore: Math.max(1, Number(newCriterionMax) || 10),
    };
    onUpdateSubject({
      ...currentSubject,
      criteria: [...currentSubject.criteria, newCriterion],
    });
    setNewCriterionName('');
    setNewCriterionWeight(1);
    setNewCriterionMax(10);
    onNotify('success', `Đã thêm tiêu chí "${name}" cho môn ${currentSubject.name}.`);
  };

  const handleUpdateCriterion = (critId: string, patch: Partial<GradingCriterion>) => {
    if (!currentSubject || !canEditCriteria) return;
    onUpdateSubject({
      ...currentSubject,
      criteria: currentSubject.criteria.map((c) => (c.id === critId ? { ...c, ...patch } : c)),
    });
  };

  const handleRemoveCriterion = (critId: string) => {
    if (!currentSubject || !canEditCriteria) return;
    if (currentSubject.criteria.length <= 1) {
      onNotify('warning', 'Mỗi môn học cần giữ lại ít nhất 1 tiêu chí đánh giá.');
      return;
    }
    onUpdateSubject({
      ...currentSubject,
      criteria: currentSubject.criteria.filter((c) => c.id !== critId),
    });
    onNotify('info', 'Đã xóa tiêu chí đánh giá.');
  };

  const handleToggleSubjectEvalType = (nextType: EvaluationType) => {
    if (!currentSubject || !canEditCriteria) return;
    onUpdateSubject({
      ...currentSubject,
      evaluationType: nextType,
    });
    onNotify(
      'success',
      `Đã chuyển môn ${currentSubject.name} sang thang ${nextType === 'numeric' ? 'điểm số' : 'nhận xét Đạt / Chưa đạt'}.`,
    );
  };

  const handleCreateSubject = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newSubName.trim();
    const code = newSubCode.trim().toUpperCase() || name.slice(0, 4).toUpperCase();
    if (!name) {
      onNotify('warning', 'Nhập tên môn học mới.');
      return;
    }
    const created: Subject = {
      id: generateId('sub'),
      code,
      name,
      evaluationType: newSubType,
      criteria:
        newSubType === 'numeric'
          ? [
              { id: generateId('c'), name: 'Thường xuyên', weight: 1, maxScore: 10 },
              { id: generateId('c'), name: 'Giữa kỳ', weight: 2, maxScore: 10 },
              { id: generateId('c'), name: 'Cuối kỳ', weight: 3, maxScore: 10 },
            ]
          : [
              { id: generateId('c'), name: 'Tham gia hoạt động', weight: 1, maxScore: 10 },
              { id: generateId('c'), name: 'Hoàn thành nhiệm vụ', weight: 1, maxScore: 10 },
            ],
    };
    onAddSubject(created);
    setSelectedSubjectId(created.id);
    setShowNewSubjectForm(false);
    setNewSubName('');
    setNewSubCode('');
    onNotify('success', `Đã tạo môn học mới: ${name}`);
  };

  // Excel upload handler
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !currentSubject) return;
    try {
      const result = await parseGradesExcel(file, classStudents, currentSubject);
      setImportPreview(result);
      onNotify(
        'info',
        `Đã đọc ${result.matched.length} học sinh từ tệp Excel. Kiểm tra và bấm Xác nhận cập nhật.`,
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Lỗi đọc tệp Excel.');
    } finally {
      e.target.value = '';
    }
  };

  const handleConfirmImport = () => {
    if (!importPreview || !currentClass || !currentSubject || !canEditSelected) return;
    const records: GradeRecord[] = importPreview.matched.map((row) => {
      const existing = getRecord(row.studentId);
      const mergedScores = { ...(existing?.scores || {}), ...row.scores };
      return {
        id: existing?.id || `gr_${row.studentId}_${currentSubject.id}_${term}`,
        studentId: row.studentId,
        classId: currentClass.id,
        subjectId: currentSubject.id,
        term,
        scores: mergedScores,
        average: computeWeightedAverage(mergedScores, currentSubject),
        qualitativeResult: row.qualitativeResult ?? existing?.qualitativeResult ?? null,
        updatedBy: currentUser.fullName,
        updatedAt: new Date().toISOString(),
      };
    });
    onUpsertGrades(records);
    setImportPreview(null);
    setSubTab('sheet');
    onNotify(
      'success',
      `Đã đồng bộ điểm thành công cho ${records.length} học sinh lớp ${currentClass.name}.`,
    );
  };

  // AI Photo Scan Handlers
  const handleSelectScanImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!ALLOWED_IMAGE_TYPES.has(file.type)) {
      onNotify('warning', 'Chỉ hỗ trợ ảnh định dạng JPG, PNG hoặc WebP.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      onNotify('warning', 'Dung lượng ảnh vượt quá 4MB. Vui lòng chụp lại hoặc chọn ảnh nhẹ hơn.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setScanImageDataUrl(reader.result);
        setScanMimeType(file.type);
        setScanFileName(file.name);
        setScanRows([]);
        setScanSummary('');
      }
    };
    reader.onerror = () => {
      onNotify('error', 'Không thể đọc tệp ảnh từ thiết bị.');
    };
    reader.readAsDataURL(file);
  };

  const handleRunPhotoScanAI = async () => {
    if (!scanImageDataUrl || !currentSubject || !currentClass) return;
    if (currentSubject.evaluationType !== 'numeric') {
      onNotify('warning', 'Tính năng quét ảnh bảng điểm số áp dụng cho các môn chấm thang điểm số.');
      return;
    }

    const base64Part = scanImageDataUrl.includes(',')
      ? scanImageDataUrl.split(',')[1]
      : scanImageDataUrl;

    setScanningAi(true);
    try {
      const result = await scanGradeSheetPhotoAI({
        imageBase64: base64Part,
        mimeType: scanMimeType,
        subjectName: currentSubject.name,
        students: classStudents.map((s) => ({
          id: s.id,
          code: s.code,
          fullName: s.fullName,
        })),
        criteria: currentSubject.criteria.map((c) => ({
          id: c.id,
          name: c.name,
          maxScore: c.maxScore,
        })),
      });

      setScanSummary(result.summary || '');
      const mapped: EditableScannedRow[] = result.entries.map((entry) => {
        const stu = classStudents.find((s) => s.id === entry.studentId);
        const scoresObj: Record<string, number | string> = {};
        for (const sc of entry.scores) {
          scoresObj[sc.criterionId] = sc.score;
        }
        return {
          studentId: entry.studentId,
          studentCode: stu?.code || '',
          studentName: stu?.fullName || entry.studentName,
          scores: scoresObj,
        };
      });

      setScanRows(mapped);
      if (mapped.length === 0) {
        onNotify(
          'warning',
          'AI chưa đọc được điểm số nào khớp danh sách học sinh lớp này. Hãy thử ảnh rõ nét hơn.',
        );
      } else {
        onNotify(
          'success',
          `AI đã nhận diện điểm cho ${mapped.length} học sinh. Kiểm tra lại và bấm Xác nhận điền vào sổ điểm.`,
        );
      }
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Không thể phân tích ảnh bảng điểm.');
    } finally {
      setScanningAi(false);
    }
  };

  const handleEditScannedScore = (
    studentId: string,
    criterionId: string,
    rawVal: string,
    maxScore: number,
  ) => {
    setScanRows((prev) =>
      prev.map((row) => {
        if (row.studentId !== studentId) return row;
        const nextScores = { ...row.scores };
        if (rawVal.trim() === '') {
          delete nextScores[criterionId];
        } else {
          const parsed = parseFloat(rawVal.replace(',', '.'));
          if (Number.isNaN(parsed) || parsed < 0 || parsed > maxScore) return row;
          nextScores[criterionId] = Math.round(parsed * 100) / 100;
        }
        return { ...row, scores: nextScores };
      }),
    );
  };

  const handleCommitScannedGrades = () => {
    if (!currentClass || !currentSubject || !canEditSelected || scanRows.length === 0) return;
    const now = new Date().toISOString();
    const records: GradeRecord[] = scanRows.map((row) => {
      const existing = getRecord(row.studentId);
      const mergedScores = { ...(existing?.scores || {}), ...row.scores };
      return {
        id: existing?.id || `gr_${row.studentId}_${currentSubject.id}_${term}`,
        studentId: row.studentId,
        classId: currentClass.id,
        subjectId: currentSubject.id,
        term,
        scores: mergedScores,
        average: computeWeightedAverage(mergedScores, currentSubject),
        qualitativeResult: existing?.qualitativeResult ?? null,
        updatedBy: currentUser.fullName,
        updatedAt: now,
      };
    });
    onUpsertGrades(records);
    setScanRows([]);
    setScanImageDataUrl(null);
    setScanSummary('');
    setSubTab('sheet');
    onNotify(
      'success',
      `Đã điền điểm từ ảnh quét AI cho ${records.length} học sinh lớp ${currentClass.name}.`,
    );
  };

  return (
    <div className="space-y-5">
      {/* Top Toolbar: Class / Subject / Term Selectors + Sub-tab Switcher */}
      <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 flex-1">
          <div>
            <label className="block text-[11px] font-medium text-stone-500 dark:text-slate-400 mb-1">
              Lớp học
            </label>
            <select
              value={selectedClassId}
              onChange={(e) => {
                setSelectedClassId(e.target.value);
                setImportPreview(null);
                setScanRows([]);
              }}
              className="w-full min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-medium text-stone-900 dark:text-slate-100"
            >
              {accessibleClasses.map((c) => (
                <option key={c.id} value={c.id}>
                  Lớp {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-stone-500 dark:text-slate-400 mb-1">
              Môn học
            </label>
            <select
              value={effectiveSubjectId}
              onChange={(e) => {
                setSelectedSubjectId(e.target.value);
                setImportPreview(null);
                setScanRows([]);
              }}
              className="w-full min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-medium text-stone-900 dark:text-slate-100"
            >
              {availableSubjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.evaluationType === 'numeric' ? 'Điểm số' : 'Nhận xét'})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-stone-500 dark:text-slate-400 mb-1">
              Học kỳ
            </label>
            <div className="grid grid-cols-2 p-1 rounded-xl bg-stone-100 dark:bg-slate-800 h-[40px]">
              {(['HK1', 'HK2'] as const).map((t) => {
                const locked = Boolean(db.schoolConfig.gradeLocks?.[t]?.locked);
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      setTerm(t);
                      setLockPromptOpen(false);
                      setLockReasonDraft('');
                    }}
                    className={`rounded-lg text-xs font-semibold transition-colors cursor-pointer inline-flex items-center justify-center gap-1 ${
                      term === t
                        ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-white shadow-xs'
                        : 'text-stone-600 dark:text-slate-400'
                    }`}
                  >
                    {locked && <Lock className="w-3 h-3 text-amber-600 dark:text-amber-400" />}
                    <span>{t === 'HK1' ? 'Học kỳ 1' : 'Học kỳ 2'}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center p-1 rounded-xl bg-stone-100 dark:bg-slate-800 text-xs font-medium shrink-0 self-start xl:self-end">
          {(
            [
              { id: 'sheet', label: 'Bảng điểm' },
              { id: 'summary', label: 'Tổng kết TT22' },
              { id: 'criteria', label: 'Tiêu chí môn' },
              { id: 'excel', label: 'Upload Excel' },
              { id: 'scan', label: 'Quét ảnh AI' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`min-h-[36px] px-3 py-1.5 rounded-lg whitespace-nowrap transition-colors flex items-center gap-1.5 cursor-pointer ${
                subTab === t.id
                  ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-white shadow-xs font-semibold'
                  : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
              }`}
            >
              {t.id === 'scan' && <Camera className="w-3.5 h-3.5" />}
              {t.id === 'summary' && <Award className="w-3.5 h-3.5" />}
              <span>{t.label}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Grade Lock Bar (Chốt khóa sổ điểm theo học kỳ) */}
      {(isTermLocked || (isAdmin && onToggleGradeLock)) && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs space-y-2.5 ${
            isTermLocked
              ? 'border-amber-200 dark:border-amber-800/70 bg-amber-50/80 dark:bg-amber-950/35 text-amber-950 dark:text-amber-200'
              : 'border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-stone-700 dark:text-slate-300'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              {isTermLocked ? (
                <Lock className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-400" />
              ) : (
                <Unlock className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
              )}
              <span>
                {isTermLocked ? (
                  <>
                    <strong>Sổ điểm {term} đã chốt khóa</strong> bởi {termLock?.lockedBy || 'Ban Giám Hiệu'}
                    {termLock?.lockedAt ? ` (${formatDisplayDate(termLock.lockedAt)} ${termLock.lockedAt.slice(11, 16)})` : ''}
                    {termLock?.reason ? ` · Lý do: ${termLock.reason}` : ''}. Mọi chỉnh sửa điểm tạm thời bị chặn để đảm bảo tính minh bạch.
                  </>
                ) : (
                  <>
                    Sổ điểm <strong>{term}</strong> đang mở nhập điểm. Sau khi chốt đợt thi, Ban Giám Hiệu có thể khóa sổ để tránh sửa điểm trái phép.
                  </>
                )}
              </span>
            </div>

            {isAdmin && onToggleGradeLock && !lockPromptOpen && (
              <button
                type="button"
                onClick={() => {
                  setLockReasonDraft(isTermLocked ? '' : `Chốt sổ điểm ${term}`);
                  setLockPromptOpen(true);
                }}
                className={`min-h-[34px] px-3.5 rounded-lg text-xs font-semibold whitespace-nowrap inline-flex items-center gap-1.5 cursor-pointer ${
                  isTermLocked
                    ? 'border border-amber-300 dark:border-amber-700 bg-white dark:bg-slate-900 text-amber-900 dark:text-amber-200 hover:bg-amber-100/50'
                    : 'border border-stone-200 dark:border-slate-700 text-stone-800 dark:text-slate-100 hover:bg-stone-50 dark:hover:bg-slate-800'
                }`}
              >
                {isTermLocked ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                <span>{isTermLocked ? `Mở khóa ${term}` : `Chốt khóa ${term}`}</span>
              </button>
            )}
          </div>

          {lockPromptOpen && isAdmin && onToggleGradeLock && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const trimmed = lockReasonDraft.trim();
                if (isTermLocked && trimmed.length < 3) {
                  onNotify('warning', 'Vui lòng ghi rõ lý do mở khóa sổ điểm (lưu vết kiểm toán).');
                  return;
                }
                onToggleGradeLock(term, !isTermLocked, trimmed || `Chốt sổ điểm ${term}`);
                setLockPromptOpen(false);
                setLockReasonDraft('');
              }}
              className="flex flex-wrap items-center gap-2 pt-2 border-t border-stone-200/70 dark:border-slate-800"
            >
              <input
                type="text"
                value={lockReasonDraft}
                onChange={(e) => setLockReasonDraft(e.target.value)}
                placeholder={
                  isTermLocked
                    ? 'Nhập lý do mở khóa sổ điểm (bắt buộc lưu Nhật ký kiểm toán)...'
                    : 'Ghi chú đợt chốt điểm (VD: Chốt điểm cuối kỳ HK1)...'
                }
                className="flex-1 min-w-[220px] min-h-[36px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs text-stone-900 dark:text-white"
              />
              <button
                type="submit"
                className="min-h-[36px] px-3.5 rounded-lg text-xs font-semibold text-white whitespace-nowrap cursor-pointer"
                style={{ backgroundColor: isTermLocked ? '#B45309' : primaryColor }}
              >
                {isTermLocked ? 'Xác nhận mở khóa' : 'Xác nhận khóa sổ'}
              </button>
              <button
                type="button"
                onClick={() => setLockPromptOpen(false)}
                className="min-h-[36px] px-3 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium text-stone-600 dark:text-slate-300 cursor-pointer"
              >
                Hủy
              </button>
            </form>
          )}
        </div>
      )}

      {/* RBAC Read-only notice */}
      {currentSubject && !isTermLocked && !canEditSelected && (
        <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50 dark:bg-slate-900/60 px-4 py-3 text-xs text-stone-600 dark:text-slate-300 flex items-center gap-2">
          <Lock className="w-4 h-4 shrink-0 text-stone-500" />
          <span>
            Bạn đang xem sổ điểm môn <strong>{currentSubject.name}</strong> ở chế độ <strong>chỉ đọc</strong> theo phân quyền chủ nhiệm (chỉ giáo viên bộ môn được phân công hoặc Ban Giám Hiệu mới có quyền chỉnh sửa điểm).
          </span>
        </div>
      )}

      {/* SUBTAB 1: Spreadsheet Gradebook */}
      {subTab === 'sheet' && currentSubject && currentClass && (
        <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="px-5 py-4 border-b border-stone-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-stone-900 dark:text-white">
                Sổ điểm môn {currentSubject.name} · Lớp {currentClass.name} · {term}
              </h3>
              <p className="text-xs text-stone-500 dark:text-slate-400">
                Nhập trực tiếp trên ô để tự động tính điểm trung bình và lưu cục bộ tức thì
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                exportGradesToExcel(classStudents, db.grades, currentClass, currentSubject, term)
              }
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Xuất Excel bảng điểm</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-stone-200 dark:border-slate-800 text-xs font-medium text-stone-500 dark:text-slate-400 bg-stone-50/70 dark:bg-slate-950/50">
                  <th className="px-4 py-3 w-12">STT</th>
                  <th className="px-4 py-3 min-w-[180px]">Học sinh</th>
                  {currentSubject.criteria.map((c) => (
                    <th key={c.id} className="px-3 py-3 text-center min-w-[116px]">
                      <div>{c.name}</div>
                      {currentSubject.evaluationType === 'numeric' && (
                        <div className="text-[10px] font-mono-num text-stone-400">
                          HS {c.weight} · Max {c.maxScore}
                        </div>
                      )}
                    </th>
                  ))}
                  <th className="px-4 py-3 text-right min-w-[100px]">
                    {currentSubject.evaluationType === 'numeric' ? 'Điểm TB' : 'Xếp loại'}
                  </th>
                  <th className="px-4 py-3 text-right min-w-[110px]">Mức đạt</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-slate-800/80">
                {classStudents.map((student, idx) => {
                  const rec = getRecord(student.id);
                  return (
                    <tr
                      key={student.id}
                      className="hover:bg-stone-50/50 dark:hover:bg-slate-800/30"
                    >
                      <td className="px-4 py-2.5 font-mono-num text-xs text-stone-400">
                        {idx + 1}
                      </td>
                      <td className="px-4 py-2.5">
                        <button
                          type="button"
                          onClick={() => onOpenStudent360?.(student)}
                          className="text-left font-medium text-stone-900 dark:text-slate-100 hover:underline cursor-pointer"
                        >
                          {student.fullName}
                        </button>
                        <div className="text-[11px] font-mono-num text-stone-400">
                          {student.code}
                        </div>
                      </td>
                      {currentSubject.criteria.map((c, cIdx) => {
                        const cellVal = rec?.scores?.[c.id] ?? '';
                        const numericVal =
                          typeof cellVal === 'number'
                            ? cellVal
                            : cellVal !== ''
                              ? Number(cellVal)
                              : null;
                        const isLowScore =
                          numericVal !== null && !Number.isNaN(numericVal) && numericVal < 5;
                        return (
                          <td key={c.id} className="px-2 py-2 text-center">
                            {currentSubject.evaluationType === 'numeric' ? (
                              <input
                                type="number"
                                step="0.25"
                                min={0}
                                max={c.maxScore}
                                disabled={!canEditSelected}
                                data-grade-cell={`${idx}-${cIdx}`}
                                value={cellVal}
                                onChange={(e) =>
                                  handleCellChange(student.id, c.id, e.target.value, c.maxScore)
                                }
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === 'ArrowDown') {
                                    e.preventDefault();
                                    const nextEl = document.querySelector<HTMLInputElement>(
                                      `input[data-grade-cell="${idx + 1}-${cIdx}"]`,
                                    );
                                    nextEl?.focus();
                                    nextEl?.select();
                                  } else if (e.key === 'ArrowUp') {
                                    e.preventDefault();
                                    const prevEl = document.querySelector<HTMLInputElement>(
                                      `input[data-grade-cell="${idx - 1}-${cIdx}"]`,
                                    );
                                    prevEl?.focus();
                                    prevEl?.select();
                                  }
                                }}
                                placeholder="—"
                                className={`w-20 min-h-[36px] text-center font-mono-num text-sm rounded-lg border bg-white dark:bg-slate-950 disabled:bg-stone-50 dark:disabled:bg-slate-900 disabled:text-stone-500 focus:outline-none focus:ring-2 focus:ring-indigo-500/30 ${
                                  isLowScore
                                    ? 'border-red-300 dark:border-red-800 bg-red-50/50 dark:bg-red-950/30 text-red-700 dark:text-red-300 font-semibold'
                                    : 'border-stone-200 dark:border-slate-700 text-stone-900 dark:text-slate-100'
                                }`}
                              />
                            ) : (
                              <select
                                disabled={!canEditSelected}
                                value={String(cellVal || 'Đạt')}
                                onChange={(e) =>
                                  handleCellChange(student.id, c.id, e.target.value, c.maxScore)
                                }
                                className="min-h-[36px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-xs text-stone-900 dark:text-slate-100 disabled:opacity-60"
                              >
                                <option value="Tốt">Tốt</option>
                                <option value="Đạt">Đạt</option>
                                <option value="Chưa đạt">Chưa đạt</option>
                              </select>
                            )}
                          </td>
                        );
                      })}

                      <td className="px-4 py-2.5 text-right">
                        {currentSubject.evaluationType === 'numeric' ? (
                          <span
                            className="font-mono-num font-bold text-sm"
                            style={{ color: primaryColor }}
                          >
                            {rec?.average !== null && rec?.average !== undefined
                              ? rec.average.toFixed(2)
                              : '—'}
                          </span>
                        ) : (
                          <select
                            disabled={!canEditSelected}
                            value={rec?.qualitativeResult || 'Đạt'}
                            onChange={(e) =>
                              handleQualitativeResultChange(
                                student.id,
                                e.target.value as 'Tốt' | 'Đạt' | 'Chưa đạt',
                              )
                            }
                            className="min-h-[34px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 text-xs font-semibold text-stone-900 dark:text-slate-100 disabled:opacity-60"
                          >
                            <option value="Tốt">Tốt</option>
                            <option value="Đạt">Đạt</option>
                            <option value="Chưa đạt">Chưa đạt</option>
                          </select>
                        )}
                      </td>

                      <td className="px-4 py-2.5 text-right text-xs text-stone-600 dark:text-slate-300">
                        {currentSubject.evaluationType === 'numeric'
                          ? getAcademicTierLabel(rec?.average ?? null)
                          : rec?.qualitativeResult || 'Đạt'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* SUBTAB 1.5: Circular 22 Year-End Summary & Batch Report Card Comments */}
      {subTab === 'summary' && (
        <Circular22SummaryPanel
          db={db}
          classroom={currentClass}
          savedComments={savedReportComments}
          onSaveComment={onSaveReportComment}
          onResetComments={onResetReportComments}
          onOpenStudent360={onOpenStudent360}
          onNotify={onNotify}
        />
      )}

      {/* SUBTAB 2: Custom Grading Criteria per Subject */}
      {subTab === 'criteria' && currentSubject && (
        <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-stone-200/80 dark:border-slate-800">
            <div>
              <h3 className="font-display text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
                <Sliders className="w-4 h-4" />
                <span>Tùy chỉnh tiêu chí đánh giá môn {currentSubject.name}</span>
              </h3>
              <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
                Giáo viên có thể tự thiết lập cột điểm, trọng số hệ số, thang điểm tối đa hoặc chuyển sang đánh giá nhận xét định tính.
              </p>
            </div>
            {currentUser.role === 'ADMIN_BGH' && (
              <button
                type="button"
                onClick={() => setShowNewSubjectForm((v) => !v)}
                className="min-h-[38px] px-3.5 py-2 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-semibold text-stone-800 dark:text-slate-100 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Thêm môn học mới</span>
              </button>
            )}
          </div>

          {showNewSubjectForm && currentUser.role === 'ADMIN_BGH' && (
            <form
              onSubmit={handleCreateSubject}
              className="rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50/70 dark:bg-slate-950/60 p-4 grid sm:grid-cols-4 gap-3 items-end"
            >
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Tên môn học
                </label>
                <input
                  type="text"
                  value={newSubName}
                  onChange={(e) => setNewSubName(e.target.value)}
                  placeholder="VD: Tin học, Lịch sử..."
                  className="w-full min-h-[40px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Mã môn
                </label>
                <input
                  type="text"
                  value={newSubCode}
                  onChange={(e) => setNewSubCode(e.target.value)}
                  placeholder="VD: TINH"
                  className="w-full min-h-[40px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Hình thức đánh giá
                </label>
                <select
                  value={newSubType}
                  onChange={(e) => setNewSubType(e.target.value as EvaluationType)}
                  className="w-full min-h-[40px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                >
                  <option value="numeric">Thang điểm số (có hệ số)</option>
                  <option value="qualitative">Nhận xét (Tốt / Đạt / Chưa đạt)</option>
                </select>
              </div>
              <button
                type="submit"
                className="min-h-[40px] px-4 rounded-lg text-sm font-semibold text-white cursor-pointer"
                style={{ backgroundColor: primaryColor }}
              >
                Tạo môn học
              </button>
            </form>
          )}

          {/* Evaluation Mode Selector */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-sm font-medium text-stone-800 dark:text-slate-200">
              Hình thức tính điểm môn {currentSubject.name}
            </span>
            <div className="flex items-center p-1 rounded-xl bg-stone-100 dark:bg-slate-800 text-xs font-medium">
              <button
                type="button"
                disabled={!canEditCriteria}
                onClick={() => handleToggleSubjectEvalType('numeric')}
                className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer disabled:opacity-50 ${
                  currentSubject.evaluationType === 'numeric'
                    ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-white shadow-xs font-semibold'
                    : 'text-stone-600 dark:text-slate-400'
                }`}
              >
                Thang điểm số (trọng số)
              </button>
              <button
                type="button"
                disabled={!canEditCriteria}
                onClick={() => handleToggleSubjectEvalType('qualitative')}
                className={`px-3 py-1.5 rounded-lg transition-colors cursor-pointer disabled:opacity-50 ${
                  currentSubject.evaluationType === 'qualitative'
                    ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-white shadow-xs font-semibold'
                    : 'text-stone-600 dark:text-slate-400'
                }`}
              >
                Nhận xét (Đạt / Chưa đạt)
              </button>
            </div>
          </div>

          {/* Criteria List */}
          <div className="space-y-2.5">
            {currentSubject.criteria.map((c, idx) => (
              <div
                key={c.id}
                className="rounded-xl border border-stone-200 dark:border-slate-800 p-3.5 grid grid-cols-1 sm:grid-cols-12 gap-3 items-center"
              >
                <div className="sm:col-span-5">
                  <label className="block text-[11px] text-stone-400 mb-0.5">
                    Tiêu chí {idx + 1}
                  </label>
                  <input
                    type="text"
                    disabled={!canEditCriteria}
                    value={c.name}
                    onChange={(e) => handleUpdateCriterion(c.id, { name: e.target.value })}
                    className="w-full min-h-[38px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-medium disabled:opacity-60"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-[11px] text-stone-400 mb-0.5">
                    Hệ số trọng số
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    disabled={!canEditCriteria || currentSubject.evaluationType === 'qualitative'}
                    value={c.weight}
                    onChange={(e) =>
                      handleUpdateCriterion(c.id, {
                        weight: Math.max(1, Number(e.target.value) || 1),
                      })
                    }
                    className="w-full min-h-[38px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono-num disabled:opacity-50"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-[11px] text-stone-400 mb-0.5">
                    Điểm tối đa
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    disabled={!canEditCriteria || currentSubject.evaluationType === 'qualitative'}
                    value={c.maxScore}
                    onChange={(e) =>
                      handleUpdateCriterion(c.id, {
                        maxScore: Math.max(1, Number(e.target.value) || 10),
                      })
                    }
                    className="w-full min-h-[38px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono-num disabled:opacity-50"
                  />
                </div>
                <div className="sm:col-span-1 flex justify-end">
                  {canEditCriteria && (
                    <button
                      type="button"
                      onClick={() => handleRemoveCriterion(c.id)}
                      aria-label="Xóa tiêu chí"
                      className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-stone-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {canEditCriteria && (
            <form
              onSubmit={handleAddCriterion}
              className="pt-4 border-t border-stone-200/80 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end"
            >
              <div className="sm:col-span-5">
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Thêm tiêu chí mới
                </label>
                <input
                  type="text"
                  value={newCriterionName}
                  onChange={(e) => setNewCriterionName(e.target.value)}
                  placeholder="VD: Thực hành, Thuyết trình nhóm, Điểm cộng..."
                  className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Hệ số
                </label>
                <input
                  type="number"
                  min={1}
                  max={5}
                  value={newCriterionWeight}
                  onChange={(e) => setNewCriterionWeight(Number(e.target.value))}
                  className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono-num"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Điểm tối đa
                </label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={newCriterionMax}
                  onChange={(e) => setNewCriterionMax(Number(e.target.value))}
                  className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono-num"
                />
              </div>
              <div className="sm:col-span-3">
                <button
                  type="submit"
                  className="w-full min-h-[42px] px-4 rounded-xl text-sm font-semibold text-white flex items-center justify-center gap-1.5 cursor-pointer"
                  style={{ backgroundColor: primaryColor }}
                >
                  <Plus className="w-4 h-4" />
                  <span>Thêm tiêu chí</span>
                </button>
              </div>
            </form>
          )}
        </section>
      )}

      {/* SUBTAB 3: Excel Bulk Upload & Sync */}
      {subTab === 'excel' && currentSubject && currentClass && (
        <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-emerald-700 dark:text-emerald-400" />
                <span>Upload &amp; Đồng bộ điểm từ tệp Excel (.xlsx / .csv)</span>
              </h3>
              <p className="text-xs text-stone-500 dark:text-slate-400 mt-1">
                Mẫu tải về tự động tạo sẵn cột đúng theo tiêu chí hiện tại của môn {currentSubject.name} và danh sách học sinh lớp {currentClass.name}.
              </p>
            </div>
            <button
              type="button"
              onClick={() => downloadGradeTemplate(classStudents, currentClass, currentSubject, term)}
              className="min-h-[42px] px-4 py-2 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-semibold text-stone-800 dark:text-slate-100 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>Tải tệp mẫu Excel</span>
            </button>
          </div>

          <div className="rounded-2xl border border-dashed border-stone-300 dark:border-slate-700 bg-stone-50/50 dark:bg-slate-950/40 p-8 text-center space-y-3">
            <Upload className="w-8 h-8 mx-auto text-stone-400" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-stone-900 dark:text-white">
                Chọn tệp bảng điểm Excel để đối chiếu &amp; nhập hàng loạt
              </p>
              <p className="text-xs text-stone-500 dark:text-slate-400">
                Hỗ trợ .xlsx, .xls, .csv (tối đa 5MB) · Tự động khớp theo Mã HS hoặc Họ tên
              </p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,.csv"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={!canEditSelected}
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[42px] px-5 py-2.5 rounded-xl text-sm font-semibold text-white disabled:opacity-50 cursor-pointer"
              style={{ backgroundColor: primaryColor }}
            >
              {canEditSelected ? 'Chọn tệp từ thiết bị' : 'Không có quyền sửa điểm môn này'}
            </button>
          </div>

          {importPreview && (
            <div className="space-y-4 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-sm font-semibold text-stone-900 dark:text-white">
                  Xem trước dữ liệu khớp ({importPreview.matched.length} học sinh)
                  {importPreview.unmatchedNames.length > 0 && (
                    <span className="ml-2 text-xs font-normal text-amber-700 dark:text-amber-400">
                      · {importPreview.unmatchedNames.length} dòng chưa khớp lớp {currentClass.name}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setImportPreview(null)}
                    className="min-h-[38px] px-3.5 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={handleConfirmImport}
                    className="min-h-[38px] px-4 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                    style={{ backgroundColor: primaryColor }}
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Xác nhận cập nhật điểm</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-stone-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-stone-50 dark:bg-slate-950 border-b border-stone-200 dark:border-slate-800 text-stone-500">
                      <th className="px-3 py-2.5">Mã HS</th>
                      <th className="px-3 py-2.5">Họ tên</th>
                      {currentSubject.criteria.map((c) => (
                        <th key={c.id} className="px-3 py-2.5 text-right">
                          {c.name}
                        </th>
                      ))}
                      <th className="px-3 py-2.5 text-right">ĐTB mới</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                    {importPreview.matched.map((r) => (
                      <tr key={r.studentId}>
                        <td className="px-3 py-2 font-mono-num">{r.studentCode}</td>
                        <td className="px-3 py-2 font-medium text-stone-900 dark:text-slate-100">
                          {r.studentName}
                        </td>
                        {currentSubject.criteria.map((c) => (
                          <td key={c.id} className="px-3 py-2 text-right font-mono-num">
                            {r.scores[c.id] ?? '—'}
                          </td>
                        ))}
                        <td className="px-3 py-2 text-right font-mono-num font-bold text-indigo-700 dark:text-indigo-400">
                          {r.average !== null ? r.average.toFixed(2) : r.qualitativeResult || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* SUBTAB 4: AI Camera / Photo OCR Grade Sheet Scanner */}
      {subTab === 'scan' && currentSubject && currentClass && (
        <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-stone-200/80 dark:border-slate-800">
            <div>
              <h3 className="font-display text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
                <Camera className="w-5 h-5" style={{ color: primaryColor }} />
                <span>Chụp ảnh bảng điểm giấy — AI tự nhận diện &amp; điền sổ</span>
              </h3>
              <p className="text-xs text-stone-500 dark:text-slate-400 mt-1">
                Chụp ảnh sổ điểm viết tay hoặc bảng điểm in giấy của lớp {currentClass.name} (môn {currentSubject.name}). AI sẽ đối chiếu tên học sinh và từng cột điểm để bạn duyệt trước khi lưu.
              </p>
            </div>
          </div>

          <input
            ref={cameraInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            capture="environment"
            onChange={handleSelectScanImage}
            className="hidden"
          />
          <input
            ref={galleryInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={handleSelectScanImage}
            className="hidden"
          />

          <div className="rounded-2xl border border-dashed border-stone-300 dark:border-slate-700 bg-stone-50/50 dark:bg-slate-950/40 p-6 sm:p-8 text-center space-y-4">
            {scanImageDataUrl ? (
              <div className="space-y-4">
                <div className="max-w-md mx-auto rounded-xl overflow-hidden border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                  <img
                    src={scanImageDataUrl}
                    alt="Ảnh bảng điểm chờ AI nhận diện"
                    className="w-full max-h-72 object-contain"
                  />
                </div>
                <p className="text-xs text-stone-500 dark:text-slate-400">{scanFileName}</p>
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    disabled={scanningAi}
                    onClick={() => galleryInputRef.current?.click()}
                    className="min-h-[42px] px-4 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-stone-700 dark:text-slate-200 cursor-pointer"
                  >
                    Chọn ảnh khác
                  </button>
                  <button
                    type="button"
                    disabled={scanningAi || !canEditSelected}
                    onClick={() => void handleRunPhotoScanAI()}
                    className="min-h-[42px] px-5 py-2 rounded-xl text-sm font-semibold text-white flex items-center gap-2 whitespace-nowrap disabled:opacity-50 cursor-pointer"
                    style={{ backgroundColor: primaryColor }}
                  >
                    {scanningAi ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>AI đang đọc ảnh bảng điểm...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4" />
                        <span>AI đọc bảng điểm ngay</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <Camera className="w-9 h-9 mx-auto text-stone-400" />
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-stone-900 dark:text-white">
                    Chụp ảnh trực tiếp trên điện thoại hoặc tải ảnh bảng điểm sẵn có
                  </p>
                  <p className="text-xs text-stone-500 dark:text-slate-400">
                    Hỗ trợ JPG, PNG, WebP (tối đa 4MB) · Khuyến nghị chụp thẳng góc, đủ sáng
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={!canEditSelected}
                    onClick={() => cameraInputRef.current?.click()}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl text-sm font-semibold text-white flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                    style={{ backgroundColor: primaryColor }}
                  >
                    <Camera className="w-4 h-4" />
                    <span>Chụp ảnh bảng điểm</span>
                  </button>
                  <button
                    type="button"
                    disabled={!canEditSelected}
                    onClick={() => galleryInputRef.current?.click()}
                    className="min-h-[44px] px-5 py-2.5 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-sm font-semibold text-stone-800 dark:text-slate-100 flex items-center gap-2 disabled:opacity-50 cursor-pointer"
                  >
                    <ImageIcon className="w-4 h-4" />
                    <span>Chọn ảnh từ thiết bị</span>
                  </button>
                </div>
              </>
            )}
          </div>

          {scanRows.length > 0 && (
            <div className="space-y-4 pt-2">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-bold text-stone-900 dark:text-white">
                    Kết quả AI nhận diện ({scanRows.length} học sinh) — có thể sửa trực tiếp trước khi lưu
                  </h4>
                  {scanSummary && (
                    <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
                      {scanSummary}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setScanRows([])}
                    className="min-h-[38px] px-3.5 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                  >
                    Hủy
                  </button>
                  <button
                    type="button"
                    onClick={handleCommitScannedGrades}
                    className="min-h-[38px] px-4 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                    style={{ backgroundColor: primaryColor }}
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Xác nhận điền vào sổ điểm</span>
                  </button>
                </div>
              </div>

              <div className="overflow-x-auto rounded-xl border border-stone-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-stone-50 dark:bg-slate-950 border-b border-stone-200 dark:border-slate-800 text-stone-500">
                      <th className="px-3 py-2.5">Mã HS</th>
                      <th className="px-3 py-2.5">Học sinh</th>
                      {currentSubject.criteria.map((c) => (
                        <th key={c.id} className="px-3 py-2.5 text-center">
                          {c.name}
                        </th>
                      ))}
                      <th className="px-3 py-2.5 text-right">ĐTB dự kiến</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                    {scanRows.map((row) => {
                      const existing = getRecord(row.studentId);
                      const merged = { ...(existing?.scores || {}), ...row.scores };
                      const previewAvg = computeWeightedAverage(merged, currentSubject);
                      return (
                        <tr key={row.studentId}>
                          <td className="px-3 py-2 font-mono-num text-stone-500">
                            {row.studentCode}
                          </td>
                          <td className="px-3 py-2 font-medium text-stone-900 dark:text-slate-100">
                            {row.studentName}
                          </td>
                          {currentSubject.criteria.map((c) => (
                            <td key={c.id} className="px-2 py-2 text-center">
                              <input
                                type="number"
                                step="0.25"
                                min={0}
                                max={c.maxScore}
                                value={row.scores[c.id] ?? ''}
                                onChange={(e) =>
                                  handleEditScannedScore(
                                    row.studentId,
                                    c.id,
                                    e.target.value,
                                    c.maxScore,
                                  )
                                }
                                placeholder="—"
                                className="w-16 min-h-[34px] text-center font-mono-num text-xs rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-stone-900 dark:text-slate-100"
                              />
                            </td>
                          ))}
                          <td className="px-3 py-2 text-right font-mono-num font-bold text-indigo-700 dark:text-indigo-400">
                            {previewAvg !== null ? previewAvg.toFixed(2) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
