import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowRightLeft,
  Clock,
  Download,
  Eye,
  FileDown,
  KeyRound,
  Laptop,
  Lock,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type {
  ActiveSessionInfo,
  AppDatabaseState,
  AuditLogEntry,
  ClassHandoverPackage,
  SchoolYearArchiveRecord,
  TeacherAccount,
  WorkspaceMode,
} from '../types';
import {
  decryptJsonWithPassword,
  encryptJsonWithPassword,
  isEncryptedEnvelope,
  type EncryptedPayloadEnvelope,
} from '../lib/crypto';
import { exportSyncSnapshot, verifyAndParseSyncSnapshot } from '../lib/db';
import { buildClassHandoverPackage, verifyClassHandoverPackage } from '../lib/handover';
import {
  fetchActiveSessionsLan,
  fetchArchiveDetailLan,
  fetchAuditLogsLan,
  revokeOtherSessionsLan,
  revokeSessionLan,
} from '../lib/lanClient';
import { getAccessibleClasses, getRoleLabel } from '../lib/rbac';
import { formatDisplayDate, getStudentOverallAverage } from '../lib/grades';

// ============================================================================
// 1. AES-256-GCM Encrypted Backup Export / Import Panel (Solo & School)
// ============================================================================

interface EncryptedBackupPanelProps {
  isSolo: boolean;
  isAdmin: boolean;
  db: AppDatabaseState;
  currentUser: TeacherAccount;
  primaryColor: string;
  onReplaceDatabase: (nextState: AppDatabaseState) => void;
  onResetDemoData: () => Promise<void>;
  onCreateEmptySoloWorkspace?: () => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

export const EncryptedBackupPanel: React.FC<EncryptedBackupPanelProps> = ({
  isSolo,
  isAdmin,
  db,
  currentUser,
  primaryColor,
  onReplaceDatabase,
  onResetDemoData,
  onCreateEmptySoloWorkspace,
  onNotify,
}) => {
  const [encryptExport, setEncryptExport] = useState(true);
  const [exportPassword, setExportPassword] = useState('');
  const [exporting, setExporting] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingEnvelope, setPendingEnvelope] = useState<EncryptedPayloadEnvelope | null>(null);
  const [decryptPassword, setDecryptPassword] = useState('');
  const [decrypting, setDecrypting] = useState(false);
  const [confirmEmptySolo, setConfirmEmptySolo] = useState(false);

  const handleExport = async () => {
    if (encryptExport && exportPassword.trim().length < 4) {
      onNotify('warning', 'Vui lòng nhập mật khẩu mã hóa tệp sao lưu (tối thiểu 4 ký tự).');
      return;
    }
    setExporting(true);
    try {
      const snap = await exportSyncSnapshot(db, currentUser.fullName);
      const output = encryptExport
        ? await encryptJsonWithPassword(
            snap,
            exportPassword.trim(),
            'edupulse-encrypted-v1',
            currentUser.fullName,
            `${db.schoolConfig.schoolName} (${isSolo ? 'Sổ cá nhân' : 'Toàn trường'})`,
          )
        : snap;

      const blob = new Blob([JSON.stringify(output, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const suffix = encryptExport ? '_MaHoaAES256' : '';
      a.download = `SaoLuu_${isSolo ? 'CaNhan' : 'ToanTruong'}${suffix}_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setExportPassword('');
      onNotify(
        'success',
        encryptExport
          ? 'Đã xuất tệp sao lưu mã hóa AES-256-GCM bảo vệ bằng mật khẩu (an toàn khi chép USB).'
          : 'Đã xuất tệp sao lưu có chữ ký toàn vẹn SHA-256.',
      );
    } catch {
      onNotify('error', 'Không thể tạo tệp sao lưu lúc này.');
    } finally {
      setExporting(false);
    }
  };

  const handleSelectImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      if (file.size > 15 * 1024 * 1024) {
        throw new Error('Tệp sao lưu vượt quá giới hạn 15MB.');
      }
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      if (isEncryptedEnvelope(parsed)) {
        if (parsed.format !== 'edupulse-encrypted-v1') {
          throw new Error('Tệp này là gói bàn giao 1 lớp — hãy nhập ở mục "Bàn giao 1 lớp" bên dưới.');
        }
        setPendingEnvelope(parsed);
        setDecryptPassword('');
        onNotify('info', 'Tệp sao lưu được mã hóa AES-256. Vui lòng nhập mật khẩu để giải mã và khôi phục.');
        return;
      }
      const verified = await verifyAndParseSyncSnapshot(text);
      onReplaceDatabase(verified);
      onNotify('success', 'Đã xác thực toàn vẹn SHA-256 và khôi phục dữ liệu thành công!');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Tệp sao lưu không hợp lệ.');
    }
  };

  const handleDecryptAndRestore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingEnvelope || !decryptPassword.trim()) return;
    setDecrypting(true);
    try {
      const innerSnap = await decryptJsonWithPassword<unknown>(pendingEnvelope, decryptPassword.trim());
      const verified = await verifyAndParseSyncSnapshot(JSON.stringify(innerSnap));
      onReplaceDatabase(verified);
      setPendingEnvelope(null);
      setDecryptPassword('');
      onNotify('success', 'Đã giải mã AES-256-GCM, xác thực toàn vẹn và khôi phục dữ liệu thành công!');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Giải mã thất bại.');
    } finally {
      setDecrypting(false);
    }
  };

  return (
    <section className="grid lg:grid-cols-2 gap-6">
      <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="font-display text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <Lock className="w-4 h-4" style={{ color: primaryColor }} />
            <span>
              {isSolo
                ? 'Xuất tệp sao lưu sổ cá nhân (Mã hóa AES-256)'
                : 'Xuất tệp sao lưu USB / Dự phòng (Mã hóa AES-256)'}
            </span>
          </h2>
          <p className="text-xs text-stone-600 dark:text-slate-300 leading-relaxed mt-1">
            Bảo vệ danh sách học sinh và số điện thoại phụ huynh bằng mã hóa AES-256-GCM có mật khẩu — ngay cả khi rơi mất USB cũng không ai đọc được dữ liệu.
          </p>
        </div>

        <label className="flex items-center gap-2.5 text-xs font-medium text-stone-800 dark:text-slate-200 cursor-pointer">
          <input
            type="checkbox"
            checked={encryptExport}
            onChange={(e) => setEncryptExport(e.target.checked)}
            className="w-4 h-4 rounded accent-indigo-700"
          />
          <span>Mã hóa tệp sao lưu bằng mật khẩu riêng (AES-256-GCM — Khuyên dùng)</span>
        </label>

        {encryptExport && (
          <div>
            <input
              type="password"
              value={exportPassword}
              onChange={(e) => setExportPassword(e.target.value)}
              placeholder="Đặt mật khẩu bảo vệ tệp sao lưu (tối thiểu 4 ký tự)..."
              className="w-full min-h-[42px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 text-sm"
            />
          </div>
        )}

        <button
          type="button"
          disabled={exporting}
          onClick={() => void handleExport()}
          className="min-h-[44px] px-5 rounded-xl text-sm font-semibold text-white inline-flex items-center gap-2 whitespace-nowrap cursor-pointer disabled:opacity-60"
          style={{ backgroundColor: primaryColor }}
        >
          <Download className="w-4 h-4" />
          <span>{exporting ? 'Đang mã hóa...' : encryptExport ? 'Tải bản sao lưu mã hóa' : 'Tải bản sao lưu (.json)'}</span>
        </button>
      </div>

      <div className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="font-display text-base font-bold text-stone-900 dark:text-white">
            {isSolo ? 'Nạp tệp sao lưu / Làm mới sổ cá nhân' : 'Nạp tệp sao lưu lên máy chủ trường'}
          </h2>
          <p className="text-xs text-stone-600 dark:text-slate-300 leading-relaxed mt-1">
            {isSolo
              ? 'Hỗ trợ cả tệp mã hóa AES-256 và tệp .json SHA-256. Tự động nhận diện tệp mã hóa để nhập mật khẩu giải mã.'
              : isAdmin
                ? 'Chọn tệp sao lưu (.json thường hoặc đã mã hóa AES-256). Máy chủ tự động tạo 1 bản dự phòng an toàn trước khi khôi phục.'
                : 'Chỉ tài khoản Ban Giám Hiệu mới có quyền nạp đè cơ sở dữ liệu toàn trường.'}
          </p>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          onChange={handleSelectImportFile}
          className="hidden"
        />

        {pendingEnvelope && (
          <form
            onSubmit={handleDecryptAndRestore}
            className="rounded-xl border border-indigo-200 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/35 p-3.5 space-y-2.5"
          >
            <p className="text-xs font-semibold text-indigo-950 dark:text-indigo-200">
              Tệp sao lưu mã hóa AES-256 ({pendingEnvelope.label || formatDisplayDate(pendingEnvelope.exportedAt)})
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="password"
                autoFocus
                value={decryptPassword}
                onChange={(e) => setDecryptPassword(e.target.value)}
                placeholder="Nhập mật khẩu giải mã tệp..."
                className="flex-1 min-w-[180px] min-h-[38px] rounded-lg border border-indigo-200 dark:border-indigo-700 bg-white dark:bg-slate-950 px-3 text-xs"
              />
              <button
                type="submit"
                disabled={decrypting}
                className="min-h-[38px] px-3.5 rounded-lg text-xs font-semibold text-white whitespace-nowrap cursor-pointer disabled:opacity-60"
                style={{ backgroundColor: primaryColor }}
              >
                {decrypting ? 'Đang giải mã...' : 'Giải mã & Khôi phục'}
              </button>
              <button
                type="button"
                onClick={() => setPendingEnvelope(null)}
                className="min-h-[38px] px-2.5 rounded-lg border border-stone-200 dark:border-slate-700 text-xs cursor-pointer"
              >
                Hủy
              </button>
            </div>
          </form>
        )}

        {(isSolo || isAdmin) && (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[44px] px-5 rounded-xl border border-stone-200 dark:border-slate-700 text-sm font-semibold text-stone-900 dark:text-white hover:bg-stone-50 dark:hover:bg-slate-800 inline-flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>Chọn tệp sao lưu (.json)</span>
            </button>

            {isSolo && onCreateEmptySoloWorkspace && (
              confirmEmptySolo ? (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmEmptySolo(false);
                      void onCreateEmptySoloWorkspace();
                    }}
                    className="min-h-[40px] px-3.5 rounded-xl bg-amber-600 text-white text-xs font-semibold hover:bg-amber-700 whitespace-nowrap cursor-pointer"
                  >
                    Xác nhận xóa trắng sổ
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmEmptySolo(false)}
                    className="min-h-[40px] px-3 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
                  >
                    Hủy
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmEmptySolo(true)}
                  className="min-h-[44px] px-4 rounded-xl border border-amber-200 dark:border-amber-900/50 text-xs font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30 whitespace-nowrap cursor-pointer"
                >
                  Tạo sổ trống sạch
                </button>
              )
            )}

            <button
              type="button"
              onClick={() => void onResetDemoData()}
              className="min-h-[44px] px-4 rounded-xl border border-red-200 dark:border-red-900/50 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{isSolo ? 'Nạp lại 3 lớp mẫu' : 'Khôi phục dữ liệu mẫu'}</span>
            </button>
          </div>
        )}
      </div>
    </section>
  );
};

// ============================================================================
// 2. 1-Class Handover Panel (Solo <-> School LAN)
// ============================================================================

interface ClassHandoverPanelProps {
  workspaceMode: WorkspaceMode;
  db: AppDatabaseState;
  currentUser: TeacherAccount;
  primaryColor: string;
  onImportClassHandover: (pkg: ClassHandoverPackage) => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

export const ClassHandoverPanel: React.FC<ClassHandoverPanelProps> = ({
  workspaceMode,
  db,
  currentUser,
  primaryColor,
  onImportClassHandover,
  onNotify,
}) => {
  const isSolo = workspaceMode === 'solo';
  const accessibleClasses = useMemo(
    () => getAccessibleClasses(currentUser, db.classes),
    [currentUser, db.classes],
  );
  const [selectedClassId, setSelectedClassId] = useState(accessibleClasses[0]?.id || '');
  const [handoverPwd, setHandoverPwd] = useState('');
  const [exporting, setExporting] = useState(false);

  const importRef = useRef<HTMLInputElement | null>(null);
  const [pendingEncHandover, setPendingEncHandover] = useState<EncryptedPayloadEnvelope | null>(null);
  const [decryptPwd, setDecryptPwd] = useState('');
  const [importing, setImporting] = useState(false);

  const effectiveSelectedClassId = accessibleClasses.some((c) => c.id === selectedClassId)
    ? selectedClassId
    : accessibleClasses[0]?.id || '';

  const canImport = isSolo || currentUser.role === 'ADMIN_BGH' || currentUser.role === 'GVCN';

  const handleExportClass = async () => {
    const classId = effectiveSelectedClassId;
    if (!classId) {
      onNotify('warning', 'Chưa có lớp học nào để xuất bàn giao.');
      return;
    }
    setExporting(true);
    try {
      const pkg = await buildClassHandoverPackage(db, classId, currentUser.fullName, workspaceMode);
      const useEnc = handoverPwd.trim().length >= 4;
      const out = useEnc
        ? await encryptJsonWithPassword(
            pkg,
            handoverPwd.trim(),
            'edupulse-handover-enc-v1',
            currentUser.fullName,
            `Lớp ${pkg.classroom.name} (${pkg.students.length} HS)`,
          )
        : pkg;

      const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `BanGiao_Lop_${pkg.classroom.name}_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      setHandoverPwd('');
      onNotify(
        'success',
        `Đã xuất gói bàn giao riêng Lớp ${pkg.classroom.name} (${pkg.students.length} HS, ${pkg.grades.length} bảng điểm)${useEnc ? ' có mã hóa AES-256' : ''}.`,
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Không thể xuất gói bàn giao lớp.');
    } finally {
      setExporting(false);
    }
  };

  const handleSelectHandoverFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      if (isEncryptedEnvelope(parsed)) {
        if (parsed.format !== 'edupulse-handover-enc-v1') {
          throw new Error('Đây là tệp sao lưu toàn hệ thống, không phải gói bàn giao 1 lớp.');
        }
        setPendingEncHandover(parsed);
        setDecryptPwd('');
        onNotify('info', 'Gói bàn giao lớp có mã hóa mật khẩu. Vui lòng nhập mật khẩu để nhận lớp.');
        return;
      }
      const verified = await verifyClassHandoverPackage(parsed);
      setImporting(true);
      await onImportClassHandover(verified);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Không thể nhập gói bàn giao lớp.');
    } finally {
      setImporting(false);
    }
  };

  const handleDecryptHandover = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingEncHandover || !decryptPwd.trim()) return;
    setImporting(true);
    try {
      const inner = await decryptJsonWithPassword<unknown>(pendingEncHandover, decryptPwd.trim());
      const verified = await verifyClassHandoverPackage(inner);
      await onImportClassHandover(verified);
      setPendingEncHandover(null);
      setDecryptPwd('');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Mật khẩu giải mã không đúng.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
      <div>
        <h2 className="font-display text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
          <ArrowRightLeft className="w-4 h-4" style={{ color: primaryColor }} />
          <span>Bàn giao dữ liệu 1 lớp giữa Mô hình Cá nhân ↔ Toàn trường</span>
        </h2>
        <p className="text-xs text-stone-600 dark:text-slate-300 leading-relaxed mt-1">
          {isSolo
            ? 'Xuất riêng 1 lớp học (học sinh, bảng điểm, điểm danh, nhật ký) để nộp lên hệ thống Toàn trường cuối kỳ, trong khi các lớp riêng tư khác của bạn vẫn được giữ kín.'
            : 'Nhận gói bàn giao 1 lớp từ giáo viên dùng sổ Cá nhân (hoặc xuất riêng 1 lớp để giáo viên mang về làm việc độc lập) mà không ghi đè các lớp khác của trường.'}
        </p>
      </div>

      <div className="grid md:grid-cols-2 gap-4 pt-1">
        {/* Export 1 class */}
        <div className="rounded-xl border border-stone-200/80 dark:border-slate-800 bg-stone-50/50 dark:bg-slate-950/40 p-4 space-y-3">
          <p className="text-xs font-semibold text-stone-800 dark:text-slate-200">
            Xuất riêng 1 lớp học
          </p>
          <div className="grid sm:grid-cols-2 gap-2">
            <select
              value={effectiveSelectedClassId}
              onChange={(e) => setSelectedClassId(e.target.value)}
              className="min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-medium"
            >
              {accessibleClasses.map((c) => (
                <option key={c.id} value={c.id}>
                  Lớp {c.name} ({db.students.filter((s) => s.classId === c.id).length} HS)
                </option>
              ))}
            </select>
            <input
              type="password"
              value={handoverPwd}
              onChange={(e) => setHandoverPwd(e.target.value)}
              placeholder="Mật khẩu mã hóa (tùy chọn)"
              className="min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
            />
          </div>
          <button
            type="button"
            disabled={exporting || accessibleClasses.length === 0}
            onClick={() => void handleExportClass()}
            className="min-h-[40px] px-4 rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-stone-900 dark:text-white hover:bg-stone-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{exporting ? 'Đang đóng gói...' : 'Xuất gói bàn giao lớp'}</span>
          </button>
        </div>

        {/* Import 1 class */}
        <div className="rounded-xl border border-stone-200/80 dark:border-slate-800 bg-stone-50/50 dark:bg-slate-950/40 p-4 space-y-3">
          <p className="text-xs font-semibold text-stone-800 dark:text-slate-200">
            Nhập gói bàn giao 1 lớp (gộp an toàn, không ảnh hưởng lớp khác)
          </p>
          <input
            ref={importRef}
            type="file"
            accept=".json,application/json"
            onChange={handleSelectHandoverFile}
            className="hidden"
          />

          {pendingEncHandover ? (
            <form onSubmit={handleDecryptHandover} className="flex flex-wrap items-center gap-2">
              <input
                type="password"
                autoFocus
                value={decryptPwd}
                onChange={(e) => setDecryptPwd(e.target.value)}
                placeholder="Mật khẩu giải mã gói lớp..."
                className="flex-1 min-w-[160px] min-h-[38px] rounded-lg border border-indigo-200 dark:border-indigo-700 bg-white dark:bg-slate-950 px-3 text-xs"
              />
              <button
                type="submit"
                disabled={importing}
                className="min-h-[38px] px-3.5 rounded-lg text-xs font-semibold text-white cursor-pointer"
                style={{ backgroundColor: primaryColor }}
              >
                {importing ? 'Đang nhập...' : 'Giải mã & Nhận lớp'}
              </button>
              <button
                type="button"
                onClick={() => setPendingEncHandover(null)}
                className="min-h-[38px] px-2.5 rounded-lg border border-stone-200 dark:border-slate-700 text-xs cursor-pointer"
              >
                Hủy
              </button>
            </form>
          ) : canImport ? (
            <button
              type="button"
              disabled={importing}
              onClick={() => importRef.current?.click()}
              className="min-h-[40px] px-4 rounded-xl text-xs font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-60"
              style={{ backgroundColor: primaryColor }}
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{importing ? 'Đang nhập...' : 'Chọn tệp bàn giao lớp (.json)'}</span>
            </button>
          ) : (
            <p className="text-xs text-stone-500 dark:text-slate-400">
              Chỉ Ban Giám Hiệu hoặc GVCN của lớp mới được nhận bàn giao lớp vào hệ thống trường.
            </p>
          )}
        </div>
      </div>
    </section>
  );
};

// ============================================================================
// 3. School Year Archive & Batch Class Promotion Panel (School LAN BGH)
// ============================================================================

interface SchoolYearArchivePanelProps {
  db: AppDatabaseState;
  primaryColor: string;
  onArchiveAndPromote: (payload: {
    nextAcademicYear: string;
    note: string;
    resetYearData: boolean;
    promotionMap: Record<string, string>;
  }) => Promise<void>;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

export const SchoolYearArchivePanel: React.FC<SchoolYearArchivePanelProps> = ({
  db,
  primaryColor,
  onArchiveAndPromote,
  onNotify,
}) => {
  const [wizardOpen, setWizardOpen] = useState(false);
  const [nextYear, setNextYear] = useState('2027 – 2028');
  const [note, setNote] = useState('');
  const [resetYearData, setResetYearData] = useState(false);
  const [promotionMap, setPromotionMap] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const [viewingArchive, setViewingArchive] = useState<SchoolYearArchiveRecord | null>(null);
  const [loadingArchiveId, setLoadingArchiveId] = useState<string | null>(null);

  const archives = db.archives || [];

  const handleOpenArchive = async (id: string) => {
    setLoadingArchiveId(id);
    try {
      const detail = await fetchArchiveDetailLan(id);
      setViewingArchive(detail);
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Không thể tải hồ sơ năm học lưu trữ.');
    } finally {
      setLoadingArchiveId(null);
    }
  };

  const handleSubmitArchive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (resetYearData && nextYear.trim().length < 4) {
      onNotify('warning', 'Vui lòng nhập tên năm học mới (VD: 2027 – 2028).');
      return;
    }
    setSubmitting(true);
    try {
      await onArchiveAndPromote({
        nextAcademicYear: nextYear.trim(),
        note: note.trim(),
        resetYearData,
        promotionMap: resetYearData ? promotionMap : {},
      });
      setWizardOpen(false);
      setNote('');
      setResetYearData(false);
      setPromotionMap({});
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-display text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
            <Archive className="w-4 h-4" style={{ color: primaryColor }} />
            <span>Đóng sổ Năm học (Chỉ đọc) &amp; Lên lớp hàng loạt</span>
          </h2>
          <p className="text-xs text-stone-600 dark:text-slate-300 mt-1 max-w-2xl">
            Chốt lưu trữ toàn bộ năm học <strong>{db.schoolConfig.academicYear}</strong> vào kho lưu trữ chỉ đọc trong SQLite để tra cứu nhiều năm, đồng thời lên lớp hàng loạt cho học sinh sang năm học mới.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setWizardOpen((v) => !v)}
          className="min-h-[40px] px-4 rounded-xl text-xs sm:text-sm font-semibold text-white inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          style={{ backgroundColor: primaryColor }}
        >
          <Archive className="w-4 h-4" />
          <span>{wizardOpen ? 'Đóng bảng thiết lập' : 'Đóng sổ năm học hiện tại'}</span>
        </button>
      </div>

      {wizardOpen && (
        <form
          onSubmit={handleSubmitArchive}
          className="rounded-xl border border-stone-200 dark:border-slate-800 bg-stone-50/70 dark:bg-slate-950/50 p-4 space-y-4"
        >
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                Ghi chú chốt sổ năm học {db.schoolConfig.academicYear}
              </label>
              <input
                type="text"
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="VD: Tổng kết năm học chính thức, đã duyệt điểm..."
                className="w-full min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs"
              />
            </div>

            <div className="flex items-end">
              <label className="flex items-center gap-2.5 text-xs font-medium text-stone-800 dark:text-slate-200 cursor-pointer pb-2">
                <input
                  type="checkbox"
                  checked={resetYearData}
                  onChange={(e) => setResetYearData(e.target.checked)}
                  className="w-4 h-4 rounded accent-indigo-700"
                />
                <span>Khởi tạo Năm học mới &amp; Lên lớp hàng loạt ngay sau khi lưu trữ</span>
              </label>
            </div>
          </div>

          {resetYearData && (
            <div className="space-y-3 pt-2 border-t border-stone-200/80 dark:border-slate-800">
              <div className="max-w-xs">
                <label className="block text-xs font-medium text-stone-600 dark:text-slate-400 mb-1">
                  Tên Năm học mới *
                </label>
                <input
                  type="text"
                  required
                  value={nextYear}
                  onChange={(e) => setNextYear(e.target.value)}
                  placeholder="2027 – 2028"
                  className="w-full min-h-[40px] rounded-xl border border-stone-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 text-xs font-mono-num"
                />
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-stone-700 dark:text-slate-300">
                  Ánh xạ lên lớp hàng loạt cho học sinh đang học
                </p>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {db.classes.map((cls) => {
                    const count = db.students.filter(
                      (s) => s.classId === cls.id && s.status === 'active',
                    ).length;
                    return (
                      <div
                        key={cls.id}
                        className="rounded-lg border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-2.5 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="font-semibold text-stone-900 dark:text-white whitespace-nowrap">
                          {cls.name} ({count} HS)
                        </span>
                        <select
                          value={promotionMap[cls.id] || 'keep'}
                          onChange={(e) =>
                            setPromotionMap((prev) => ({ ...prev, [cls.id]: e.target.value }))
                          }
                          className="min-h-[32px] rounded-lg border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-950 px-2 text-xs"
                        >
                          <option value="keep">Giữ nguyên lớp</option>
                          {db.classes
                            .filter((target) => target.id !== cls.id)
                            .map((target) => (
                              <option key={target.id} value={target.id}>
                                Lên lớp {target.name}
                              </option>
                            ))}
                          <option value="graduated">Tốt nghiệp / Ra trường</option>
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setWizardOpen(false)}
              className="min-h-[38px] px-3.5 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-medium cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[38px] px-4 rounded-xl text-xs font-semibold text-white cursor-pointer disabled:opacity-60"
              style={{ backgroundColor: primaryColor }}
            >
              {submitting
                ? 'Đang đóng sổ...'
                : resetYearData
                  ? 'Lưu trữ & Chuyển năm học mới'
                  : 'Lưu trữ bản chụp năm học'}
            </button>
          </div>
        </form>
      )}

      {/* Existing read-only archives */}
      <div className="space-y-2">
        <h3 className="text-xs font-bold uppercase tracking-wider text-stone-500 dark:text-slate-400">
          Kho hồ sơ các năm học đã chốt ({archives.length})
        </h3>
        {archives.length === 0 ? (
          <p className="text-xs text-stone-500 dark:text-slate-400">
            Chưa có năm học nào được đóng sổ lưu trữ.
          </p>
        ) : (
          <div className="divide-y divide-stone-100 dark:divide-slate-800 rounded-xl border border-stone-200/80 dark:border-slate-800 overflow-hidden">
            {archives.map((arc) => (
              <div
                key={arc.id}
                className="px-4 py-3 bg-stone-50/40 dark:bg-slate-950/40 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
              >
                <div>
                  <p className="font-semibold text-stone-900 dark:text-white">
                    Năm học {arc.academicYear} · <span className="text-stone-500 font-normal">Chốt bởi {arc.archivedBy}</span>
                  </p>
                  <p className="text-stone-500 dark:text-slate-400 font-mono-num">
                    {formatDisplayDate(arc.archivedAt)} {arc.archivedAt.slice(11, 16)} · Lớp: {arc.classCount} · HS: {arc.studentCount} · Điểm: {arc.gradeCount} · Nhật ký: {arc.logCount}
                  </p>
                  {arc.note && <p className="text-stone-600 dark:text-slate-300 mt-0.5">{arc.note}</p>}
                </div>
                <button
                  type="button"
                  disabled={loadingArchiveId === arc.id}
                  onClick={() => void handleOpenArchive(arc.id)}
                  className="min-h-[34px] px-3 rounded-lg border border-stone-200 dark:border-slate-700 text-stone-700 dark:text-slate-200 font-medium hover:bg-stone-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer shrink-0"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>{loadingArchiveId === arc.id ? 'Đang mở...' : 'Tra cứu (chỉ đọc)'}</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Read-only archive viewer modal */}
      {viewingArchive && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setViewingArchive(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl max-h-[85vh] overflow-y-auto rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-display text-base font-bold text-stone-900 dark:text-white">
                  Hồ sơ lưu trữ Năm học {viewingArchive.academicYear} (Chỉ đọc)
                </h3>
                <p className="text-xs text-stone-500 dark:text-slate-400">
                  Chốt sổ ngày {formatDisplayDate(viewingArchive.archivedAt)} bởi {viewingArchive.archivedBy}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setViewingArchive(null)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg hover:bg-stone-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl border border-stone-200 dark:border-slate-800 p-3">
                <p className="text-stone-500">Tổng số lớp</p>
                <p className="text-lg font-mono-num font-bold text-stone-900 dark:text-white">
                  {viewingArchive.snapshot.classes.length}
                </p>
              </div>
              <div className="rounded-xl border border-stone-200 dark:border-slate-800 p-3">
                <p className="text-stone-500">Học sinh</p>
                <p className="text-lg font-mono-num font-bold text-stone-900 dark:text-white">
                  {viewingArchive.snapshot.students.length}
                </p>
              </div>
              <div className="rounded-xl border border-stone-200 dark:border-slate-800 p-3">
                <p className="text-stone-500">Bản ghi điểm</p>
                <p className="text-lg font-mono-num font-bold text-stone-900 dark:text-white">
                  {viewingArchive.snapshot.grades.length}
                </p>
              </div>
              <div className="rounded-xl border border-stone-200 dark:border-slate-800 p-3">
                <p className="text-stone-500">Nhật ký &amp; Điểm danh</p>
                <p className="text-lg font-mono-num font-bold text-stone-900 dark:text-white">
                  {viewingArchive.snapshot.dailyLogs.length + (viewingArchive.snapshot.attendance || []).length}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-stone-700 dark:text-slate-300">
                Tổng hợp theo từng lớp trong năm học {viewingArchive.academicYear}
              </p>
              <div className="overflow-x-auto rounded-xl border border-stone-200 dark:border-slate-800">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="bg-stone-50 dark:bg-slate-950 border-b border-stone-200 dark:border-slate-800 text-stone-500">
                      <th className="px-3.5 py-2.5">Lớp</th>
                      <th className="px-3.5 py-2.5">Sĩ số</th>
                      <th className="px-3.5 py-2.5">Số bảng điểm</th>
                      <th className="px-3.5 py-2.5">Điểm TB chung</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100 dark:divide-slate-800">
                    {viewingArchive.snapshot.classes.map((cls) => {
                      const clsStudents = viewingArchive.snapshot.students.filter(
                        (s) => s.classId === cls.id,
                      );
                      const clsGrades = viewingArchive.snapshot.grades.filter(
                        (g) => g.classId === cls.id && g.average !== null,
                      );
                      const stuAvgs = clsStudents
                        .map((s) =>
                          getStudentOverallAverage(
                            s.id,
                            clsGrades,
                            undefined,
                            viewingArchive.snapshot.subjects,
                          ),
                        )
                        .filter((v): v is number => v !== null);
                      const avg =
                        stuAvgs.length > 0
                          ? (
                              stuAvgs.reduce((sum, v) => sum + v, 0) / stuAvgs.length
                            ).toFixed(2)
                          : '—';
                      return (
                        <tr key={cls.id}>
                          <td className="px-3.5 py-2.5 font-semibold text-stone-900 dark:text-white">
                            Lớp {cls.name}
                          </td>
                          <td className="px-3.5 py-2.5 font-mono-num">{clsStudents.length}</td>
                          <td className="px-3.5 py-2.5 font-mono-num">{clsGrades.length}</td>
                          <td className="px-3.5 py-2.5 font-mono-num font-semibold">{avg}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

// ============================================================================
// 4. Security Settings: Idle Auto-Lock, Active Device Sessions & Immutable Audit Explorer
// ============================================================================

interface SecurityGovernanceSectionProps {
  isSolo: boolean;
  isAdmin: boolean;
  db: AppDatabaseState;
  primaryColor: string;
  idleLockMinutes: number;
  onChangeIdleLockMinutes: (mins: number) => void;
  onLockScreenNow: () => void;
  onNotify: (type: 'success' | 'error' | 'info' | 'warning', message: string) => void;
}

export const SecurityGovernanceSection: React.FC<SecurityGovernanceSectionProps> = ({
  isSolo,
  isAdmin,
  db,
  primaryColor,
  idleLockMinutes,
  onChangeIdleLockMinutes,
  onLockScreenNow,
  onNotify,
}) => {
  // Active sessions (School LAN)
  const [sessions, setSessions] = useState<ActiveSessionInfo[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);

  // Immutable Audit Explorer
  const [auditSearch, setAuditSearch] = useState('');
  const [auditActionFilter, setAuditActionFilter] = useState('ALL');
  const [serverAudits, setServerAudits] = useState<AuditLogEntry[] | null>(null);
  const [loadingAudits, setLoadingAudits] = useState(false);

  const loadSessions = useCallback(async () => {
    if (isSolo) return;
    setLoadingSessions(true);
    try {
      const list = await fetchActiveSessionsLan();
      setSessions(list);
    } catch {
      // non-fatal
    } finally {
      setLoadingSessions(false);
    }
  }, [isSolo]);

  const loadServerAudits = useCallback(async () => {
    if (isSolo) return;
    setLoadingAudits(true);
    try {
      const logs = await fetchAuditLogsLan({
        search: auditSearch.trim(),
        action: auditActionFilter,
        limit: 200,
      });
      setServerAudits(logs);
    } catch {
      // fall back to state audit logs
    } finally {
      setLoadingAudits(false);
    }
  }, [isSolo, auditSearch, auditActionFilter]);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    if (isSolo) return;
    const t = setTimeout(() => {
      void loadServerAudits();
    }, 200);
    return () => clearTimeout(t);
  }, [isSolo, loadServerAudits]);

  const displayedAudits = useMemo(() => {
    if (!isSolo && serverAudits !== null) return serverAudits;
    const base = db.auditLogs.slice().reverse();
    const q = auditSearch.trim().toLowerCase();
    return base.filter((log) => {
      if (auditActionFilter !== 'ALL' && log.action !== auditActionFilter) return false;
      if (!q) return true;
      return (
        log.action.toLowerCase().includes(q) ||
        log.target.toLowerCase().includes(q) ||
        log.detail.toLowerCase().includes(q) ||
        log.actorName.toLowerCase().includes(q)
      );
    });
  }, [isSolo, serverAudits, db.auditLogs, auditSearch, auditActionFilter]);

  const actionOptions = useMemo(() => {
    const set = new Set<string>();
    for (const l of isSolo ? db.auditLogs : serverAudits || db.auditLogs) {
      set.add(l.action);
    }
    return Array.from(set).sort();
  }, [isSolo, db.auditLogs, serverAudits]);

  const handleRevokeSession = async (sessionId: string) => {
    try {
      const updated = await revokeSessionLan(sessionId);
      setSessions(updated);
      onNotify('success', 'Đã thu hồi phiên đăng nhập trên thiết bị đó.');
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Không thể thu hồi phiên.');
    }
  };

  const handleRevokeOthers = async () => {
    try {
      const res = await revokeOtherSessionsLan();
      setSessions(res.sessions);
      onNotify(
        'success',
        res.revokedCount > 0
          ? `Đã đăng xuất an toàn ${res.revokedCount} thiết bị khác.`
          : 'Hiện không có thiết bị nào khác đang đăng nhập tài khoản của bạn.',
      );
    } catch (err) {
      onNotify('error', err instanceof Error ? err.message : 'Không thể thu hồi các phiên khác.');
    }
  };

  const handleExportAuditCsv = () => {
    const escapeCsv = (val: string) => `"${String(val || '').replace(/"/g, '""')}"`;
    const header = ['Thời gian', 'Người thực hiện', 'Vai trò', 'Hành động', 'Đối tượng', 'Chi tiết'];
    const rows = displayedAudits.map((l) => [
      `${formatDisplayDate(l.timestamp)} ${l.timestamp.slice(11, 19)}`,
      l.actorName,
      getRoleLabel(l.actorRole),
      l.action,
      l.target,
      l.detail,
    ]);
    const csv = '\uFEFF' + [header, ...rows].map((r) => r.map(escapeCsv).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `NhatKyKiemToan_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('success', `Đã xuất ${displayedAudits.length} dòng nhật ký kiểm toán (.csv).`);
  };

  return (
    <div className="space-y-6">
      {/* Row 1: Idle Auto-Lock + Active Device Sessions */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        <section className="lg:col-span-5 rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
          <div>
            <h3 className="font-display text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
              <Clock className="w-4 h-4" style={{ color: primaryColor }} />
              <span>Tự động khóa màn hình (Idle Auto-Lock)</span>
            </h3>
            <p className="text-xs text-stone-500 dark:text-slate-400 mt-0.5">
              Tự động che kín dữ liệu học sinh khi máy tính phòng giáo viên hoặc máy tính bảng không có thao tác.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            {[
              { mins: 5, label: '5 phút' },
              { mins: 10, label: '10 phút' },
              { mins: 15, label: '15 phút' },
              { mins: 30, label: '30 phút' },
              { mins: 0, label: 'Tắt' },
            ].map((opt) => (
              <button
                key={opt.mins}
                type="button"
                onClick={() => {
                  onChangeIdleLockMinutes(opt.mins);
                  onNotify(
                    'success',
                    opt.mins > 0
                      ? `Đã đặt tự động khóa màn hình sau ${opt.mins} phút không thao tác.`
                      : 'Đã tắt tự động khóa màn hình theo thời gian chờ.',
                  );
                }}
                className={`min-h-[36px] px-3 rounded-xl border text-xs font-semibold cursor-pointer ${
                  idleLockMinutes === opt.mins
                    ? 'border-stone-900 dark:border-white bg-stone-900 dark:bg-slate-100 text-white dark:text-slate-900'
                    : 'border-stone-200 dark:border-slate-700 text-stone-700 dark:text-slate-300 hover:bg-stone-50 dark:hover:bg-slate-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onLockScreenNow}
            className="min-h-[40px] px-4 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-semibold text-stone-800 dark:text-slate-100 hover:bg-stone-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>Khóa màn hình ngay lập tức</span>
          </button>
        </section>

        {!isSolo && (
          <section className="lg:col-span-7 rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-display text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
                  <Laptop className="w-4 h-4" style={{ color: primaryColor }} />
                  <span>
                    {isAdmin ? 'Phiên đăng nhập đang hoạt động toàn trường' : 'Thiết bị đang đăng nhập tài khoản của bạn'}
                  </span>
                </h3>
                <p className="text-xs text-stone-500 dark:text-slate-400">
                  Thu hồi ngay phiên làm việc nếu quên đăng xuất trên máy tính dùng chung
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void loadSessions()}
                  className="min-h-[34px] px-2.5 rounded-lg border border-stone-200 dark:border-slate-700 text-xs text-stone-600 dark:text-slate-300 hover:bg-stone-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingSessions ? 'animate-spin' : ''}`} />
                </button>
                <button
                  type="button"
                  onClick={() => void handleRevokeOthers()}
                  className="min-h-[34px] px-3 rounded-lg border border-red-200 dark:border-red-900/60 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 whitespace-nowrap cursor-pointer"
                >
                  Đăng xuất thiết bị khác
                </button>
              </div>
            </div>

            <div className="divide-y divide-stone-100 dark:divide-slate-800 rounded-xl border border-stone-200/80 dark:border-slate-800 max-h-56 overflow-y-auto">
              {sessions.length === 0 ? (
                <p className="px-4 py-3 text-xs text-stone-500">Không có phiên nào khác.</p>
              ) : (
                sessions.map((s) => (
                  <div
                    key={s.sessionId}
                    className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-stone-900 dark:text-white truncate">
                        {s.teacherName} · {s.deviceLabel}
                        {s.isCurrent && (
                          <span className="ml-1.5 text-emerald-700 dark:text-emerald-400 font-semibold">
                            (Thiết bị này)
                          </span>
                        )}
                      </p>
                      <p className="text-[11px] text-stone-500 dark:text-slate-400 font-mono-num">
                        IP: {s.ip} · Hoạt động: {s.lastSeenAt.slice(11, 16)} {formatDisplayDate(s.lastSeenAt)}
                      </p>
                    </div>
                    {!s.isCurrent && (
                      <button
                        type="button"
                        onClick={() => void handleRevokeSession(s.sessionId)}
                        className="min-h-[32px] px-2.5 rounded-lg border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-400 font-medium hover:bg-red-50 dark:hover:bg-red-950/30 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Thu hồi</span>
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>
        )}
      </div>

      {/* Row 2: Immutable Audit Log Explorer */}
      <section className="rounded-2xl border border-stone-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
        <div className="px-5 py-4 border-b border-stone-200/80 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-base font-bold text-stone-900 dark:text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4" style={{ color: primaryColor }} />
              <span>Nhật ký kiểm toán bất biến (Immutable Audit Log)</span>
            </h3>
            <p className="text-xs text-stone-500 dark:text-slate-400">
              {isSolo
                ? 'Ghi nhận tự động các thao tác trên sổ cá nhân của bạn'
                : 'Lưu chỉ-thêm (append-only) trong SQLite — không thể chỉnh sửa hay xóa vết sửa điểm, khóa sổ, phân quyền và đăng nhập'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-stone-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Tìm giáo viên, học sinh, hành động..."
                className="min-h-[36px] w-56 rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-950 pl-8 pr-3 text-xs"
              />
            </div>

            <select
              value={auditActionFilter}
              onChange={(e) => setAuditActionFilter(e.target.value)}
              className="min-h-[36px] rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-950 px-2.5 text-xs"
            >
              <option value="ALL">Tất cả hành động</option>
              {actionOptions.map((act) => (
                <option key={act} value={act}>
                  {act}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={handleExportAuditCsv}
              className="min-h-[36px] px-3 rounded-xl border border-stone-200 dark:border-slate-700 text-xs font-semibold text-stone-800 dark:text-slate-100 hover:bg-stone-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>Xuất CSV ({displayedAudits.length})</span>
            </button>
          </div>
        </div>

        <div className="divide-y divide-stone-100 dark:divide-slate-800 max-h-[420px] overflow-y-auto">
          {loadingAudits && displayedAudits.length === 0 ? (
            <p className="px-5 py-6 text-xs text-stone-500">Đang tải nhật ký kiểm toán...</p>
          ) : displayedAudits.length === 0 ? (
            <p className="px-5 py-6 text-xs text-stone-500">Không tìm thấy dòng nhật ký nào khớp bộ lọc.</p>
          ) : (
            displayedAudits.slice(0, 100).map((log) => (
              <div key={log.id} className="px-5 py-3 text-xs space-y-0.5 hover:bg-stone-50/40 dark:hover:bg-slate-800/30">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-stone-900 dark:text-white">
                    {log.action} · {log.target}
                  </span>
                  <span className="font-mono-num text-[11px] text-stone-400 shrink-0">
                    {formatDisplayDate(log.timestamp)} {log.timestamp.slice(11, 16)}
                  </span>
                </div>
                <p className="text-stone-600 dark:text-slate-300">{log.detail}</p>
                <p className="text-[11px] text-stone-400 flex items-center gap-1.5">
                  <KeyRound className="w-3 h-3 shrink-0" />
                  <span>
                    {log.actorName} ({getRoleLabel(log.actorRole)})
                  </span>
                </p>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
};
