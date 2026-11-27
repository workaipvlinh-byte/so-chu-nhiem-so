import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Edit3,
  FileSpreadsheet,
  FolderPlus,
  Plus,
  Printer,
  Search,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import type {
  AppDatabaseState,
  Classroom,
  GradeLevel,
  SchoolStage,
  Student,
  TeacherAccount,
} from '../types';
import {
  canManageGradeLevelsAndClasses,
  canManageStudentsInClass,
  getAccessibleClasses,
} from '../lib/rbac';
import {
  downloadStudentTemplate,
  exportStudentsToExcel,
  parseStudentsExcel,
} from '../lib/excel';
import { exportParentMeetingSignInPdf } from '../lib/pdf';
import { generateId } from '../lib/crypto';
import { formatDisplayDate } from '../lib/grades';
import { normalizeVietnamese } from '../lib/teacherPrefs';

interface ClassesAndStudentsViewProps {
  db: AppDatabaseState;
  currentUser: TeacherAccount;
  controlledClassId?: string;
  onSelectClassId?: (classId: string) => void;
  onOpenStudent360?: (student: Student) => void;
  onAddGradeLevel: (gl: GradeLevel) => void;
  onDeleteGradeLevel: (id: string) => void;
  onAddClass: (cls: Classroom) => void;
  onUpdateClass: (cls: Classroom) => void;
  onDeleteClass: (id: string) => void;
  onUpsertStudent: (student: Student) => void;
  onBulkAddStudents: (students: Student[], classId: string) => void;
  onDeleteStudent: (studentId: string) => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

export const ClassesAndStudentsView: React.FC<ClassesAndStudentsViewProps> = ({
  db,
  currentUser,
  controlledClassId,
  onSelectClassId,
  onOpenStudent360,
  onAddGradeLevel,
  onDeleteGradeLevel,
  onAddClass,
  onUpdateClass,
  onDeleteClass,
  onUpsertStudent,
  onBulkAddStudents,
  onDeleteStudent,
  onNotify,
}) => {
  const canManageStructure = canManageGradeLevelsAndClasses(currentUser);
  const accessibleClasses = useMemo(
    () => getAccessibleClasses(currentUser, db.classes),
    [currentUser, db.classes],
  );

  const [selectedGradeId, setSelectedGradeId] = useState<string>('all');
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
  const [searchQuery, setSearchQuery] = useState('');

  // Forms for flexible Grade Level & Class
  const [showGradeForm, setShowGradeForm] = useState(false);
  const [newGradeName, setNewGradeName] = useState('');
  const [newGradeStage, setNewGradeStage] = useState<SchoolStage>('THCS');

  const [showClassForm, setShowClassForm] = useState(false);
  const [newClassName, setNewClassName] = useState('');
  const [newClassGradeId, setNewClassGradeId] = useState(db.gradeLevels[0]?.id || '');
  const [newClassHomeroomId, setNewClassHomeroomId] = useState<string>('');

  // Student add/edit modal state
  const [editingStudent, setEditingStudent] = useState<Student | null>(null);
  const [studentModalOpen, setStudentModalOpen] = useState(false);

  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const primaryColor = db.schoolConfig.primaryColor || '#3730A3';

  const visibleClasses = useMemo(() => {
    if (selectedGradeId === 'all') return accessibleClasses;
    return accessibleClasses.filter((c) => c.gradeLevelId === selectedGradeId);
  }, [accessibleClasses, selectedGradeId]);

  const effectiveClassId = useMemo(() => {
    if (visibleClasses.some((c) => c.id === selectedClassId)) return selectedClassId;
    return visibleClasses[0]?.id || '';
  }, [visibleClasses, selectedClassId]);

  const currentClass = db.classes.find((c) => c.id === effectiveClassId);
  const canEditStudents = Boolean(
    currentClass && canManageStudentsInClass(currentUser, currentClass.id),
  );

  const allClassStudents = useMemo(
    () => db.students.filter((s) => s.classId === effectiveClassId && s.status === 'active'),
    [db.students, effectiveClassId],
  );

  const classStudents = useMemo(() => {
    const q = normalizeVietnamese(searchQuery);
    if (!q) return allClassStudents;
    return allClassStudents.filter(
      (s) =>
        normalizeVietnamese(s.fullName).includes(q) ||
        normalizeVietnamese(s.code).includes(q) ||
        normalizeVietnamese(s.parentName).includes(q) ||
        normalizeVietnamese(s.parentPhone).includes(q),
    );
  }, [allClassStudents, searchQuery]);

  const handleCreateGradeLevel = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newGradeName.trim();
    if (!name) {
      onNotify('warning', 'Vui lòng nhập tên khối lớp (VD: Khối 6, Khối 11, Khối Chuyên).');
      return;
    }
    const created: GradeLevel = {
      id: generateId('gl'),
      name,
      stage: newGradeStage,
      order: db.gradeLevels.length + 1,
    };
    onAddGradeLevel(created);
    setNewGradeName('');
    setShowGradeForm(false);
    setSelectedGradeId(created.id);
    onNotify('success', `Đã thêm ${name} (${newGradeStage}).`);
  };

  const handleCreateClass = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newClassName.trim();
    if (!name || !newClassGradeId) {
      onNotify('warning', 'Vui lòng nhập tên lớp và chọn khối.');
      return;
    }
    const created: Classroom = {
      id: generateId('cls'),
      gradeLevelId: newClassGradeId,
      name,
      academicYear: db.schoolConfig.academicYear,
      homeroomTeacherId: newClassHomeroomId || null,
      note: '',
    };
    onAddClass(created);
    setNewClassName('');
    setShowClassForm(false);
    setSelectedClassId(created.id);
    onNotify('success', `Đã tạo lớp ${name}.`);
  };

  const openNewStudentModal = () => {
    if (!currentClass) return;
    const nextIdx = db.students.filter((s) => s.classId === currentClass.id).length + 1;
    setEditingStudent({
      id: '',
      code: `HS${currentClass.name}-${String(nextIdx).padStart(2, '0')}`,
      fullName: '',
      gender: 'Nữ',
      dob: '2013-01-01',
      classId: currentClass.id,
      parentName: '',
      parentPhone: '',
      parentEmail: '',
      status: 'active',
      note: '',
    });
    setStudentModalOpen(true);
  };

  const handleSaveStudent = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStudent || !currentClass) return;
    if (!editingStudent.fullName.trim()) {
      onNotify('warning', 'Vui lòng nhập họ và tên học sinh.');
      return;
    }
    const finalStudent: Student = {
      ...editingStudent,
      id: editingStudent.id || generateId('hs'),
      fullName: editingStudent.fullName.trim(),
      code: editingStudent.code.trim() || `HS-${Date.now().toString(36).slice(-4).toUpperCase()}`,
      classId: currentClass.id,
    };
    onUpsertStudent(finalStudent);
    setStudentModalOpen(false);
    setEditingStudent(null);
    onNotify(
      'success',
      editingStudent.id
        ? `Đã cập nhật thông tin em ${finalStudent.fullName}.`
        : `Đã thêm em ${finalStudent.fullName} vào lớp ${currentClass.name}.`,
    );
  };

  const handleImportStudentsExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !currentClass) return;
    try {
      const parsed = await parseStudentsExcel(file);
      const newStudents: Student[] = parsed.map((row) => ({
        id: generateId('hs'),
        code: row.code,
        fullName: row.fullName,
        gender: row.gender,
        dob: row.dob,
        classId: currentClass.id,
        parentName: row.parentName,
        parentPhone: row.parentPhone,
        parentEmail: row.parentEmail,
        status: 'active',
        note: row.note,
      }));
      onBulkAddStudents(newStudents, currentClass.id);
      onNotify('success', `Đã đồng bộ ${newStudents.length} học sinh từ Excel vào lớp ${currentClass.name}.`);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Lỗi đọc tệp Excel danh sách học sinh.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      {/* Flexible Multi-level Grade Blocks Bar */}
      <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-stone-900 dark:text-white">
              Cơ cấu Khối học liên cấp &amp; Danh sách Lớp
            </h2>
            <p className="text-xs text-stone-500 dark:text-slate-400">
              Tùy chỉnh tự do các khối Tiểu học, THCS, THPT hoặc lớp chuyên đề
            </p>
          </div>
          {canManageStructure && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowGradeForm((v) => !v)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-semibold text-stone-800 dark:text-slate-100 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>Thêm Khối</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewClassGradeId(
                    selectedGradeId !== 'all' ? selectedGradeId : db.gradeLevels[0]?.id || '',
                  );
                  setShowClassForm((v) => !v);
                }}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                style={{ backgroundColor: primaryColor }}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Thêm Lớp</span>
              </button>
            </div>
          )}
        </div>

        {/* Inline Add Grade Level Form */}
        {showGradeForm && canManageStructure && (
          <form
            onSubmit={handleCreateGradeLevel}
            className="rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50/70 dark:bg-slate-950/60 p-4 grid sm:grid-cols-3 gap-3 items-end"
          >
            <div>
              <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                Tên khối mới
              </label>
              <input
                type="text"
                value={newGradeName}
                onChange={(e) => setNewGradeName(e.target.value)}
                placeholder="VD: Khối 6, Khối 11, Khối Chuyên..."
                className="w-full min-h-[40px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                Cấp học
              </label>
              <select
                value={newGradeStage}
                onChange={(e) => setNewGradeStage(e.target.value as SchoolStage)}
                className="w-full min-h-[40px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
              >
                <option value="Tiểu học">Tiểu học</option>
                <option value="THCS">THCS</option>
                <option value="THPT">THPT</option>
                <option value="Tùy chỉnh">Tùy chỉnh / Liên cấp</option>
              </select>
            </div>
            <button
              type="submit"
              className="min-h-[40px] px-4 rounded-lg text-sm font-semibold text-white cursor-pointer"
              style={{ backgroundColor: primaryColor }}
            >
              Lưu Khối mới
            </button>
          </form>
        )}

        {/* Inline Add Class Form */}
        {showClassForm && canManageStructure && (
          <form
            onSubmit={handleCreateClass}
            className="rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50/70 dark:bg-slate-950/60 p-4 grid sm:grid-cols-4 gap-3 items-end"
          >
            <div>
              <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                Thuộc Khối
              </label>
              <select
                value={newClassGradeId}
                onChange={(e) => setNewClassGradeId(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
              >
                {db.gradeLevels.map((gl) => (
                  <option key={gl.id} value={gl.id}>
                    {gl.name} ({gl.stage})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                Tên lớp học
              </label>
              <input
                type="text"
                value={newClassName}
                onChange={(e) => setNewClassName(e.target.value)}
                placeholder="VD: 8C3, 6A2, 11B1..."
                className="w-full min-h-[40px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                GV Chủ nhiệm
              </label>
              <select
                value={newClassHomeroomId}
                onChange={(e) => setNewClassHomeroomId(e.target.value)}
                className="w-full min-h-[40px] rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
              >
                <option value="">— Chưa phân công —</option>
                {db.teachers.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.fullName}
                  </option>
                ))}
              </select>
            </div>
            <button
              type="submit"
              className="min-h-[40px] px-4 rounded-lg text-sm font-semibold text-white cursor-pointer"
              style={{ backgroundColor: primaryColor }}
            >
              Tạo Lớp học
            </button>
          </form>
        )}

        {/* Grade Level Filter Tabs */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedGradeId('all')}
            className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
              selectedGradeId === 'all'
                ? 'bg-stone-900 dark:bg-slate-100 text-white dark:text-slate-900'
                : 'bg-stone-100 dark:bg-slate-800 text-stone-700 dark:text-slate-300 hover:bg-stone-200/80 dark:hover:bg-slate-700'
            }`}
          >
            Tất cả khối ({accessibleClasses.length} lớp)
          </button>
          {db.gradeLevels
            .slice()
            .sort((a, b) => a.order - b.order)
            .map((gl) => {
              const count = accessibleClasses.filter((c) => c.gradeLevelId === gl.id).length;
              const active = selectedGradeId === gl.id;
              return (
                <div key={gl.id} className="inline-flex items-center">
                  <button
                    type="button"
                    onClick={() => setSelectedGradeId(gl.id)}
                    className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-stone-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold'
                        : 'bg-stone-100 dark:bg-slate-800 text-stone-700 dark:text-slate-300 hover:bg-stone-200/80 dark:hover:bg-slate-700'
                    }`}
                  >
                    {gl.name} · {gl.stage} ({count})
                  </button>
                  {canManageStructure && active && count === 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteGradeLevel(gl.id);
                        setSelectedGradeId('all');
                        onNotify('info', `Đã xóa ${gl.name}.`);
                      }}
                      title="Xóa khối trống"
                      className="ml-1 p-1.5 text-stone-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
        </div>

        {/* Class Cards Grid */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-1">
          {visibleClasses.map((cls) => {
            const count = db.students.filter((s) => s.classId === cls.id && s.status === 'active').length;
            const gvcn = db.teachers.find((t) => t.id === cls.homeroomTeacherId);
            const active = cls.id === effectiveClassId;
            return (
              <button
                key={cls.id}
                type="button"
                onClick={() => setSelectedClassId(cls.id)}
                className={`text-left rounded-xl border p-3 transition-colors cursor-pointer ${
                  active
                    ? 'border-indigo-600 dark:border-indigo-400 bg-indigo-50/50 dark:bg-indigo-950/30'
                    : 'border-stone-200 dark:border-slate-800 hover:bg-stone-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-display font-bold text-sm text-stone-900 dark:text-white">
                    Lớp {cls.name}
                  </span>
                  <span className="font-mono-num text-xs text-stone-500 dark:text-slate-400">
                    {count} HS
                  </span>
                </div>
                <p className="text-[11px] text-stone-500 dark:text-slate-400 truncate mt-1">
                  {gvcn ? gvcn.fullName : 'Chưa gán GVCN'}
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Selected Class Student Roster + Excel Sync */}
      {currentClass && (
        <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-stone-200/80 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-base font-bold text-stone-900 dark:text-white">
                  Danh sách học sinh Lớp {currentClass.name}
                </h3>
                <span className="text-xs text-stone-500 dark:text-slate-400">
                  · Sĩ số: <strong className="font-mono-num">{allClassStudents.length}</strong>
                  {searchQuery.trim() ? ` (đang lọc: ${classStudents.length})` : ''}
                </span>
              </div>
              {canManageStructure && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-stone-500 dark:text-slate-400">
                  <span>GV Chủ nhiệm:</span>
                  <select
                    value={currentClass.homeroomTeacherId || ''}
                    onChange={(e) => {
                      onUpdateClass({
                        ...currentClass,
                        homeroomTeacherId: e.target.value || null,
                      });
                      onNotify('success', `Đã cập nhật GV chủ nhiệm lớp ${currentClass.name}.`);
                    }}
                    className="rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs text-stone-800 dark:text-slate-200"
                  >
                    <option value="">Chưa phân công</option>
                    {db.teachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.fullName}
                      </option>
                    ))}
                  </select>
                  {allClassStudents.length === 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteClass(currentClass.id);
                        onNotify('info', `Đã xóa lớp ${currentClass.name}.`);
                      }}
                      className="text-red-600 hover:underline ml-2 cursor-pointer"
                    >
                      Xóa lớp trống
                    </button>
                  )}
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 sm:w-56">
                <Search className="w-4 h-4 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tìm học sinh, phụ huynh..."
                  className="w-full min-h-[38px] rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50/70 dark:bg-slate-950 pl-9 pr-3 text-xs"
                />
              </div>

              <button
                type="button"
                onClick={() => downloadStudentTemplate(currentClass)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                <span>Mẫu Excel</span>
              </button>

              {canEditStudents && (
                <>
                  <input
                    ref={excelInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    onChange={handleImportStudentsExcel}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => excelInputRef.current?.click()}
                    className="min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Nhập Excel</span>
                  </button>
                </>
              )}

              <button
                type="button"
                disabled={allClassStudents.length === 0}
                onClick={() => exportStudentsToExcel(allClassStudents, currentClass)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-40"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Xuất Excel</span>
              </button>

              <button
                type="button"
                disabled={allClassStudents.length === 0}
                onClick={() => {
                  void exportParentMeetingSignInPdf({
                    schoolConfig: db.schoolConfig,
                    classroom: currentClass,
                    students: allClassStudents,
                    teacherName: currentUser.fullName,
                  }).then(() => {
                    onNotify('success', `Đã xuất Bảng ký tên họp phụ huynh A4 lớp ${currentClass.name}.`);
                  });
                }}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-40"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>In ký tên PH</span>
              </button>

              {canEditStudents && (
                <button
                  type="button"
                  onClick={openNewStudentModal}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  style={{ backgroundColor: primaryColor }}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Thêm học sinh</span>
                </button>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-stone-200/80 dark:border-slate-800 text-xs font-medium text-stone-500 dark:text-slate-400 bg-stone-50/70 dark:bg-slate-950/50">
                  <th className="px-4 py-3">Mã HS</th>
                  <th className="px-4 py-3">Họ và tên</th>
                  <th className="px-4 py-3">Ngày sinh</th>
                  <th className="px-4 py-3">Phụ huynh</th>
                  <th className="px-4 py-3">SĐT / Zalo &amp; Email</th>
                  {canEditStudents && <th className="px-4 py-3 text-right">Thao tác</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-slate-800/80">
                {classStudents.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-sm text-stone-500 dark:text-slate-400">
                      Chưa có học sinh nào trong lớp này. Hãy thêm mới hoặc nhập nhanh từ tệp Excel.
                    </td>
                  </tr>
                ) : (
                  classStudents.map((st) => (
                    <tr
                      key={st.id}
                      className="hover:bg-stone-50/60 dark:hover:bg-slate-800/30"
                    >
                      <td className="px-4 py-3 font-mono-num text-xs text-stone-500 dark:text-slate-400">
                        {st.code}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => onOpenStudent360?.(st)}
                          className="text-left font-semibold text-stone-900 dark:text-white hover:underline cursor-pointer"
                        >
                          {st.fullName}
                        </button>
                        <div className="text-[11px] text-stone-500 dark:text-slate-400">
                          {st.gender}
                          {st.note ? ` · ${st.note}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono-num text-xs text-stone-600 dark:text-slate-300">
                        {formatDisplayDate(st.dob)}
                      </td>
                      <td className="px-4 py-3 text-xs sm:text-sm text-stone-800 dark:text-slate-200">
                        {st.parentName || '—'}
                      </td>
                      <td className="px-4 py-3 text-xs text-stone-600 dark:text-slate-300">
                        <div className="font-mono-num">{st.parentPhone || '—'}</div>
                        <div className="text-stone-400 text-[11px]">{st.parentEmail || ''}</div>
                      </td>
                      {canEditStudents && (
                        <td className="px-4 py-3 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingStudent({ ...st });
                                setStudentModalOpen(true);
                              }}
                              aria-label="Sửa học sinh"
                              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-slate-800 hover:text-stone-900 dark:hover:text-white cursor-pointer"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onDeleteStudent(st.id);
                                onNotify('info', `Đã xóa hồ sơ em ${st.fullName}.`);
                              }}
                              aria-label="Xóa học sinh"
                              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-stone-400 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Add / Edit Student Modal */}
      {studentModalOpen && editingStudent && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setStudentModalOpen(false)}
        >
          <form
            onSubmit={handleSaveStudent}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-stone-900 dark:text-white">
                {editingStudent.id ? 'Cập nhật hồ sơ học sinh' : `Thêm học sinh lớp ${currentClass?.name}`}
              </h3>
              <button
                type="button"
                onClick={() => setStudentModalOpen(false)}
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Mã học sinh
                </label>
                <input
                  type="text"
                  value={editingStudent.code}
                  onChange={(e) => setEditingStudent({ ...editingStudent, code: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Họ và tên *
                </label>
                <input
                  type="text"
                  required
                  value={editingStudent.fullName}
                  onChange={(e) =>
                    setEditingStudent({ ...editingStudent, fullName: e.target.value })
                  }
                  className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Giới tính
                </label>
                <select
                  value={editingStudent.gender}
                  onChange={(e) =>
                    setEditingStudent({
                      ...editingStudent,
                      gender: e.target.value as 'Nam' | 'Nữ',
                    })
                  }
                  className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                >
                  <option value="Nữ">Nữ</option>
                  <option value="Nam">Nam</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Ngày sinh
                </label>
                <input
                  type="date"
                  value={editingStudent.dob}
                  onChange={(e) => setEditingStudent({ ...editingStudent, dob: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Họ tên Phụ huynh
                </label>
                <input
                  type="text"
                  value={editingStudent.parentName}
                  onChange={(e) =>
                    setEditingStudent({ ...editingStudent, parentName: e.target.value })
                  }
                  className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  SĐT / Zalo Phụ huynh
                </label>
                <input
                  type="tel"
                  value={editingStudent.parentPhone}
                  onChange={(e) =>
                    setEditingStudent({ ...editingStudent, parentPhone: e.target.value })
                  }
                  className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono-num"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Email Phụ huynh
                </label>
                <input
                  type="email"
                  value={editingStudent.parentEmail}
                  onChange={(e) =>
                    setEditingStudent({ ...editingStudent, parentEmail: e.target.value })
                  }
                  className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Ghi chú học sinh
                </label>
                <input
                  type="text"
                  value={editingStudent.note}
                  onChange={(e) => setEditingStudent({ ...editingStudent, note: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setStudentModalOpen(false)}
                className="min-h-[42px] px-4 rounded-xl border border-stone-200 dark:border-slate-700 text-sm font-medium cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="min-h-[42px] px-5 rounded-xl text-sm font-semibold text-white cursor-pointer"
                style={{ backgroundColor: primaryColor }}
              >
                Lưu hồ sơ
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
