import React, { useState } from 'react';
import { Eye, EyeOff, Lock, LogOut, ShieldCheck } from 'lucide-react';
import type { SchoolConfig, TeacherAccount, WorkspaceMode } from '../types';
import { SchoolLogo } from './SchoolLogo';

interface IdleLockOverlayProps {
  workspaceMode: WorkspaceMode;
  schoolConfig: SchoolConfig;
  currentUser: TeacherAccount;
  onVerifyPassword: (password: string) => Promise<void>;
  onUnlocked: () => void;
  onLogout: () => void;
}

export const IdleLockOverlay: React.FC<IdleLockOverlayProps> = ({
  workspaceMode,
  schoolConfig,
  currentUser,
  onVerifyPassword,
  onUnlocked,
  onLogout,
}) => {
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const primaryColor = schoolConfig.primaryColor || '#3730A3';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!password) {
      setError('Vui lòng nhập mật khẩu để mở khóa màn hình.');
      return;
    }
    setSubmitting(true);
    try {
      await onVerifyPassword(password);
      setPassword('');
      onUnlocked();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Mật khẩu mở khóa chưa chính xác.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#FAF9F6]/98 dark:bg-[#0B1120]/98 backdrop-blur-md flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 sm:p-8 shadow-xl space-y-6">
        <div className="flex items-center gap-3.5">
          <SchoolLogo
            logoDataUrl={schoolConfig.logoDataUrl}
            crestStyle={schoolConfig.crestStyle}
            primaryColor={primaryColor}
            schoolName={schoolConfig.schoolName}
            size="md"
          />
          <div className="min-w-0">
            <p className="font-display text-base font-bold text-stone-900 dark:text-white truncate">
              Màn hình đã tự khóa bảo mật
            </p>
            <p className="text-xs text-stone-500 dark:text-slate-400 truncate">
              {schoolConfig.schoolName} · {workspaceMode === 'solo' ? 'Sổ cá nhân' : 'Mạng LAN trường'}
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-stone-200/80 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-950/60 p-3.5 flex items-center gap-3">
          <div
            className="w-10 h-10 rounded-xl flex items-center justify-center text-white shrink-0"
            style={{ backgroundColor: primaryColor }}
          >
            <Lock className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-stone-900 dark:text-white truncate">
              {currentUser.fullName}
            </p>
            <p className="text-xs text-stone-500 dark:text-slate-400">
              Dữ liệu học sinh đang được che kín để bảo vệ quyền riêng tư trên máy dùng chung.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1.5">
              {workspaceMode === 'solo' ? 'Nhập mật khẩu khóa sổ cá nhân' : 'Nhập mật khẩu tài khoản của bạn'}
            </label>
            <div className="relative">
              <input
                type={showPwd ? 'text' : 'password'}
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Nhập mật khẩu để tiếp tục làm việc..."
                className="w-full min-h-[44px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 pl-3.5 pr-11 text-sm text-stone-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
              <button
                type="button"
                onClick={() => setShowPwd((v) => !v)}
                aria-label={showPwd ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                className="absolute right-2 top-1/2 -translate-y-1/2 min-h-[34px] min-w-[34px] flex items-center justify-center text-stone-400 hover:text-stone-700 dark:hover:text-slate-200 cursor-pointer"
              >
                {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {error && (
            <p className="text-xs font-medium text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 rounded-xl px-3.5 py-2.5">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full min-h-[44px] rounded-xl text-sm font-semibold text-white inline-flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60"
            style={{ backgroundColor: primaryColor }}
          >
            <ShieldCheck className="w-4 h-4" />
            <span>{submitting ? 'Đang xác thực...' : 'Mở khóa tiếp tục làm việc'}</span>
          </button>
        </form>

        <div className="pt-3 border-t border-stone-200/80 dark:border-slate-800 flex items-center justify-between text-xs">
          <span className="text-stone-400 dark:text-slate-500">Không phải bạn?</span>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 font-semibold text-stone-700 dark:text-slate-300 hover:text-red-600 dark:hover:text-red-400 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Đăng xuất / Đổi tài khoản</span>
          </button>
        </div>
      </div>
    </div>
  );
};
