import React, { useState } from 'react';
import {
  BarChart3,
  BookOpenCheck,
  ClipboardEdit,
  CloudUpload,
  FileText,
  KeyRound,
  Lock,
  LogOut,
  Menu,
  Moon,
  Plus,
  Search,
  Settings2,
  Sun,
  Users,
  X,
} from 'lucide-react';
import type { NavTabId, SchoolConfig, TeacherAccount, WorkspaceMode } from '../types';
import { getRoleShortLabel } from '../lib/rbac';
import { SchoolLogo } from './SchoolLogo';
import { OfflineIndicator, PWAInstallButton } from './PWAInstallButton';
import { ToiHocAiCredit } from './ToiHocAiCredit';

interface LayoutProps {
  workspaceMode: WorkspaceMode;
  schoolConfig: SchoolConfig;
  currentUser: TeacherAccount;
  activeTab: NavTabId;
  urgentOpenCount: number;
  pendingOfflineAiCount: number;
  offlineQueueCount?: number;
  flushingOfflineQueue?: boolean;
  showDefaultPasswordBanner?: boolean;
  onFlushOfflineQueue?: () => void;
  onDismissPasswordBanner?: () => void;
  onGoToChangePassword?: () => void;
  onLockScreen?: () => void;
  fontScale?: 'normal' | 'large';
  onOpenQuickSearch?: () => void;
  onToggleFontScale?: () => void;
  onSelectTab: (tab: NavTabId) => void;
  onToggleTheme: () => void;
  onLogout: () => void;
  children: React.ReactNode;
}

interface NavItem {
  id: NavTabId;
  label: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'overview', label: 'Tổng quan & Phân tích', mobileLabel: 'Tổng quan', icon: BarChart3 },
  { id: 'logs', label: 'Nhật ký hàng ngày', mobileLabel: 'Nhật ký', icon: ClipboardEdit },
  { id: 'grades', label: 'Sổ điểm & Tiêu chí', mobileLabel: 'Sổ điểm', icon: BookOpenCheck },
  { id: 'reports', label: 'Tổng hợp & Phụ huynh', mobileLabel: 'Báo cáo', icon: FileText },
  { id: 'classes', label: 'Khối lớp & Học sinh', mobileLabel: 'Lớp học', icon: Users },
  { id: 'admin', label: 'Quản trị & Tùy biến', mobileLabel: 'Cài đặt', icon: Settings2 },
];

const TAB_TITLES: Record<NavTabId, { title: string; subtitle: string }> = {
  overview: {
    title: 'Tổng quan & Phân tích',
    subtitle: 'Theo dõi học lực, rèn luyện và cảnh báo ưu tiên',
  },
  logs: {
    title: 'Nhật ký học sinh hàng ngày',
    subtitle: 'Ghi nhận nhanh trong giờ học & AI phân loại mức độ ưu tiên',
  },
  grades: {
    title: 'Sổ điểm & Tiêu chí đánh giá',
    subtitle: 'Nhập điểm, tải lên Excel và tùy biến hệ số từng môn học',
  },
  reports: {
    title: 'Tổng hợp Tuần / Tháng & Phụ huynh',
    subtitle: 'Theo dõi tiến trình học tập, soạn tin AI đa kênh và xuất phiếu PDF',
  },
  classes: {
    title: 'Quản lý Khối lớp & Danh sách học sinh',
    subtitle: 'Cấu trúc liên cấp linh hoạt và đồng bộ dữ liệu Excel',
  },
  admin: {
    title: 'Quản trị hệ thống & Tùy biến thương hiệu',
    subtitle: 'Phân quyền giáo viên, giao diện nhà trường, sao lưu và bảo mật',
  },
};

export const Layout: React.FC<LayoutProps> = ({
  workspaceMode,
  schoolConfig,
  currentUser,
  activeTab,
  urgentOpenCount,
  pendingOfflineAiCount,
  offlineQueueCount = 0,
  flushingOfflineQueue = false,
  showDefaultPasswordBanner = false,
  onFlushOfflineQueue,
  onDismissPasswordBanner,
  onGoToChangePassword,
  onLockScreen,
  fontScale = 'normal',
  onOpenQuickSearch,
  onToggleFontScale,
  onSelectTab,
  onToggleTheme,
  onLogout,
  children,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const isSolo = workspaceMode === 'solo';

  const rawPageMeta = TAB_TITLES[activeTab];
  const pageMeta =
    isSolo && activeTab === 'admin'
      ? {
          title: 'Cài đặt Sổ cá nhân & Sao lưu',
          subtitle: 'Tùy biến sổ riêng, sao lưu tệp cá nhân và bảo mật khóa sổ trên thiết bị',
        }
      : rawPageMeta;
  const mobilePrimaryTabs = NAV_ITEMS.slice(0, 4);

  return (
    <div className="min-h-screen bg-[#FAF9F6] dark:bg-[#0B1120] text-[#1C1917] dark:text-[#F1F5F9] flex">
      {/* Desktop Fixed Sidebar (248px) */}
      <aside className="hidden lg:flex lg:flex-col lg:w-[248px] lg:fixed lg:inset-y-0 lg:left-0 border-r border-stone-200/90 dark:border-slate-800 bg-white dark:bg-[#0F172A] z-30">
        <div className="px-5 py-5 flex items-center gap-3 border-b border-stone-200/80 dark:border-slate-800">
          <SchoolLogo
            logoDataUrl={schoolConfig.logoDataUrl}
            crestStyle={schoolConfig.crestStyle}
            primaryColor={schoolConfig.primaryColor}
            schoolName={schoolConfig.schoolName}
            size="md"
          />
          <div className="min-w-0">
            <p className="font-display text-sm font-bold text-stone-900 dark:text-white truncate">
              {schoolConfig.schoolName}
            </p>
            <p className="text-xs text-stone-500 dark:text-slate-400 truncate">
              Năm học {schoolConfig.academicYear}
            </p>
          </div>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto" aria-label="Điều hướng chính">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`w-full min-h-[42px] px-3 py-2 rounded-xl flex items-center justify-between gap-2 text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  isActive
                    ? 'bg-stone-100 dark:bg-slate-800/90 text-stone-950 dark:text-white font-semibold'
                    : 'text-stone-600 dark:text-slate-400 hover:bg-stone-50 dark:hover:bg-slate-800/50 hover:text-stone-900 dark:hover:text-slate-100'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className={`w-[18px] h-[18px] shrink-0 ${
                      isActive ? '' : 'text-stone-400 dark:text-slate-500'
                    }`}
                  />
                  <span className="truncate">
                    {isSolo && item.id === 'admin' ? 'Cài đặt & Sao lưu' : item.label}
                  </span>
                </span>
                {item.id === 'logs' && urgentOpenCount > 0 && (
                  <span className="font-mono-num text-xs font-semibold text-red-700 dark:text-red-400 shrink-0">
                    {urgentOpenCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-stone-200/80 dark:border-slate-800 space-y-3">
          <PWAInstallButton />
          <div className="flex items-center justify-between gap-2 pt-1">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-stone-900 dark:text-slate-100 truncate">
                {currentUser.fullName}
              </p>
              <p className="text-[11px] text-stone-500 dark:text-slate-400 truncate">
                {isSolo ? 'Cá nhân · Dữ liệu riêng' : `Toàn trường · ${getRoleShortLabel(currentUser.role)}`}
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {onLockScreen && (
                <button
                  type="button"
                  onClick={onLockScreen}
                  title="Khóa nhanh màn hình bảo mật"
                  aria-label="Khóa nhanh màn hình bảo mật"
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-stone-500 dark:text-slate-400 hover:bg-stone-100 dark:hover:bg-slate-800 hover:text-stone-900 dark:hover:text-white transition-colors cursor-pointer"
                >
                  <Lock className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={onLogout}
                title={isSolo ? 'Đóng sổ / Đổi mô hình' : 'Đăng xuất / Đổi mô hình'}
                aria-label={isSolo ? 'Đóng sổ / Đổi mô hình' : 'Đăng xuất / Đổi mô hình'}
                className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-stone-500 dark:text-slate-400 hover:bg-stone-100 dark:hover:bg-slate-800 hover:text-stone-900 dark:hover:text-white transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
          <ToiHocAiCredit variant="sidebar" />
        </div>
      </aside>

      {/* Main Content Wrapper */}
      <div className="flex-1 flex flex-col min-w-0 lg:pl-[248px]">
        {/* Top Bar (Compact 52px mobile / 64px desktop) */}
        <header className="sticky top-0 z-20 h-14 lg:h-16 border-b border-stone-200/90 dark:border-slate-800 bg-[#FAF9F6]/90 dark:bg-[#0B1120]/90 backdrop-blur-md px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="lg:hidden shrink-0">
              <SchoolLogo
                logoDataUrl={schoolConfig.logoDataUrl}
                crestStyle={schoolConfig.crestStyle}
                primaryColor={schoolConfig.primaryColor}
                schoolName={schoolConfig.schoolName}
                size="sm"
              />
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-base lg:text-lg font-bold text-stone-900 dark:text-white truncate">
                {pageMeta.title}
              </h1>
              <p className="hidden sm:block text-xs text-stone-500 dark:text-slate-400 truncate">
                {pageMeta.subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onOpenQuickSearch && (
              <button
                type="button"
                onClick={onOpenQuickSearch}
                title="Tìm nhanh học sinh (Ctrl+K)"
                aria-label="Tìm nhanh học sinh"
                className="min-h-[40px] px-3 rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 transition-colors flex items-center gap-2 text-xs font-medium cursor-pointer whitespace-nowrap"
              >
                <Search className="w-4 h-4 shrink-0 text-stone-500 dark:text-slate-400" />
                <span className="hidden md:inline">Tìm học sinh</span>
                <kbd className="hidden xl:inline font-mono-num text-[10px] text-stone-400 dark:text-slate-500">
                  Ctrl+K
                </kbd>
              </button>
            )}

            {onToggleFontScale && (
              <button
                type="button"
                onClick={onToggleFontScale}
                title={fontScale === 'large' ? 'Chuyển về cỡ chữ bình thường' : 'Phóng to chữ dễ đọc hơn'}
                aria-label={fontScale === 'large' ? 'Cỡ chữ bình thường' : 'Phóng to chữ'}
                className={`min-h-[40px] min-w-[40px] px-2.5 flex items-center justify-center rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                  fontScale === 'large'
                    ? 'border-indigo-400 dark:border-indigo-600 bg-indigo-50 dark:bg-indigo-950/40 text-indigo-800 dark:text-indigo-200'
                    : 'border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800'
                }`}
              >
                {fontScale === 'large' ? 'A-' : 'A+'}
              </button>
            )}

            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={schoolConfig.themeMode === 'dark' ? 'Bật chế độ sáng' : 'Bật chế độ tối'}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {schoolConfig.themeMode === 'dark' ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>

            {activeTab !== 'logs' && (
              <button
                type="button"
                onClick={() => onSelectTab('logs')}
                className="min-h-[40px] px-3.5 sm:px-4 py-2 rounded-xl text-xs sm:text-sm font-medium text-white flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:opacity-95 transition-opacity cursor-pointer"
                style={{ backgroundColor: schoolConfig.primaryColor }}
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Ghi nhận nhanh</span>
                <span className="sm:hidden">Ghi nhận</span>
              </button>
            )}
          </div>
        </header>

        {/* Scrollable Viewport */}
        <main className="flex-1 w-full max-w-[1360px] mx-auto px-4 sm:px-6 lg:px-8 py-5 sm:py-6 pb-24 lg:pb-10 space-y-4">
          {offlineQueueCount > 0 && !isSolo && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2.5 text-amber-900 dark:text-amber-200">
                <CloudUpload className="w-4 h-4 shrink-0" />
                <span>
                  <strong>Hàng đợi ngoại tuyến:</strong> Còn <strong className="font-mono-num">{offlineQueueCount}</strong> thao tác (điểm danh/ghi nhận/điểm) đang lưu tạm trên máy và sẽ tự đồng bộ ngay khi có Wi-Fi nội bộ trường.
                </span>
              </div>
              {onFlushOfflineQueue && (
                <button
                  type="button"
                  disabled={flushingOfflineQueue}
                  onClick={onFlushOfflineQueue}
                  className="min-h-[34px] px-3.5 rounded-lg bg-amber-700 text-white font-semibold hover:bg-amber-800 whitespace-nowrap cursor-pointer disabled:opacity-60"
                >
                  {flushingOfflineQueue ? 'Đang đồng bộ...' : 'Đồng bộ bù ngay'}
                </button>
              )}
            </div>
          )}

          {showDefaultPasswordBanner && !isSolo && (
            <div className="rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/70 dark:bg-indigo-950/40 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2 text-indigo-950 dark:text-indigo-200">
                <KeyRound className="w-4 h-4 shrink-0" />
                <span>
                  Tài khoản đang sử dụng mật khẩu khởi tạo mặc định. Khuyến nghị đổi sang mật khẩu riêng trước khi vận hành chính thức tại trường.
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {onGoToChangePassword && (
                  <button
                    type="button"
                    onClick={onGoToChangePassword}
                    className="min-h-[32px] px-3 rounded-lg text-white font-semibold whitespace-nowrap cursor-pointer"
                    style={{ backgroundColor: schoolConfig.primaryColor }}
                  >
                    Đổi mật khẩu ngay
                  </button>
                )}
                {onDismissPasswordBanner && (
                  <button
                    type="button"
                    onClick={onDismissPasswordBanner}
                    className="min-h-[32px] px-2.5 rounded-lg border border-indigo-200 dark:border-indigo-800 text-indigo-800 dark:text-indigo-200 hover:bg-indigo-100/60 dark:hover:bg-indigo-900/40 cursor-pointer"
                  >
                    Để sau
                  </button>
                )}
              </div>
            </div>
          )}

          {children}
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation Bar (5 thumb targets, <=15% viewport height) */}
      <nav
        aria-label="Điều hướng di động"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-[#0F172A]/95 backdrop-blur-md border-t border-stone-200 dark:border-slate-800 pb-safe"
      >
        <div className="grid grid-cols-5 h-15">
          {mobilePrimaryTabs.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  onSelectTab(item.id);
                  setMobileMenuOpen(false);
                }}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors relative ${
                  isActive
                    ? 'font-semibold'
                    : 'text-stone-500 dark:text-slate-400'
                }`}
                style={isActive ? { color: schoolConfig.primaryColor } : undefined}
              >
                <Icon className="w-5 h-5" />
                <span className="truncate max-w-full px-1">{item.mobileLabel}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors ${
              activeTab === 'classes' || activeTab === 'admin' || mobileMenuOpen
                ? 'font-semibold'
                : 'text-stone-500 dark:text-slate-400'
            }`}
            style={
              activeTab === 'classes' || activeTab === 'admin' || mobileMenuOpen
                ? { color: schoolConfig.primaryColor }
                : undefined
            }
          >
            <Menu className="w-5 h-5" />
            <span>Thêm</span>
          </button>
        </div>
      </nav>

      {/* Mobile Bottom Sheet Drawer for Lớp học, Quản trị, Tài khoản & PWA Install */}
      {mobileMenuOpen && (
        <div
          className="lg:hidden fixed inset-0 z-40 bg-black/50 backdrop-blur-xs flex items-end"
          onClick={() => setMobileMenuOpen(false)}
        >
          <div
            className="w-full rounded-t-3xl bg-white dark:bg-slate-900 border-t border-stone-200 dark:border-slate-800 p-5 pb-8 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="w-10 h-1.5 rounded-full bg-stone-300 dark:bg-slate-700 mx-auto" />
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-bold text-stone-900 dark:text-white">
                  {currentUser.fullName}
                </p>
                <p className="text-xs text-stone-500 dark:text-slate-400">
                  {getRoleShortLabel(currentUser.role)} · {schoolConfig.schoolName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Đóng menu"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-stone-500 hover:bg-stone-100 dark:hover:bg-slate-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  onSelectTab('classes');
                  setMobileMenuOpen(false);
                }}
                className="min-h-[52px] rounded-xl border border-stone-200 dark:border-slate-800 px-4 py-3 flex items-center gap-2.5 text-sm font-medium text-stone-800 dark:text-slate-100 hover:bg-stone-50 dark:hover:bg-slate-800"
              >
                <Users className="w-4 h-4 shrink-0" />
                <span>Lớp &amp; Học sinh</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  onSelectTab('admin');
                  setMobileMenuOpen(false);
                }}
                className="min-h-[52px] rounded-xl border border-stone-200 dark:border-slate-800 px-4 py-3 flex items-center gap-2.5 text-sm font-medium text-stone-800 dark:text-slate-100 hover:bg-stone-50 dark:hover:bg-slate-800"
              >
                <Settings2 className="w-4 h-4 shrink-0" />
                <span>Quản trị &amp; Màu</span>
              </button>
            </div>

            <div className="flex items-center gap-2.5 pt-1">
              <div className="flex-1">
                <PWAInstallButton />
              </div>
              {onLockScreen && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    onLockScreen();
                  }}
                  className="min-h-[44px] px-3.5 rounded-xl border border-stone-200 dark:border-slate-700 text-stone-700 dark:text-slate-200 text-sm font-medium flex items-center gap-1.5"
                >
                  <Lock className="w-4 h-4" />
                  <span>Khóa</span>
                </button>
              )}
              <button
                type="button"
                onClick={onLogout}
                className="min-h-[44px] px-4 rounded-xl border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-400 text-sm font-medium flex items-center gap-2"
              >
                <LogOut className="w-4 h-4" />
                <span>Đăng xuất</span>
              </button>
            </div>
            <ToiHocAiCredit variant="sidebar" />
          </div>
        </div>
      )}

      <OfflineIndicator pendingCount={pendingOfflineAiCount} />
    </div>
  );
};
