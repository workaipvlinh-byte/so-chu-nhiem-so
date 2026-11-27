import React, { useState } from 'react';
import { Download, Smartphone, WifiOff, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`flex items-center justify-center gap-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-stone-800 dark:text-slate-100 hover:bg-stone-50 dark:hover:bg-slate-700 transition-colors text-xs font-medium whitespace-nowrap shrink-0 min-h-[40px] ${
          compact ? 'px-3 py-2' : 'w-full px-3.5 py-2.5'
        }`}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>Cài ứng dụng</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className={`flex items-center justify-center gap-2 rounded-lg border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-stone-800 dark:text-slate-100 hover:bg-stone-50 dark:hover:bg-slate-700 transition-colors text-xs font-medium whitespace-nowrap shrink-0 min-h-[40px] ${
            compact ? 'px-3 py-2' : 'w-full px-3.5 py-2.5'
          }`}
        >
          <Smartphone className="w-4 h-4 shrink-0" />
          <span>Cài trên iOS</span>
        </button>

        {showGuide && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-xs p-4">
            <div className="w-full max-w-sm rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 shadow-xl">
              <div className="flex items-center justify-between">
                <h3 className="text-base font-semibold text-stone-900 dark:text-slate-100">
                  Cài đặt trên iPhone / iPad
                </h3>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  aria-label="Đóng hướng dẫn"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-stone-500 hover:bg-stone-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="mt-3 space-y-2.5 text-sm text-stone-600 dark:text-slate-300 list-decimal pl-5 leading-relaxed">
                <li>
                  Nhấn nút <strong>Chia sẻ (Share)</strong> ở thanh công cụ dưới cùng trình duyệt Safari.
                </li>
                <li>
                  Cuộn xuống và chọn <strong>Thêm vào Màn hình chính (Add to Home Screen)</strong>.
                </li>
                <li>
                  Nhấn <strong>Thêm</strong> để mở ứng dụng toàn màn hình và dùng mượt khi ngoại tuyến.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="mt-5 w-full min-h-[44px] rounded-xl text-sm font-medium text-white transition-opacity hover:opacity-90"
                style={{ backgroundColor: 'var(--brand-primary)' }}
              >
                Đã hiểu
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC<{ pendingCount: number }> = ({ pendingCount }) => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 lg:bottom-5 left-4 right-4 sm:right-auto z-40 flex items-center gap-2.5 rounded-xl border border-amber-300 dark:border-amber-700/60 bg-amber-50 dark:bg-amber-950/90 px-4 py-2.5 text-xs font-medium text-amber-900 dark:text-amber-200 shadow-sm"
    >
      <WifiOff className="w-4 h-4 shrink-0 text-amber-700 dark:text-amber-300" />
      <span>
        Đang ở chế độ ngoại tuyến — Dữ liệu lưu an toàn trên thiết bị
        {pendingCount > 0 ? ` · ${pendingCount} ghi nhận chờ phân tích AI` : ''}.
      </span>
    </div>
  );
};
