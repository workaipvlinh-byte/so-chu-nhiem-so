import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Moon,
  Sparkles,
  Sun,
  User,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import type { AppDatabaseState, SchoolConfig, WorkspaceMode } from '../types';
import { loginLan, registerLan, type LanAuthSuccess } from '../lib/lanClient';
import {
  createSoloDatabase,
  hasSoloKey,
  loadSoloDatabase,
  saveSoloDatabase,
  setSoloPassword,
  SOLO_WRONG_PASSWORD,
  verifySoloUnlock,
  type SoloWorkspaceSummary,
} from '../lib/soloDb';
import { SchoolLogo } from './SchoolLogo';
import { ToiHocAiCredit } from './ToiHocAiCredit';
import { PWAInstallButton } from './PWAInstallButton';

const CAMPUS_IMAGE_PATH = '/src/assets/images/login_campus_editorial_1795746680466.jpg';

interface LoginViewProps {
  schoolConfig: SchoolConfig;
  classes: { id: string; name: string }[];
  subjects: { id: string; name: string }[];
  soloSummary: SoloWorkspaceSummary;
  initialMode?: WorkspaceMode;
  onAuthSuccess: (auth: LanAuthSuccess) => void;
  onSoloAuthSuccess: (soloDb: AppDatabaseState) => void;
  onToggleTheme: () => void;
}

export const LoginView: React.FC<LoginViewProps> = ({
  schoolConfig,
  classes,
  subjects,
  soloSummary,
  initialMode = 'solo',
  onAuthSuccess,
  onSoloAuthSuccess,
  onToggleTheme,
}) => {
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>(initialMode);
  const [authMode, setAuthMode] = useState<'login' | 'register'>('login');

  // School LAN login fields
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  // School LAN registration fields
  const [regFullName, setRegFullName] = useState('');
  const [regUsername, setRegUsername] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirmPassword, setRegConfirmPassword] = useState('');
  const [regRole, setRegRole] = useState<'GVCN' | 'GVBM'>('GVBM');
  const [regClassId, setRegClassId] = useState(classes[0]?.id || '');
  const [regSubjectId, setRegSubjectId] = useState(subjects[0]?.id || '');
  const [regPhone, setRegPhone] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regInviteCode, setRegInviteCode] = useState('');
  const [regSuccessMsg, setRegSuccessMsg] = useState<string | null>(null);

  // Solo Teacher mode fields
  const [creatingNewSolo, setCreatingNewSolo] = useState(!soloSummary.exists);
  const [soloUnlockPwd, setSoloUnlockPwd] = useState('');
  const [soloFullName, setSoloFullName] = useState('');
  const [soloWorkspaceName, setSoloWorkspaceName] = useState('');
  const [soloNewPwd, setSoloNewPwd] = useState('');
  const [soloIncludeSample, setSoloIncludeSample] = useState(true);
  const [showSoloPwd, setShowSoloPwd] = useState(false);

  useEffect(() => {
    if (soloSummary.exists) {
      setCreatingNewSolo(false);
    }
  }, [soloSummary.exists]);

  const attemptLogin = async (inputUser: string, inputPass: string) => {
    setError(null);
    const trimmedUser = inputUser.trim().toLowerCase();
    if (!trimmedUser || !inputPass) {
      setError('Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.');
      return;
    }

    setSubmitting(true);
    try {
      const auth = await loginLan(trimmedUser, inputPass);
      onAuthSuccess(auth);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể kết nối máy chủ nội bộ nhà trường.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLoginSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void attemptLogin(username, password);
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setRegSuccessMsg(null);

    const cleanName = regFullName.trim();
    const cleanUser = regUsername.trim().toLowerCase();
    if (!cleanName || cleanName.length < 3) {
      setError('Vui lòng nhập họ và tên đầy đủ (tối thiểu 3 ký tự).');
      return;
    }
    if (!/^[a-z0-9._-]{4,30}$/.test(cleanUser)) {
      setError('Tên đăng nhập gồm 4–30 ký tự chữ thường không dấu, số hoặc dấu chấm/gạch dưới.');
      return;
    }
    if (regPassword.length < 6) {
      setError('Mật khẩu cần tối thiểu 6 ký tự.');
      return;
    }
    if (regPassword !== regConfirmPassword) {
      setError('Mật khẩu xác nhận chưa trùng khớp.');
      return;
    }

    setSubmitting(true);
    try {
      const result = await registerLan({
        fullName: cleanName,
        username: cleanUser,
        password: regPassword,
        role: regRole,
        classId: regClassId || classes[0]?.id || '',
        subjectId: regSubjectId || subjects[0]?.id || '',
        phone: regPhone.trim(),
        email: regEmail.trim(),
        inviteCode: regInviteCode.trim().toUpperCase(),
      });

      if (result.autoApproved && result.token && result.user && result.state) {
        onAuthSuccess({
          token: result.token,
          user: result.user,
          state: result.state,
          revision: result.revision,
        });
      } else {
        setRegSuccessMsg(
          `Đã gửi yêu cầu đăng ký tài khoản "${cleanUser}" trực tiếp lên máy chủ nhà trường. Ban Giám Hiệu sẽ thấy ngay trên mục Quản trị → Giáo viên để phê duyệt.`,
        );
        setRegFullName('');
        setRegUsername('');
        setRegPassword('');
        setRegConfirmPassword('');
        setRegPhone('');
        setRegEmail('');
        setRegInviteCode('');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể hoàn tất đăng ký tài khoản.');
    } finally {
      setSubmitting(false);
    }
  };

  // Solo Teacher mode handlers
  const handleUnlockSolo = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!soloUnlockPwd.trim()) {
      setError('Vui lòng nhập mật khẩu khóa sổ cá nhân.');
      return;
    }
    setSubmitting(true);
    try {
      let soloDb: Awaited<ReturnType<typeof loadSoloDatabase>>;
      try {
        soloDb = await loadSoloDatabase(soloUnlockPwd.trim());
      } catch (err) {
        if (err instanceof Error && err.message === SOLO_WRONG_PASSWORD) {
          setError('Mật khẩu mở sổ cá nhân chưa chính xác.');
          return;
        }
        throw err;
      }
      if (!soloDb) {
        setCreatingNewSolo(true);
        setError('Chưa tìm thấy sổ cá nhân trên thiết bị này. Vui lòng khởi tạo sổ mới.');
        return;
      }
      const ok = await verifySoloUnlock(soloDb, soloUnlockPwd.trim());
      if (!ok) {
        setError('Mật khẩu mở sổ cá nhân chưa chính xác.');
        return;
      }
      if (!hasSoloKey()) {
        // Notebook from an older version: encrypt it now
        await setSoloPassword(soloUnlockPwd.trim());
        await saveSoloDatabase(soloDb);
      }
      onSoloAuthSuccess(soloDb);
    } catch {
      setError('Không thể mở kho dữ liệu cá nhân trên trình duyệt này.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateSolo = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanName = soloFullName.trim();
    if (cleanName.length < 2) {
      setError('Vui lòng nhập họ tên giáo viên của bạn.');
      return;
    }
    if (soloNewPwd.trim().length < 4) {
      setError('Mật khẩu khóa sổ cá nhân cần tối thiểu 4 ký tự.');
      return;
    }
    setSubmitting(true);
    try {
      await setSoloPassword(soloNewPwd.trim());
      const created = await createSoloDatabase({
        fullName: cleanName,
        workspaceName: soloWorkspaceName.trim() || undefined,
        password: soloNewPwd.trim(),
        includeSampleData: soloIncludeSample,
      });
      onSoloAuthSuccess(created);
    } catch {
      setError('Không thể khởi tạo sổ cá nhân trên thiết bị này.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickSoloDemo = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await setSoloPassword('123456');
      const created = await createSoloDatabase({
        fullName: 'Cô Trần Thị Lan Anh',
        workspaceName: 'Sổ Quản Lý — Cô Lan Anh',
        password: '123456',
        includeSampleData: true,
      });
      onSoloAuthSuccess(created);
    } catch {
      setError('Không thể khởi tạo sổ cá nhân mẫu.');
    } finally {
      setSubmitting(false);
    }
  };

  const isSolo = workspaceMode === 'solo';

  return (
    <div className="min-h-screen bg-[#FAF9F6] dark:bg-[#0B1120] text-[#1C1917] dark:text-[#F1F5F9] grid lg:grid-cols-12">
      {/* Left editorial panel (desktop) */}
      <div className="hidden lg:flex lg:col-span-6 relative overflow-hidden bg-slate-900">
        {!imgFailed ? (
          <img
            src={CAMPUS_IMAGE_PATH}
            alt="Không gian thư viện và sân trường học hiện đại"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 h-full w-full object-cover"
          />
        ) : (
          <div
            className="absolute inset-0"
            style={{
              background: `linear-gradient(135deg, ${schoolConfig.primaryColor} 0%, #1E1B4B 100%)`,
            }}
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/45 to-slate-950/25" />

        <div className="relative z-10 flex flex-col justify-between p-12 text-white w-full">
          <div className="flex items-center gap-3.5">
            <SchoolLogo
              logoDataUrl={schoolConfig.logoDataUrl}
              crestStyle={schoolConfig.crestStyle}
              primaryColor={isSolo ? '#0F766E' : schoolConfig.primaryColor}
              schoolName={isSolo ? 'Sổ Cá Nhân Giáo Viên' : schoolConfig.schoolName}
              size="lg"
            />
            <div>
              <p className="font-display text-lg font-bold tracking-tight text-white">
                {isSolo ? 'Sổ Quản Lý Giáo Viên Cá Nhân' : schoolConfig.schoolName}
              </p>
              <p className="text-xs text-slate-200">
                {isSolo
                  ? 'Mô hình 1: Độc lập · Dữ liệu riêng tư trên thiết bị'
                  : `Mô hình 2: Toàn trường (LAN) · Năm học ${schoolConfig.academicYear}`}
              </p>
            </div>
          </div>

          <div className="max-w-lg space-y-5">
            <h1 className="font-display text-4xl font-bold leading-tight text-balance text-white">
              {isSolo
                ? 'Một giáo viên tự chủ nhiều lớp, dữ liệu hoàn toàn riêng tư.'
                : 'Quản lý toàn trường tinh gọn, đồng bộ tức thì trên mạng nội bộ.'}
            </h1>
            <p className="text-sm text-slate-200 leading-relaxed">
              {isSolo
                ? 'Quản lý cùng lúc nhiều khối lớp, danh sách học sinh, sổ điểm, điểm danh, nhật ký ngày và soạn tin nhắn phụ huynh — toàn bộ dữ liệu chỉ lưu cục bộ trên máy của riêng bạn, không chia sẻ lên máy chủ trường.'
                : 'Dữ liệu học sinh lưu tập trung ngay tại máy chủ nội bộ nhà trường (LAN) — đồng bộ thời gian thực giữa Ban Giám Hiệu, GV Chủ nhiệm và GV Bộ môn, tự sao lưu hằng ngày.'}
            </p>
            <div className="pt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-300">
              {isSolo ? (
                <>
                  <span>Nhiều lớp &amp; nhiều môn</span>
                  <span aria-hidden="true">·</span>
                  <span>Lưu riêng tư 100% trên thiết bị</span>
                  <span aria-hidden="true">·</span>
                  <span>Chạy ngoại tuyến &amp; xuất PDF / Excel</span>
                </>
              ) : (
                <>
                  <span>Máy chủ LAN tập trung</span>
                  <span aria-hidden="true">·</span>
                  <span>Phân quyền BGH · GVCN · GVBM</span>
                  <span aria-hidden="true">·</span>
                  <span>Đồng bộ trực tiếp đa thiết bị</span>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Right authentication panel */}
      <div className="lg:col-span-6 flex flex-col justify-between p-6 sm:p-10 lg:p-12 overflow-y-auto">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 lg:invisible">
            <SchoolLogo
              logoDataUrl={schoolConfig.logoDataUrl}
              crestStyle={schoolConfig.crestStyle}
              primaryColor={isSolo ? '#0F766E' : schoolConfig.primaryColor}
              schoolName={schoolConfig.schoolName}
              size="sm"
            />
            <span className="font-display font-bold text-sm truncate max-w-[200px]">
              {isSolo ? 'Sổ Cá Nhân' : schoolConfig.schoolName}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={
                schoolConfig.themeMode === 'dark'
                  ? 'Chuyển sang giao diện sáng'
                  : 'Chuyển sang chế độ tối'
              }
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {schoolConfig.themeMode === 'dark' ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>
          </div>
        </div>

        <div className="w-full max-w-md mx-auto my-5 space-y-5">
          {/* Primary 2-Model Workspace Switcher */}
          <div className="space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-stone-500 dark:text-slate-400">
              Chọn mô hình sử dụng
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setWorkspaceMode('solo');
                  setError(null);
                  setRegSuccessMsg(null);
                }}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  isSolo
                    ? 'border-teal-700 dark:border-teal-500 bg-teal-50/70 dark:bg-teal-950/30 text-stone-900 dark:text-white'
                    : 'border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-stone-600 dark:text-slate-400 hover:border-stone-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-2">
                  <UserCheck
                    className={`w-4 h-4 shrink-0 ${
                      isSolo ? 'text-teal-700 dark:text-teal-400' : 'text-stone-400'
                    }`}
                  />
                  <span className="text-xs sm:text-sm font-bold">1. Cá nhân</span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-stone-500 dark:text-slate-400">
                  1 giáo viên · nhiều lớp · dữ liệu riêng tư
                </p>
              </button>

              <button
                type="button"
                onClick={() => {
                  setWorkspaceMode('school');
                  setError(null);
                  setRegSuccessMsg(null);
                }}
                className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                  !isSolo
                    ? 'border-indigo-700 dark:border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/30 text-stone-900 dark:text-white'
                    : 'border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-stone-600 dark:text-slate-400 hover:border-stone-300 dark:hover:border-slate-700'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Building2
                    className={`w-4 h-4 shrink-0 ${
                      !isSolo ? 'text-indigo-700 dark:text-indigo-400' : 'text-stone-400'
                    }`}
                  />
                  <span className="text-xs sm:text-sm font-bold">2. Toàn trường</span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-stone-500 dark:text-slate-400">
                  Đa giáo viên · máy chủ LAN đồng bộ
                </p>
              </button>
            </div>
          </div>

          {/* ============================================================== */}
          {/* MODEL 1: SOLO TEACHER MODE (PRIVATE ON-DEVICE MULTI-CLASS)     */}
          {/* ============================================================== */}
          {isSolo ? (
            <div className="space-y-5">
              {soloSummary.exists && !creatingNewSolo ? (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <h2 className="font-display text-2xl font-bold tracking-tight text-stone-900 dark:text-white">
                      Mở sổ giáo viên cá nhân
                    </h2>
                    <p className="text-sm text-stone-500 dark:text-slate-400">
                      {soloSummary.workspaceName} · {soloSummary.classCount} lớp ·{' '}
                      {soloSummary.studentCount} học sinh
                    </p>
                  </div>

                  <form onSubmit={handleUnlockSolo} className="space-y-4">
                    <div className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/80 dark:bg-slate-900/80 px-3.5 py-2.5 text-xs text-stone-600 dark:text-slate-300">
                      Chủ sổ: <strong className="text-stone-900 dark:text-white">{soloSummary.teacherName}</strong> · Dữ liệu lưu riêng trên thiết bị này
                    </div>

                    <div>
                      <label
                        htmlFor="solo-unlock-pwd"
                        className="block text-xs font-medium text-stone-700 dark:text-slate-300 mb-1.5"
                      >
                        Mật khẩu khóa sổ cá nhân
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="solo-unlock-pwd"
                          type={showSoloPwd ? 'text' : 'password'}
                          value={soloUnlockPwd}
                          onChange={(e) => setSoloUnlockPwd(e.target.value)}
                          placeholder="Nhập mật khẩu mở sổ (mặc định mẫu: 123456)"
                          className="w-full min-h-[44px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-10 pr-11 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500/30 focus:border-teal-600"
                        />
                        <button
                          type="button"
                          onClick={() => setShowSoloPwd((v) => !v)}
                          aria-label={showSoloPwd ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-stone-400 hover:text-stone-700 dark:hover:text-slate-200 cursor-pointer"
                        >
                          {showSoloPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    {error && (
                      <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
                        {error}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full min-h-[46px] rounded-xl text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
                    >
                      <span>{submitting ? 'Đang mở sổ...' : 'Mở sổ cá nhân'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>

                    <div className="flex items-center justify-between pt-1 text-xs">
                      <span className="text-stone-500 dark:text-slate-400">
                        Dữ liệu tách biệt hoàn toàn với máy chủ trường
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setCreatingNewSolo(true);
                          setError(null);
                        }}
                        className="font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer whitespace-nowrap"
                      >
                        Tạo sổ mới
                      </button>
                    </div>
                  </form>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <h2 className="font-display text-2xl font-bold tracking-tight text-stone-900 dark:text-white">
                      Khởi tạo Sổ Giáo Viên Cá Nhân
                    </h2>
                    <p className="text-sm text-stone-500 dark:text-slate-400">
                      Một mình bạn quản lý nhiều lớp, sổ điểm &amp; học sinh — dữ liệu chỉ lưu riêng trên máy này.
                    </p>
                  </div>

                  {/* Quick 1-click sample solo workspace */}
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleQuickSoloDemo()}
                    className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-teal-200 dark:border-teal-800/70 bg-teal-50/70 dark:bg-teal-950/30 text-teal-900 dark:text-teal-200 hover:bg-teal-100/70 dark:hover:bg-teal-950/50 text-xs sm:text-sm font-semibold flex items-center justify-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
                  >
                    <Sparkles className="w-4 h-4 shrink-0" />
                    <span>Vào dùng thử ngay sổ cá nhân mẫu (3 lớp · MK: 123456)</span>
                  </button>

                  <div className="relative flex items-center py-0.5">
                    <div className="flex-grow border-t border-stone-200 dark:border-slate-800" />
                    <span className="mx-3 text-[11px] text-stone-400">hoặc tự tạo sổ riêng</span>
                    <div className="flex-grow border-t border-stone-200 dark:border-slate-800" />
                  </div>

                  <form onSubmit={handleCreateSolo} className="space-y-3">
                    <div>
                      <label className="block text-xs font-medium text-stone-700 dark:text-slate-300 mb-1">
                        Họ và tên giáo viên *
                      </label>
                      <input
                        type="text"
                        required
                        value={soloFullName}
                        onChange={(e) => setSoloFullName(e.target.value)}
                        placeholder="VD: Cô Nguyễn Thanh Hằng"
                        className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-stone-700 dark:text-slate-300 mb-1">
                        Tên sổ quản lý (tùy chọn)
                      </label>
                      <input
                        type="text"
                        value={soloWorkspaceName}
                        onChange={(e) => setSoloWorkspaceName(e.target.value)}
                        placeholder="VD: Sổ Chủ Nhiệm & Dạy Toán — Cô Hằng"
                        className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-stone-700 dark:text-slate-300 mb-1">
                        Mật khẩu khóa sổ cá nhân (tối thiểu 4 ký tự) *
                      </label>
                      <input
                        type={showSoloPwd ? 'text' : 'password'}
                        required
                        value={soloNewPwd}
                        onChange={(e) => setSoloNewPwd(e.target.value)}
                        placeholder="Đặt mã khóa bảo vệ dữ liệu học sinh của riêng bạn"
                        className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                      />
                    </div>

                    <label className="flex items-center gap-2.5 text-xs text-stone-600 dark:text-slate-300 cursor-pointer pt-0.5">
                      <input
                        type="checkbox"
                        checked={soloIncludeSample}
                        onChange={(e) => setSoloIncludeSample(e.target.checked)}
                        className="rounded border-stone-300 text-teal-700 focus:ring-teal-500"
                      />
                      <span>Khởi tạo sẵn 3 lớp mẫu (8C1, 8C2, 9B1) để làm quen nhanh</span>
                    </label>

                    {error && (
                      <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
                        {error}
                      </div>
                    )}

                    <div className="flex items-center gap-2 pt-1">
                      {soloSummary.exists && (
                        <button
                          type="button"
                          onClick={() => {
                            setCreatingNewSolo(false);
                            setError(null);
                          }}
                          className="min-h-[44px] px-4 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-semibold text-stone-700 dark:text-slate-200 cursor-pointer"
                        >
                          Quay lại
                        </button>
                      )}
                      <button
                        type="submit"
                        disabled={submitting}
                        className="flex-1 min-h-[44px] rounded-xl text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
                      >
                        <span>{submitting ? 'Đang khởi tạo...' : 'Tạo & Mở sổ cá nhân'}</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </div>
          ) : (
            /* ============================================================== */
            /* MODEL 2: FULL SCHOOL LAN SERVER (MULTI-TEACHER RBAC)           */
            /* ============================================================== */
            <>
              <div className="grid grid-cols-2 p-1 rounded-xl bg-stone-200/70 dark:bg-slate-800 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('login');
                    setError(null);
                  }}
                  className={`min-h-[40px] rounded-lg transition-colors cursor-pointer ${
                    authMode === 'login'
                      ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-white shadow-xs'
                      : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
                  }`}
                >
                  Đăng nhập trường
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('register');
                    setError(null);
                    setRegSuccessMsg(null);
                  }}
                  className={`min-h-[40px] rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                    authMode === 'register'
                      ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-white shadow-xs'
                      : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-white'
                  }`}
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Đăng ký giáo viên</span>
                </button>
              </div>

              {authMode === 'login' ? (
                <>
                  <div className="space-y-1.5">
                    <h2 className="font-display text-2xl font-bold tracking-tight text-stone-900 dark:text-white">
                      Đăng nhập máy chủ trường
                    </h2>
                    <p className="text-sm text-stone-500 dark:text-slate-400">
                      Tài khoản phân quyền BGH, GV Chủ nhiệm và GV Bộ môn đồng bộ trực tiếp qua mạng LAN.
                    </p>
                  </div>

                  <form onSubmit={handleLoginSubmit} className="space-y-4">
                    <div>
                      <label
                        htmlFor="login-username"
                        className="block text-xs font-medium text-stone-700 dark:text-slate-300 mb-1.5"
                      >
                        Tên đăng nhập
                      </label>
                      <div className="relative">
                        <User className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="login-username"
                          type="text"
                          autoComplete="username"
                          value={username}
                          onChange={(e) => setUsername(e.target.value)}
                          placeholder="Ví dụ: gvcn8c1"
                          className="w-full min-h-[44px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-10 pr-4 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-600"
                        />
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="login-password"
                        className="block text-xs font-medium text-stone-700 dark:text-slate-300 mb-1.5"
                      >
                        Mật khẩu
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="login-password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="current-password"
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Nhập mật khẩu bảo mật"
                          className="w-full min-h-[44px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-10 pr-11 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500/30 focus:border-indigo-600"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-stone-400 hover:text-stone-700 dark:hover:text-slate-200 cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    {error && (
                      <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
                        {error}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full min-h-[46px] rounded-xl text-sm font-semibold text-white flex items-center justify-center gap-2 transition-opacity hover:opacity-95 disabled:opacity-60 cursor-pointer"
                      style={{ backgroundColor: schoolConfig.primaryColor }}
                    >
                      <span>{submitting ? 'Đang xác thực trên máy chủ...' : 'Đăng nhập hệ thống'}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </form>

                </>
              ) : (
                <>
                  <div className="space-y-1.5">
                    <h2 className="font-display text-2xl font-bold tracking-tight text-stone-900 dark:text-white">
                      Đăng ký tài khoản Giáo viên
                    </h2>
                    <p className="text-sm text-stone-500 dark:text-slate-400">
                      Có mã mời nhà trường sẽ kích hoạt ngay; nếu chưa có, yêu cầu sẽ gửi lên Ban Giám Hiệu duyệt.
                    </p>
                  </div>

                  {regSuccessMsg && (
                    <div className="rounded-xl border border-emerald-200 dark:border-emerald-800/70 bg-emerald-50 dark:bg-emerald-950/40 p-4 text-xs text-emerald-900 dark:text-emerald-200 space-y-2">
                      <div className="flex items-center gap-2 font-semibold">
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>Đã gửi yêu cầu đăng ký lên máy chủ!</span>
                      </div>
                      <p className="leading-relaxed">{regSuccessMsg}</p>
                      <button
                        type="button"
                        onClick={() => setAuthMode('login')}
                        className="font-semibold underline cursor-pointer"
                      >
                        Quay lại màn hình đăng nhập
                      </button>
                    </div>
                  )}

                  <form onSubmit={handleRegisterSubmit} className="space-y-3.5">
                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-stone-700 dark:text-slate-300 mb-1">
                          Họ và tên *
                        </label>
                        <input
                          type="text"
                          required
                          value={regFullName}
                          onChange={(e) => setRegFullName(e.target.value)}
                          placeholder="Nguyễn Thị Mai"
                          className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 dark:text-slate-300 mb-1">
                          Tên đăng nhập *
                        </label>
                        <input
                          type="text"
                          required
                          value={regUsername}
                          onChange={(e) => setRegUsername(e.target.value)}
                          placeholder="gvmai_van"
                          className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono-num"
                        />
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-stone-700 dark:text-slate-300 mb-1">
                          Mật khẩu (≥ 6 ký tự) *
                        </label>
                        <input
                          type="password"
                          required
                          value={regPassword}
                          onChange={(e) => setRegPassword(e.target.value)}
                          className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 dark:text-slate-300 mb-1">
                          Xác nhận mật khẩu *
                        </label>
                        <input
                          type="password"
                          required
                          value={regConfirmPassword}
                          onChange={(e) => setRegConfirmPassword(e.target.value)}
                          className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                        />
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-stone-700 dark:text-slate-300 mb-1">
                          Vai trò đề nghị
                        </label>
                        <select
                          value={regRole}
                          onChange={(e) => setRegRole(e.target.value as 'GVCN' | 'GVBM')}
                          className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
                        >
                          <option value="GVBM">GV Bộ môn</option>
                          <option value="GVCN">GV Chủ nhiệm</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 dark:text-slate-300 mb-1">
                          Lớp phụ trách
                        </label>
                        <select
                          value={regClassId}
                          onChange={(e) => setRegClassId(e.target.value)}
                          className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
                        >
                          {classes.map((c) => (
                            <option key={c.id} value={c.id}>
                              Lớp {c.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 dark:text-slate-300 mb-1">
                          Môn giảng dạy
                        </label>
                        <select
                          value={regSubjectId}
                          onChange={(e) => setRegSubjectId(e.target.value)}
                          className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 text-xs"
                        >
                          {subjects.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-stone-700 dark:text-slate-300 mb-1">
                          Số điện thoại
                        </label>
                        <input
                          type="tel"
                          value={regPhone}
                          onChange={(e) => setRegPhone(e.target.value)}
                          placeholder="09xx..."
                          className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono-num"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-stone-700 dark:text-slate-300 mb-1">
                          Email giáo viên
                        </label>
                        <input
                          type="email"
                          value={regEmail}
                          onChange={(e) => setRegEmail(e.target.value)}
                          placeholder="ten@truong.edu.vn"
                          className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-stone-700 dark:text-slate-300 mb-1 flex items-center gap-1.5">
                        <KeyRound className="w-3.5 h-3.5 text-stone-400" />
                        <span>Mã mời nhà trường (không bắt buộc — nhập đúng sẽ kích hoạt ngay)</span>
                      </label>
                      <input
                        type="text"
                        value={regInviteCode}
                        onChange={(e) => setRegInviteCode(e.target.value.toUpperCase())}
                        placeholder="Để trống nếu chờ Ban Giám Hiệu duyệt"
                        className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 text-sm font-mono-num uppercase"
                      />
                    </div>

                    {error && (
                      <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-700 dark:text-red-300">
                        {error}
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={submitting}
                      className="w-full min-h-[46px] rounded-xl text-sm font-semibold text-white flex items-center justify-center gap-2 transition-opacity hover:opacity-95 disabled:opacity-60 cursor-pointer"
                      style={{ backgroundColor: schoolConfig.primaryColor }}
                    >
                      <UserPlus className="w-4 h-4" />
                      <span>{submitting ? 'Đang xử lý...' : 'Hoàn tất đăng ký tài khoản'}</span>
                    </button>
                  </form>
                </>
              )}
            </>
          )}
        </div>

        <div className="space-y-2.5">
          <p className="text-[11px] text-center text-stone-400 dark:text-slate-500">
            {isSolo
              ? 'Mô hình 1: Dữ liệu học sinh lưu hoàn toàn cục bộ, chỉ một mình giáo viên nắm giữ.'
              : 'Mô hình 2: Dữ liệu lưu tập trung trên máy chủ nội bộ trường (LAN) · Đồng bộ đa thiết bị.'}
          </p>
          <ToiHocAiCredit variant="login" />
        </div>
      </div>
    </div>
  );
};
