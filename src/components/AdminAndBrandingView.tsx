import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Database,
  HardDrive,
  KeyRound,
  Lock,
  Palette,
  RefreshCw,
  RotateCcw,
  Server,
  ShieldCheck,
  Unlock,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import type {
  AppDatabaseState,
  ClassHandoverPackage,
  CrestStyle,
  Role,
  SchoolConfig,
  SqliteDbStats,
  TeacherAccount,
  TeachingAssignment,
  WorkspaceMode,
} from '../types';
import { canCustomizeSchool, canManageTeachers, getRoleLabel } from '../lib/rbac';
import { generateId, generateSalt, isValidHexColor } from '../lib/crypto';
import { changePasswordLan, type ServerBackupMeta } from '../lib/lanClient';
import { formatDisplayDate } from '../lib/grades';
import { SchoolLogo } from './SchoolLogo';
import { ToiHocAiCredit } from './ToiHocAiCredit';
import {
  ClassHandoverPanel,
  EncryptedBackupPanel,
  SchoolYearArchivePanel,
  SecurityGovernanceSection,
} from './SchoolGovernancePanels';

interface AdminAndBrandingViewProps {
  workspaceMode: WorkspaceMode;
  db: AppDatabaseState;
  currentUser: TeacherAccount;
  serverBackups: ServerBackupMeta[];
  dbStats?: SqliteDbStats | null;
  lanRevision: number;
  lanLiveConnected: boolean;
  idleLockMinutes: number;
  preferredSubTab?: 'teachers' | 'branding' | 'sync' | 'security' | null;
  onChangeIdleLockMinutes: (mins: number) => void;
  onLockScreenNow: () => void;
  onUpdateSchoolConfig: (config: SchoolConfig) => void;
  onUpsertTeacher: (teacher: TeacherAccount, newPassword?: string) => void;
  onReplaceDatabase: (nextState: AppDatabaseState) => void;
  onImportClassHandover: (pkg: ClassHandoverPackage) => Promise<void>;
  onArchiveAndPromote: (payload: {
    nextAcademicYear: string;
    note: string;
    resetYearData: boolean;
    promotionMap: Record<string, string>;
  }) => Promise<void>;
  onResetDemoData: () => Promise<void>;
  onCreateEmptySoloWorkspace?: () => Promise<void>;
  onChangeSoloPassword?: (oldPassword: string, newPassword: string) => Promise<void>;
  onRefreshFromServer: () => Promise<void>;
  onCreateServerBackup: () => Promise<void>;
  onRestoreServerBackup: (filename: string) => Promise<void>;
  onPasswordChanged?: () => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

type AdminSubTab = 'teachers' | 'branding' | 'sync' | 'security';

const BRAND_PRESETS = [
  { name: 'Chàm giáo dục', color: '#3730A3' },
  { name: 'Xanh dương đậm', color: '#1D4ED8' },
  { name: 'Ngọc lục bảo', color: '#047857' },
  { name: 'Xanh rừng dịu', color: '#166534' },
  { name: 'Đỏ đô học thuật', color: '#9F1239' },
  { name: 'Xanh thép', color: '#0F766E' },
];

export const AdminAndBrandingView: React.FC<AdminAndBrandingViewProps> = ({
  workspaceMode,
  db,
  currentUser,
  serverBackups,
  dbStats,
  lanRevision,
  lanLiveConnected,
  idleLockMinutes,
  preferredSubTab,
  onChangeIdleLockMinutes,
  onLockScreenNow,
  onUpdateSchoolConfig,
  onUpsertTeacher,
  onReplaceDatabase,
  onImportClassHandover,
  onArchiveAndPromote,
  onResetDemoData,
  onCreateEmptySoloWorkspace,
  onChangeSoloPassword,
  onRefreshFromServer,
  onCreateServerBackup,
  onRestoreServerBackup,
  onPasswordChanged,
  onNotify,
}) => {
  const isSolo = workspaceMode === 'solo';
  const isAdmin = canManageTeachers(currentUser);
  const canBrand = canCustomizeSchool(currentUser);

  const [subTab, setSubTab] = useState<AdminSubTab>(
    preferredSubTab || (isSolo ? 'branding' : isAdmin ? 'teachers' : 'sync'),
  );
  const [syncingNow, setSyncingNow] = useState(false);
  const [creatingBackup, setCreatingBackup] = useState(false);
  const [restoringFile, setRestoringFile] = useState<string | null>(null);
  const [confirmRestoreFile, setConfirmRestoreFile] = useState<string | null>(null);

  useEffect(() => {
    if (preferredSubTab) {
      setSubTab(preferredSubTab);
    }
  }, [preferredSubTab]);

  // Teacher modal state
  const [teacherModalOpen, setTeacherModalOpen] = useState(false);
  const [editingTeacher, setEditingTeacher] = useState<TeacherAccount | null>(null);
  const [teacherNewPassword, setTeacherNewPassword] = useState('');
  const [assignClassId, setAssignClassId] = useState(db.classes[0]?.id || '');
  const [assignSubjectId, setAssignSubjectId] = useState(db.subjects[0]?.id || '');

  // Branding & Invite code state
  const [brandDraft, setBrandDraft] = useState<SchoolConfig>(db.schoolConfig);
  const [inviteCodeDraft, setInviteCodeDraft] = useState(db.schoolConfig.inviteCode || '');
  const logoInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (db.schoolConfig.inviteCode) {
      setInviteCodeDraft(db.schoolConfig.inviteCode);
    }
  }, [db.schoolConfig.inviteCode]);

  const pendingTeachers = db.teachers.filter((t) => t.approvalStatus === 'pending');
  const approvedTeachers = db.teachers.filter((t) => t.approvalStatus !== 'pending');

  // Own password change state
  const [oldPwd, setOldPwd] = useState('');
  const [newPwd, setNewPwd] = useState('');
  const [confirmPwd, setConfirmPwd] = useState('');
  const [changingPwd, setChangingPwd] = useState(false);

  const primaryColor = db.schoolConfig.primaryColor || '#3730A3';

  // Teacher CRUD
  const openCreateTeacher = () => {
    if (!db.classes.some((c) => c.id === assignClassId)) {
      setAssignClassId(db.classes[0]?.id || '');
    }
    if (!db.subjects.some((s) => s.id === assignSubjectId)) {
      setAssignSubjectId(db.subjects[0]?.id || '');
    }
    setEditingTeacher({
      id: '',
      code: `GV${String(db.teachers.length + 10).padStart(3, '0')}`,
      fullName: '',
      username: '',
      passwordHash: '',
      passwordSalt: '',
      role: 'GVBM',
      active: true,
      homeroomClassId: null,
      assignments: [],
      phone: '',
      email: '',
      createdAt: new Date().toISOString(),
      lastLoginAt: null,
    });
    setTeacherNewPassword(generateSalt(5));
    setTeacherModalOpen(true);
  };

  const openEditTeacher = (t: TeacherAccount) => {
    if (!db.classes.some((c) => c.id === assignClassId)) {
      setAssignClassId(db.classes[0]?.id || '');
    }
    if (!db.subjects.some((s) => s.id === assignSubjectId)) {
      setAssignSubjectId(db.subjects[0]?.id || '');
    }
    setEditingTeacher({ ...t, assignments: [...t.assignments] });
    setTeacherNewPassword('');
    setTeacherModalOpen(true);
  };

  const handleAddAssignmentToDraft = () => {
    const cid = db.classes.some((c) => c.id === assignClassId)
      ? assignClassId
      : db.classes[0]?.id || '';
    const sid = db.subjects.some((s) => s.id === assignSubjectId)
      ? assignSubjectId
      : db.subjects[0]?.id || '';
    if (!editingTeacher || !cid || !sid) return;
    const exists = editingTeacher.assignments.some(
      (a) => a.classId === cid && a.subjectId === sid,
    );
    if (exists) return;
    const next: TeachingAssignment[] = [
      ...editingTeacher.assignments,
      { classId: cid, subjectId: sid },
    ];
    setEditingTeacher({ ...editingTeacher, assignments: next });
  };

  const handleSaveTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTeacher) return;
    const fullName = editingTeacher.fullName.trim();
    const username = editingTeacher.username.trim().toLowerCase();
    if (!fullName || !username) {
      onNotify('warning', 'Vui lòng nhập họ tên và tên đăng nhập.');
      return;
    }
    const duplicate = db.teachers.some(
      (t) => t.username.toLowerCase() === username && t.id !== editingTeacher.id,
    );
    if (duplicate) {
      onNotify('error', 'Tên đăng nhập này đã tồn tại trên hệ thống.');
      return;
    }

    const pwd = teacherNewPassword.trim();
    if (!editingTeacher.id || pwd) {
      if (pwd.length < 6) {
        onNotify('warning', 'Mật khẩu cần tối thiểu 6 ký tự để đảm bảo bảo mật.');
        return;
      }
    }

    const saved: TeacherAccount = {
      ...editingTeacher,
      id: editingTeacher.id || generateId('gv'),
      fullName,
      username,
      passwordHash: '',
      passwordSalt: '',
    };
    onUpsertTeacher(saved, pwd || undefined);
    setTeacherModalOpen(false);
    setEditingTeacher(null);
    setTeacherNewPassword('');
    onNotify('success', `Đã lưu tài khoản giáo viên ${saved.fullName} lên máy chủ nội bộ.`);
  };

  const handleToggleTeacherActive = (t: TeacherAccount) => {
    if (t.id === currentUser.id) {
      onNotify('warning', 'Không thể tự khóa tài khoản đang đăng nhập.');
      return;
    }
    onUpsertTeacher({ ...t, active: !t.active });
    onNotify('info', `${t.active ? 'Đã khóa' : 'Đã mở khóa'} tài khoản ${t.fullName}.`);
  };

  const handleApprovePendingTeacher = (t: TeacherAccount) => {
    const approved: TeacherAccount = {
      ...t,
      active: true,
      approvalStatus: 'approved',
    };
    onUpsertTeacher(approved);
    onNotify('success', `Đã phê duyệt tài khoản giáo viên ${t.fullName}. Bạn có thể bấm "Phân quyền" để gán lớp/môn cụ thể.`);
  };

  const handleRejectPendingTeacher = (t: TeacherAccount) => {
    onUpsertTeacher({
      ...t,
      active: false,
      approvalStatus: 'rejected',
    });
    onNotify('info', `Đã từ chối yêu cầu đăng ký của ${t.fullName}.`);
  };

  const handleSaveInviteCode = () => {
    const cleaned = inviteCodeDraft.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '').slice(0, 20);
    if (cleaned.length < 4) {
      onNotify('warning', 'Mã mời trường nên dài ít nhất 4 ký tự chữ hoặc số.');
      return;
    }
    setInviteCodeDraft(cleaned);
    onUpdateSchoolConfig({
      ...db.schoolConfig,
      inviteCode: cleaned,
      updatedAt: new Date().toISOString(),
    });
    onNotify('success', `Đã cập nhật Mã mời nhà trường thành: ${cleaned}`);
  };

  // Branding upload & save
  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!/^image\/(png|jpeg|jpg|webp)$/.test(file.type)) {
      onNotify('error', 'Chỉ chấp nhận tệp ảnh PNG, JPG hoặc WebP.');
      return;
    }
    if (file.size > 1.5 * 1024 * 1024) {
      onNotify('error', 'Logo vượt quá giới hạn 1.5MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setBrandDraft((prev) => ({ ...prev, logoDataUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSaveBranding = (e: React.FormEvent) => {
    e.preventDefault();
    if (!canBrand) return;
    const primary = isValidHexColor(brandDraft.primaryColor)
      ? brandDraft.primaryColor
      : '#3730A3';
    const nextConfig: SchoolConfig = {
      ...brandDraft,
      schoolName: brandDraft.schoolName.trim() || 'Trường Liên Cấp Minh Khai',
      shortName: (brandDraft.shortName.trim() || 'Sổ Chủ Nhiệm').slice(0, 12),
      primaryColor: primary,
      updatedAt: new Date().toISOString(),
    };
    onUpdateSchoolConfig(nextConfig);
    onNotify('success', 'Đã áp dụng cấu hình thương hiệu nhà trường trên toàn hệ thống.');
  };

  // Change own password (Solo local IndexedDB vs School LAN server)
  const handleChangeOwnPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const minLen = isSolo ? 4 : 6;
    if (!oldPwd || newPwd.length < minLen || newPwd !== confirmPwd) {
      onNotify(
        'warning',
        `Kiểm tra lại mật khẩu cũ và mật khẩu mới (tối thiểu ${minLen} ký tự, khớp xác nhận).`,
      );
      return;
    }
    setChangingPwd(true);
    try {
      if (isSolo && onChangeSoloPassword) {
        await onChangeSoloPassword(oldPwd, newPwd);
        onNotify('success', 'Đã cập nhật mật khẩu khóa sổ cá nhân trên thiết bị này.');
      } else {
        await changePasswordLan(oldPwd, newPwd);
        onPasswordChanged?.();
        onNotify('success', 'Đã cập nhật mật khẩu bảo mật mới trên máy chủ nội bộ.');
      }
      setOldPwd('');
      setNewPwd('');
      setConfirmPwd('');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Không thể đổi mật khẩu lúc này.');
    } finally {
      setChangingPwd(false);
    }
  };

  const handleManualRefresh = async () => {
    setSyncingNow(true);
    try {
      await onRefreshFromServer();
    } finally {
      setSyncingNow(false);
    }
  };

  const handleCreateBackupClick = async () => {
    setCreatingBackup(true);
    try {
      await onCreateServerBackup();
    } finally {
      setCreatingBackup(false);
    }
  };

  const handleConfirmRestoreBackup = async (filename: string) => {
    setRestoringFile(filename);
    try {
      await onRestoreServerBackup(filename);
      setConfirmRestoreFile(null);
    } finally {
      setRestoringFile(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Sub-tabs */}
      <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        {isAdmin && !isSolo && (
          <button
            type="button"
            onClick={() => setSubTab('teachers')}
            className={`min-h-[40px] px-4 py-2 rounded-xl text-xs sm:text-sm font-medium flex items-center gap-2 transition-colors cursor-pointer ${
              subTab === 'teachers'
                ? 'bg-stone-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold'
                : 'text-stone-600 dark:text-slate-400 hover:bg-stone-50 dark:hover:bg-slate-800'
            }`}
          >
            <Users className="w-4 h-4" />
            <span>Giáo viên &amp; Phân quyền</span>
          </button>
        )}
        {canBrand && (
          <button
            type="button"
            onClick={() => {
              setBrandDraft(db.schoolConfig);
              setSubTab('branding');
            }}
            className={`min-h-[40px] px-4 py-2 rounded-xl text-xs sm:text-sm font-medium flex items-center gap-2 transition-colors cursor-pointer ${
              subTab === 'branding'
                ? 'bg-stone-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold'
                : 'text-stone-600 dark:text-slate-400 hover:bg-stone-50 dark:hover:bg-slate-800'
            }`}
          >
            <Palette className="w-4 h-4" />
            <span>{isSolo ? 'Tùy biến Sổ cá nhân' : 'Tùy biến Thương hiệu'}</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setSubTab('sync')}
          className={`min-h-[40px] px-4 py-2 rounded-xl text-xs sm:text-sm font-medium flex items-center gap-2 transition-colors cursor-pointer ${
            subTab === 'sync'
              ? 'bg-stone-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold'
              : 'text-stone-600 dark:text-slate-400 hover:bg-stone-50 dark:hover:bg-slate-800'
          }`}
        >
          <Database className="w-4 h-4" />
          <span>{isSolo ? 'Sao lưu Riêng tư' : 'Đồng bộ LAN & Sao lưu'}</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('security')}
          className={`min-h-[40px] px-4 py-2 rounded-xl text-xs sm:text-sm font-medium flex items-center gap-2 transition-colors cursor-pointer ${
            subTab === 'security'
              ? 'bg-stone-900 dark:bg-slate-100 text-white dark:text-slate-900 font-semibold'
              : 'text-stone-600 dark:text-slate-400 hover:bg-stone-50 dark:hover:bg-slate-800'
          }`}
        >
          <ShieldCheck className="w-4 h-4" />
          <span>{isSolo ? 'Khóa sổ & Nhật ký' : 'Bảo mật & Nhật ký'}</span>
        </button>
      </div>

      {/* TAB 1: Teacher User Management & Strict RBAC (School mode only) */}
      {subTab === 'teachers' && isAdmin && !isSolo && (
        <div className="space-y-5">
          {/* School Invite Code & Pending Registration Requests */}
          <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="text-sm font-bold text-stone-900 dark:text-white">
                Mã mời giáo viên tự đăng ký
              </p>
              <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
                Giáo viên nhập đúng mã này khi đăng ký sẽ được kích hoạt ngay (không cần chờ duyệt thủ công).
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <input
                type="text"
                value={inviteCodeDraft}
                onChange={(e) => setInviteCodeDraft(e.target.value.toUpperCase())}
                className="w-40 min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-950 px-3 text-sm font-mono-num font-bold uppercase tracking-wide"
              />
              <button
                type="button"
                onClick={handleSaveInviteCode}
                className="min-h-[40px] px-3.5 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-semibold text-stone-800 dark:text-slate-100 hover:bg-stone-50 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer"
              >
                Lưu mã mới
              </button>
            </div>
          </div>

          {pendingTeachers.length > 0 && (
            <section className="rounded-2xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/60 dark:bg-amber-950/20 p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h3 className="font-display text-sm font-bold text-amber-950 dark:text-amber-200">
                    Yêu cầu đăng ký tài khoản chờ Ban Giám Hiệu phê duyệt ({pendingTeachers.length})
                  </h3>
                  <p className="text-xs text-amber-800/80 dark:text-amber-300/80">
                    Tài khoản mới chưa thể truy cập dữ liệu trường cho tới khi được duyệt.
                  </p>
                </div>
              </div>
              <div className="space-y-2.5">
                {pendingTeachers.map((pt) => (
                  <div
                    key={pt.id}
                    className="rounded-xl border border-amber-200/80 dark:border-amber-800/50 bg-white dark:bg-slate-900 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="text-xs space-y-0.5">
                      <p className="text-sm font-semibold text-stone-900 dark:text-white">
                        {pt.fullName} · <span className="font-mono-num text-stone-500">{pt.username}</span>
                      </p>
                      <p className="text-stone-600 dark:text-slate-300">
                        {pt.requestedNote || getRoleLabel(pt.role)} · {pt.phone || 'Chưa có SĐT'} {pt.email ? `· ${pt.email}` : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleRejectPendingTeacher(pt)}
                        className="min-h-[36px] px-3 rounded-lg border border-red-200 dark:border-red-900/60 text-xs font-medium text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 cursor-pointer"
                      >
                        Từ chối
                      </button>
                      <button
                        type="button"
                        onClick={() => handleApprovePendingTeacher(pt)}
                        className="min-h-[36px] px-3.5 rounded-lg text-xs font-semibold text-white cursor-pointer"
                        style={{ backgroundColor: primaryColor }}
                      >
                        Phê duyệt ngay
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
          <div className="p-5 border-b border-stone-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-bold text-stone-900 dark:text-white">
                Quản lý tài khoản Giáo viên &amp; Phân công giảng dạy
              </h2>
              <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
                Thiết lập vai trò (Ban Giám Hiệu / GV Chủ nhiệm / GV Bộ môn), lớp chủ nhiệm và phạm vi nhập điểm
              </p>
            </div>
            <button
              type="button"
              onClick={openCreateTeacher}
              className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold text-white flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
              style={{ backgroundColor: primaryColor }}
            >
              <UserPlus className="w-4 h-4" />
              <span>Thêm giáo viên</span>
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-stone-200/80 dark:border-slate-800 text-xs font-medium text-stone-500 dark:text-slate-400 bg-stone-50/70 dark:bg-slate-950/50">
                  <th className="px-4 py-3">Giáo viên</th>
                  <th className="px-4 py-3">Tài khoản</th>
                  <th className="px-4 py-3">Cấp phân quyền</th>
                  <th className="px-4 py-3">Chủ nhiệm &amp; Giảng dạy</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-4 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100 dark:divide-slate-800/80">
                {approvedTeachers.map((t) => {
                  const homeroom = db.classes.find((c) => c.id === t.homeroomClassId);
                  return (
                    <tr key={t.id} className="hover:bg-stone-50/50 dark:hover:bg-slate-800/30">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-stone-900 dark:text-white">
                          {t.fullName}
                        </div>
                        <div className="text-[11px] text-stone-500 dark:text-slate-400">
                          {t.code} · {t.email || t.phone || '—'}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono-num text-xs text-stone-700 dark:text-slate-300">
                        {t.username}
                      </td>
                      <td className="px-4 py-3 text-xs font-semibold text-stone-800 dark:text-slate-200">
                        {getRoleLabel(t.role)}
                      </td>
                      <td className="px-4 py-3 text-xs text-stone-600 dark:text-slate-300">
                        {homeroom && (
                          <div className="font-medium text-stone-900 dark:text-slate-100">
                            Chủ nhiệm: Lớp {homeroom.name}
                          </div>
                        )}
                        <div className="text-stone-500 dark:text-slate-400">
                          {t.assignments.length > 0
                            ? t.assignments
                                .map((a) => {
                                  const cName = db.classes.find((c) => c.id === a.classId)?.name || '?';
                                  const sName = db.subjects.find((s) => s.id === a.subjectId)?.name || '?';
                                  return `${sName} (${cName})`;
                                })
                                .join(', ')
                            : t.role === 'ADMIN_BGH'
                              ? 'Toàn trường'
                              : 'Chưa gán lớp bộ môn'}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <span
                          className={
                            t.active
                              ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                              : 'text-red-700 dark:text-red-400 font-semibold'
                          }
                        >
                          {t.active ? 'Đang hoạt động' : 'Đang khóa'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditTeacher(t)}
                            className="min-h-[34px] px-2.5 py-1 rounded-lg border border-stone-200 dark:border-slate-700 text-xs font-medium text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            Phân quyền
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleTeacherActive(t)}
                            title={t.active ? 'Khóa tài khoản' : 'Mở khóa tài khoản'}
                            className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg border border-stone-200 dark:border-slate-700 text-stone-600 dark:text-slate-300 hover:bg-stone-50 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            {t.active ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
        </div>
      )}

      {/* TAB 2: White-Label School Branding Customizer */}
      {subTab === 'branding' && canBrand && (
        <form
          onSubmit={handleSaveBranding}
          className="grid lg:grid-cols-12 gap-6 items-start"
        >
          <section className="lg:col-span-7 rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
            <div>
              <h2 className="font-display text-base font-bold text-stone-900 dark:text-white">
                Tùy biến nhận diện nhà trường
              </h2>
              <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
                Thay đổi tên trường, logo, màu nhấn chủ đạo và năm học — áp dụng đồng bộ lên giao diện và phiếu báo cáo PDF
              </p>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Tên trường / Đơn vị giáo dục
                </label>
                <input
                  type="text"
                  value={brandDraft.schoolName}
                  onChange={(e) => setBrandDraft({ ...brandDraft, schoolName: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Tên ngắn (≤ 12 ký tự)
                </label>
                <input
                  type="text"
                  maxLength={12}
                  value={brandDraft.shortName}
                  onChange={(e) => setBrandDraft({ ...brandDraft, shortName: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Năm học hiện hành
                </label>
                <input
                  type="text"
                  value={brandDraft.academicYear}
                  onChange={(e) => setBrandDraft({ ...brandDraft, academicYear: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm font-mono-num"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Khẩu hiệu / Mô tả ngắn
                </label>
                <input
                  type="text"
                  value={brandDraft.tagline}
                  onChange={(e) => setBrandDraft({ ...brandDraft, tagline: e.target.value })}
                  className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm"
                />
              </div>
            </div>

            {/* Color Palette Selection */}
            <div className="space-y-2.5 pt-2 border-t border-stone-200/80 dark:border-slate-800">
              <label className="block text-xs font-semibold text-stone-700 dark:text-slate-300">
                Màu thương hiệu chủ đạo
              </label>
              <div className="flex flex-wrap items-center gap-2.5">
                {BRAND_PRESETS.map((preset) => {
                  const selected =
                    brandDraft.primaryColor.toLowerCase() === preset.color.toLowerCase();
                  return (
                    <button
                      key={preset.color}
                      type="button"
                      onClick={() => setBrandDraft({ ...brandDraft, primaryColor: preset.color })}
                      className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-2 cursor-pointer transition-colors ${
                        selected
                          ? 'border-stone-900 dark:border-white bg-stone-50 dark:bg-slate-800 font-semibold'
                          : 'border-stone-200 dark:border-slate-700 hover:bg-stone-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      <span
                        className="w-4 h-4 rounded-full shrink-0 flex items-center justify-center text-white"
                        style={{ backgroundColor: preset.color }}
                      >
                        {selected && <Check className="w-2.5 h-2.5" />}
                      </span>
                      <span>{preset.name}</span>
                    </button>
                  );
                })}

                <label className="min-h-[38px] px-3 py-1.5 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-medium flex items-center gap-2 cursor-pointer">
                  <input
                    type="color"
                    value={brandDraft.primaryColor}
                    onChange={(e) => setBrandDraft({ ...brandDraft, primaryColor: e.target.value })}
                    className="w-5 h-5 rounded cursor-pointer border-0 bg-transparent"
                  />
                  <span className="font-mono-num uppercase">{brandDraft.primaryColor}</span>
                </label>
              </div>
            </div>

            {/* Logo Upload or Crest */}
            <div className="space-y-3 pt-2 border-t border-stone-200/80 dark:border-slate-800">
              <label className="block text-xs font-semibold text-stone-700 dark:text-slate-300">
                Biểu trưng / Logo trường
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleLogoUpload}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => logoInputRef.current?.click()}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-semibold flex items-center gap-1.5 hover:bg-stone-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Tải ảnh Logo lên</span>
                </button>
                {brandDraft.logoDataUrl && (
                  <button
                    type="button"
                    onClick={() => setBrandDraft({ ...brandDraft, logoDataUrl: null })}
                    className="text-xs text-red-600 hover:underline cursor-pointer"
                  >
                    Gỡ ảnh logo
                  </button>
                )}
              </div>

              {!brandDraft.logoDataUrl && (
                <div className="flex flex-wrap items-center gap-2">
                  {(
                    [
                      { id: 'book', label: 'Trang sách' },
                      { id: 'shield', label: 'Khiên giáo dục' },
                      { id: 'compass', label: 'La bàn tri thức' },
                      { id: 'laurel', label: 'Nguyệt quế' },
                    ] as const
                  ).map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() =>
                        setBrandDraft({ ...brandDraft, crestStyle: c.id as CrestStyle })
                      }
                      className={`min-h-[36px] px-3 py-1.5 rounded-xl border text-xs font-medium cursor-pointer ${
                        brandDraft.crestStyle === c.id
                          ? 'border-stone-900 dark:border-white bg-stone-100 dark:bg-slate-800 font-semibold'
                          : 'border-stone-200 dark:border-slate-700'
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                className="min-h-[44px] px-6 rounded-xl text-sm font-semibold text-white cursor-pointer"
                style={{ backgroundColor: brandDraft.primaryColor }}
              >
                Lưu &amp; Áp dụng thương hiệu
              </button>
            </div>
          </section>

          {/* Live Brand Preview Panel */}
          <aside className="lg:col-span-5 rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <p className="text-xs font-semibold text-stone-500 dark:text-slate-400">
              Xem trước trực tiếp nhận diện nhà trường
            </p>
            <div className="rounded-2xl border border-stone-200 dark:border-slate-800 p-5 bg-[#FAF9F6] dark:bg-slate-950 space-y-4">
              <div className="flex items-center gap-3.5">
                <SchoolLogo
                  logoDataUrl={brandDraft.logoDataUrl}
                  crestStyle={brandDraft.crestStyle}
                  primaryColor={brandDraft.primaryColor}
                  schoolName={brandDraft.schoolName}
                  size="lg"
                />
                <div className="min-w-0">
                  <p className="font-display text-base font-bold text-stone-900 dark:text-white truncate">
                    {brandDraft.schoolName}
                  </p>
                  <p className="text-xs text-stone-500 dark:text-slate-400 truncate">
                    Năm học {brandDraft.academicYear}
                  </p>
                </div>
              </div>
              <p className="text-xs text-stone-600 dark:text-slate-300 leading-relaxed">
                {brandDraft.tagline}
              </p>
              <div className="flex items-center gap-2 pt-1">
                <span
                  className="px-3.5 py-2 rounded-xl text-xs font-semibold text-white"
                  style={{ backgroundColor: brandDraft.primaryColor }}
                >
                  Nút hành động chính
                </span>
                <span className="text-xs font-mono-num font-bold" style={{ color: brandDraft.primaryColor }}>
                  ĐTB 9.15
                </span>
              </div>
            </div>
          </aside>
        </form>
      )}

      {/* TAB 3: Local School LAN Server Sync OR Solo Private Device Backup */}
      {subTab === 'sync' && (
        <div className="space-y-6">
          {isSolo ? (
            <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-3">
              <h2 className="font-display text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
                <HardDrive className="w-4 h-4" style={{ color: primaryColor }} />
                <span>Kho dữ liệu độc lập — Chỉ một mình giáo viên nắm giữ</span>
              </h2>
              <p className="text-xs text-stone-600 dark:text-slate-300 leading-relaxed max-w-2xl">
                Toàn bộ danh sách lớp, học sinh, bảng điểm, điểm danh và nhật ký trong Mô hình Cá nhân được lưu trữ riêng tư ngay trong trình duyệt của thiết bị này (tách biệt 100% với máy chủ toàn trường). Bạn có thể xuất tệp sao lưu .json để tự đồng bộ sang điện thoại hoặc máy tính cá nhân khác của mình.
              </p>
              <p className="text-xs text-stone-500 dark:text-slate-400 font-mono-num">
                Chủ sổ: {currentUser.fullName} · Khối: {db.gradeLevels.length} · Lớp: {db.classes.length} · Học sinh: {db.students.length} · Điểm: {db.grades.length} · Nhật ký: {db.dailyLogs.length}
              </p>
            </section>
          ) : (
            /* Primary School LAN Server Card */
            <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                <div className="space-y-1">
                    <h2 className="font-display text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
                      <Server className="w-4 h-4" style={{ color: primaryColor }} />
                      <span>Máy chủ nội bộ nhà trường (SQLite WAL · LAN) &amp; Đồng bộ tự động</span>
                    </h2>
                    <p className="text-xs text-stone-600 dark:text-slate-300 leading-relaxed max-w-2xl">
                      Cơ sở dữ liệu lưu tập trung bằng SQLite cục bộ (chế độ WAL chống xung đột ghi song song nhiều giáo viên), hỗ trợ đồng bộ trực tiếp trong mạng LAN và tự động đồng bộ bù khi Wi-Fi gián đoạn.
                    </p>
                    <p className="text-xs text-stone-500 dark:text-slate-400 font-mono-num pt-1">
                      <span
                        className={
                          lanLiveConnected
                            ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
                            : 'text-amber-700 dark:text-amber-400 font-semibold'
                        }
                      >
                        {lanLiveConnected ? 'Đang đồng bộ trực tiếp qua mạng LAN' : 'Đang kết nối lại máy chủ LAN'}
                      </span>
                      {' · '}SQLite {dbStats?.journalMode || 'WAL'}
                      {dbStats ? ` (${Math.max(1, Math.round(dbStats.dbSizeBytes / 1024))} KB)` : ''}
                      {' · '}Phiên bản #{lanRevision}
                      {' · '}GV: {db.teachers.length} · Lớp: {db.classes.length} · HS: {db.students.length} · Điểm: {db.grades.length}
                    </p>
                  </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={syncingNow}
                    onClick={() => void handleManualRefresh()}
                    className="min-h-[42px] px-4 rounded-xl border border-stone-200 dark:border-slate-700 text-xs sm:text-sm font-semibold text-stone-800 dark:text-slate-100 hover:bg-stone-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
                  >
                    <RefreshCw className={`w-4 h-4 ${syncingNow ? 'animate-spin' : ''}`} />
                    <span>{syncingNow ? 'Đang tải...' : 'Đồng bộ ngay'}</span>
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      disabled={creatingBackup}
                      onClick={() => void handleCreateBackupClick()}
                      className="min-h-[42px] px-4 rounded-xl text-xs sm:text-sm font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
                      style={{ backgroundColor: primaryColor }}
                    >
                      <HardDrive className="w-4 h-4" />
                      <span>{creatingBackup ? 'Đang sao lưu...' : 'Tạo bản sao lưu máy chủ'}</span>
                    </button>
                  )}
                </div>
              </div>

              {isAdmin && (
                <div className="pt-4 border-t border-stone-200/80 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-bold uppercase tracking-wider text-stone-500 dark:text-slate-400">
                      Các bản sao lưu tự động trên ổ cứng máy chủ trường ({serverBackups.length})
                    </h3>
                    <span className="text-[11px] text-stone-400 dark:text-slate-500">
                      Tự động lưu 1 bản mỗi ngày · Khôi phục 1 chạm khi cần
                    </span>
                  </div>

                  {serverBackups.length === 0 ? (
                    <p className="text-xs text-stone-500 dark:text-slate-400 py-2">
                      Chưa có bản sao lưu nào trên máy chủ. Nhấn &ldquo;Tạo bản sao lưu máy chủ&rdquo; để tạo bản đầu tiên.
                    </p>
                  ) : (
                    <div className="divide-y divide-stone-100 dark:divide-slate-800 rounded-xl border border-stone-200/80 dark:border-slate-800 overflow-hidden">
                      {serverBackups.slice(0, 12).map((b) => {
                        const isConfirming = confirmRestoreFile === b.filename;
                        const isRestoring = restoringFile === b.filename;
                        const isSqliteFile = b.filename.endsWith('.db');
                        return (
                          <div
                            key={b.filename}
                            className="px-4 py-3 bg-stone-50/40 dark:bg-slate-950/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-mono-num font-semibold text-stone-900 dark:text-white truncate">
                                {b.filename}
                                {isSqliteFile && (
                                  <span className="ml-2 text-[11px] font-sans font-semibold text-indigo-700 dark:text-indigo-400">
                                    SQLite Snapshot
                                  </span>
                                )}
                              </p>
                              <p className="text-stone-500 dark:text-slate-400 font-mono-num">
                                {formatDisplayDate(b.createdAt)} {b.createdAt.slice(11, 16)} ·{' '}
                                {Math.max(1, Math.round(b.sizeBytes / 1024))} KB
                              </p>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              {isSqliteFile ? (
                                <span className="text-[11px] text-stone-400 dark:text-slate-500">
                                  Lưu trữ dự phòng ổ cứng
                                </span>
                              ) : isConfirming ? (
                                <>
                                  <span className="text-[11px] text-amber-700 dark:text-amber-400 font-medium">
                                    Ghi đè dữ liệu hiện tại?
                                  </span>
                                  <button
                                    type="button"
                                    disabled={isRestoring}
                                    onClick={() => void handleConfirmRestoreBackup(b.filename)}
                                    className="min-h-[34px] px-3 rounded-lg bg-amber-600 text-white font-semibold hover:bg-amber-700 whitespace-nowrap cursor-pointer disabled:opacity-60"
                                  >
                                    {isRestoring ? 'Đang khôi phục...' : 'Xác nhận'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmRestoreFile(null)}
                                    className="min-h-[34px] px-2.5 rounded-lg border border-stone-200 dark:border-slate-700 text-stone-600 dark:text-slate-300 cursor-pointer"
                                  >
                                    Hủy
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmRestoreFile(b.filename)}
                                  className="min-h-[34px] px-3 rounded-lg border border-stone-200 dark:border-slate-700 text-stone-700 dark:text-slate-200 font-medium hover:bg-stone-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  <span>Khôi phục</span>
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* AES-256-GCM Encrypted USB / Personal Device Backup Cards */}
          <EncryptedBackupPanel
            isSolo={isSolo}
            isAdmin={isAdmin}
            db={db}
            currentUser={currentUser}
            primaryColor={primaryColor}
            onReplaceDatabase={(nextState) => {
              onReplaceDatabase(nextState);
              setBrandDraft(nextState.schoolConfig);
            }}
            onResetDemoData={onResetDemoData}
            onCreateEmptySoloWorkspace={onCreateEmptySoloWorkspace}
            onNotify={onNotify}
          />

          {/* 1-Class Handover between Solo <-> School LAN */}
          <ClassHandoverPanel
            workspaceMode={workspaceMode}
            db={db}
            currentUser={currentUser}
            primaryColor={primaryColor}
            onImportClassHandover={onImportClassHandover}
            onNotify={onNotify}
          />

          {/* School Year Archiving & Batch Class Promotion (School LAN BGH) */}
          {!isSolo && isAdmin && (
            <SchoolYearArchivePanel
              db={db}
              primaryColor={primaryColor}
              onArchiveAndPromote={onArchiveAndPromote}
              onNotify={onNotify}
            />
          )}
        </div>
      )}

      {/* TAB 4: Security, Idle Auto-Lock, Active Device Sessions & Immutable Audit Log */}
      {subTab === 'security' && (
        <div className="space-y-6">
          <form
            onSubmit={handleChangeOwnPassword}
            className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4"
          >
            <div>
              <h2 className="font-display text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
                <KeyRound className="w-4 h-4" />
                <span>{isSolo ? 'Đổi mật khẩu khóa sổ cá nhân' : 'Đổi mật khẩu tài khoản cá nhân'}</span>
              </h2>
              <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
                {isSolo
                  ? 'Mã khóa sổ cá nhân được băm PBKDF2-SHA256 và lưu cục bộ riêng trên thiết bị của bạn'
                  : 'Mật khẩu mới được mã hóa trực tiếp trên máy chủ nội bộ bằng scrypt kèm muối ngẫu nhiên riêng biệt'}
              </p>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Mật khẩu hiện tại
                </label>
                <input
                  type="password"
                  value={oldPwd}
                  onChange={(e) => setOldPwd(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Mật khẩu mới (tối thiểu {isSolo ? 4 : 6} ký tự)
                </label>
                <input
                  type="password"
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Xác nhận mật khẩu mới
                </label>
                <input
                  type="password"
                  value={confirmPwd}
                  onChange={(e) => setConfirmPwd(e.target.value)}
                  className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                />
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={changingPwd}
                className="min-h-[42px] px-6 rounded-xl text-sm font-semibold text-white cursor-pointer disabled:opacity-60"
                style={{ backgroundColor: primaryColor }}
              >
                {changingPwd ? 'Đang mã hóa...' : 'Cập nhật mật khẩu'}
              </button>
            </div>
          </form>

          <SecurityGovernanceSection
            isSolo={isSolo}
            isAdmin={isAdmin}
            db={db}
            primaryColor={primaryColor}
            idleLockMinutes={idleLockMinutes}
            onChangeIdleLockMinutes={onChangeIdleLockMinutes}
            onLockScreenNow={onLockScreenNow}
            onNotify={onNotify}
          />
        </div>
      )}

      <ToiHocAiCredit variant="about" />

      {/* Teacher Add / Edit RBAC Modal */}
      {teacherModalOpen && editingTeacher && isAdmin && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setTeacherModalOpen(false)}
        >
          <form
            onSubmit={handleSaveTeacher}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-xl rounded-t-3xl sm:rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-bold text-stone-900 dark:text-white">
                {editingTeacher.id ? 'Chỉnh sửa & Phân quyền Giáo viên' : 'Tạo tài khoản Giáo viên mới'}
              </h3>
              <button
                type="button"
                onClick={() => setTeacherModalOpen(false)}
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Họ và tên *
                </label>
                <input
                  type="text"
                  required
                  value={editingTeacher.fullName}
                  onChange={(e) =>
                    setEditingTeacher({ ...editingTeacher, fullName: e.target.value })
                  }
                  className="w-full min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Mã giáo viên
                </label>
                <input
                  type="text"
                  value={editingTeacher.code}
                  onChange={(e) => setEditingTeacher({ ...editingTeacher, code: e.target.value })}
                  className="w-full min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Tên đăng nhập *
                </label>
                <input
                  type="text"
                  required
                  value={editingTeacher.username}
                  onChange={(e) =>
                    setEditingTeacher({ ...editingTeacher, username: e.target.value })
                  }
                  className="w-full min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  {editingTeacher.id ? 'Đặt lại mật khẩu (để trống nếu giữ nguyên)' : 'Mật khẩu khởi tạo *'}
                </label>
                <input
                  type="text"
                  value={teacherNewPassword}
                  onChange={(e) => setTeacherNewPassword(e.target.value)}
                  placeholder="Tối thiểu 6 ký tự"
                  className="w-full min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Cấp bậc phân quyền
                </label>
                <select
                  value={editingTeacher.role}
                  onChange={(e) =>
                    setEditingTeacher({ ...editingTeacher, role: e.target.value as Role })
                  }
                  className="w-full min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                >
                  <option value="ADMIN_BGH">Ban Giám Hiệu / Quản trị viên</option>
                  <option value="GVCN">Giáo viên Chủ nhiệm</option>
                  <option value="GVBM">Giáo viên Bộ môn</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Lớp chủ nhiệm (nếu có)
                </label>
                <select
                  value={editingTeacher.homeroomClassId || ''}
                  onChange={(e) =>
                    setEditingTeacher({
                      ...editingTeacher,
                      homeroomClassId: e.target.value || null,
                    })
                  }
                  className="w-full min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-sm"
                >
                  <option value="">— Không chủ nhiệm —</option>
                  {db.classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      Lớp {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Teaching Assignments Builder */}
            <div className="pt-2 border-t border-stone-200/80 dark:border-slate-800 space-y-2.5">
              <p className="text-xs font-semibold text-stone-700 dark:text-slate-300">
                Phân công giảng dạy bộ môn (được phép nhập/sửa điểm)
              </p>
              <div className="flex flex-wrap gap-2">
                <select
                  value={assignClassId}
                  onChange={(e) => setAssignClassId(e.target.value)}
                  className="flex-1 min-h-[38px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                >
                  {db.classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      Lớp {c.name}
                    </option>
                  ))}
                </select>
                <select
                  value={assignSubjectId}
                  onChange={(e) => setAssignSubjectId(e.target.value)}
                  className="flex-1 min-h-[38px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
                >
                  {db.subjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddAssignmentToDraft}
                  className="min-h-[38px] px-3.5 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  + Thêm phân công
                </button>
              </div>

              <div className="space-y-1.5 max-h-32 overflow-y-auto">
                {editingTeacher.assignments.map((a, idx) => {
                  const cName = db.classes.find((c) => c.id === a.classId)?.name || '?';
                  const sName = db.subjects.find((s) => s.id === a.subjectId)?.name || '?';
                  return (
                    <div
                      key={`${a.classId}_${a.subjectId}_${idx}`}
                      className="flex items-center justify-between text-xs rounded-lg bg-stone-50 dark:bg-slate-950 px-3 py-1.5 border border-stone-200/70 dark:border-slate-800"
                    >
                      <span>
                        <strong>{sName}</strong> — Lớp {cName}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setEditingTeacher({
                            ...editingTeacher,
                            assignments: editingTeacher.assignments.filter((_, i) => i !== idx),
                          })
                        }
                        className="text-red-600 hover:underline cursor-pointer"
                      >
                        Gỡ
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTeacherModalOpen(false)}
                className="min-h-[42px] px-4 rounded-xl border border-stone-200 dark:border-slate-700 text-sm font-medium cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                className="min-h-[42px] px-5 rounded-xl text-sm font-semibold text-white cursor-pointer"
                style={{ backgroundColor: primaryColor }}
              >
                Lưu tài khoản
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
