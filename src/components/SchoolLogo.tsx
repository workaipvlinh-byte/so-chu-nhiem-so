import React from 'react';
import type { CrestStyle } from '../types';
import { isSafeImageDataUrl } from '../lib/crypto';

interface SchoolLogoProps {
  logoDataUrl: string | null;
  crestStyle: CrestStyle;
  primaryColor: string;
  schoolName: string;
  size?: 'sm' | 'md' | 'lg';
}

export const SchoolLogo: React.FC<SchoolLogoProps> = ({
  logoDataUrl,
  crestStyle,
  primaryColor,
  schoolName,
  size = 'md',
}) => {
  const dim =
    size === 'sm' ? 'h-8 w-8 rounded-lg' : size === 'lg' ? 'h-12 w-12 rounded-xl' : 'h-10 w-10 rounded-xl';

  if (logoDataUrl && isSafeImageDataUrl(logoDataUrl)) {
    return (
      <img
        src={logoDataUrl}
        alt={`Logo ${schoolName}`}
        referrerPolicy="no-referrer"
        className={`${dim} object-cover shrink-0 border border-stone-200 dark:border-slate-700 bg-white`}
      />
    );
  }

  return (
    <div
      className={`${dim} shrink-0 flex items-center justify-center text-white select-none`}
      style={{ backgroundColor: primaryColor || '#3730A3' }}
      aria-hidden="true"
    >
      {crestStyle === 'shield' ? (
        <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6l7-3z" />
          <path strokeLinecap="round" strokeLinejoin="round" d="M9.5 12l1.8 1.8L15 10" />
        </svg>
      ) : crestStyle === 'compass' ? (
        <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="9" />
          <polygon points="15.5,8.5 13.5,13.5 8.5,15.5 10.5,10.5" fill="currentColor" stroke="none" />
        </svg>
      ) : crestStyle === 'laurel' ? (
        <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M6 19c-2-3-2-8 1-12M18 19c2-3 2-8-1-12" />
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 6l1.4 2.9 3.1.4-2.3 2.2.6 3.1L12 13l-2.8 1.6.6-3.1-2.3-2.2 3.1-.4L12 6z" />
        </svg>
      ) : (
        <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 6.5A2.5 2.5 0 016.5 4H12v16H6.5A2.5 2.5 0 014 17.5v-11z" />
          <path strokeLinecap="round" strokeLinejoin="round" d="M20 6.5A2.5 2.5 0 0017.5 4H12v16h5.5a2.5 2.5 0 002.5-2.5v-11z" />
        </svg>
      )}
    </div>
  );
};
