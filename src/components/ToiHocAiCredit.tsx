import React from 'react';

interface ToiHocAiCreditProps {
  variant?: 'login' | 'sidebar' | 'about';
}

const ToiHocAiMark: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    aria-hidden="true"
    className={className}
  >
    <rect
      x="2"
      y="2"
      width="20"
      height="20"
      rx="5.5"
      stroke="currentColor"
      strokeWidth="1.75"
    />
    <path
      d="M7.5 16L10.8 8H13.2L16.5 16"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M9 13.2H15"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
    />
  </svg>
);

export const ToiHocAiCredit: React.FC<ToiHocAiCreditProps> = ({ variant = 'sidebar' }) => {
  if (variant === 'login') {
    return (
      <div className="pt-3 border-t border-stone-200/70 dark:border-slate-800/80 flex items-center justify-center">
        <a
          href="https://toihocai.com"
          target="_blank"
          rel="noopener noreferrer"
          className="group inline-flex items-center gap-2 text-[11px] text-stone-400 dark:text-slate-500 hover:text-stone-700 dark:hover:text-slate-300 transition-colors"
        >
          <ToiHocAiMark className="w-3.5 h-3.5 shrink-0 opacity-80 group-hover:opacity-100" />
          <span>
            Phát triển &amp; phát hành miễn phí bởi{' '}
            <strong className="font-semibold text-stone-600 dark:text-slate-300 group-hover:text-indigo-700 dark:group-hover:text-indigo-400 transition-colors">
              toihocai.com
            </strong>
          </span>
        </a>
      </div>
    );
  }

  if (variant === 'about') {
    return (
      <footer className="rounded-2xl border border-stone-200/80 dark:border-slate-800/80 bg-stone-50/60 dark:bg-slate-900/50 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-stone-500 dark:text-slate-400">
        <div className="flex items-center gap-2.5">
          <ToiHocAiMark className="w-4 h-4 shrink-0 text-stone-500 dark:text-slate-400" />
          <span>
            <strong className="font-semibold text-stone-700 dark:text-slate-200">
              Sổ Chủ Nhiệm Số
            </strong>{' '}
            — Phát triển &amp; phát hành miễn phí vì cộng đồng giáo dục bởi{' '}
            <a
              href="https://toihocai.com"
              target="_blank"
              rel="noopener noreferrer"
              className="font-semibold text-stone-800 dark:text-slate-100 hover:text-indigo-700 dark:hover:text-indigo-400 underline decoration-stone-300 dark:decoration-slate-700 underline-offset-2 transition-colors"
            >
              toihocai.com
            </a>
          </span>
        </div>
        <span className="text-[11px] text-stone-400 dark:text-slate-500 shrink-0">
          Chạy cục bộ tại trường · Không thu phí
        </span>
      </footer>
    );
  }

  return (
    <div className="pt-2 border-t border-stone-200/70 dark:border-slate-800/80">
      <a
        href="https://toihocai.com"
        target="_blank"
        rel="noopener noreferrer"
        className="group flex items-center gap-1.5 text-[11px] text-stone-400 dark:text-slate-500 hover:text-stone-700 dark:hover:text-slate-300 transition-colors"
      >
        <ToiHocAiMark className="w-3.5 h-3.5 shrink-0 opacity-75 group-hover:opacity-100" />
        <span className="truncate">
          Miễn phí bởi{' '}
          <strong className="font-semibold text-stone-500 dark:text-slate-400 group-hover:text-indigo-700 dark:group-hover:text-indigo-400 transition-colors">
            toihocai.com
          </strong>
        </span>
      </a>
    </div>
  );
};
