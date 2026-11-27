import type { LogSentiment, WorkspaceMode } from '../types';
import { generateId } from './crypto';

export interface QuickLogPreset {
  id: string;
  label: string;
  template: string; // Uses {name} placeholder for active student name
  sentiment: LogSentiment;
  urgentAction?: boolean;
  category: string;
}

export interface ClassSeatingConfig {
  cols: number; // Number of seats per row (e.g. 6 or 8)
  rows: number; // Number of rows (e.g. 5 or 6)
  seatMap: Record<string, string>; // "r-c" -> studentId
  calledHistory: string[]; // studentIds recently picked in random call
}

export interface TimetableSlot {
  id: string;
  dayOfWeek: number; // 2=Thứ 2 .. 7=Thứ 7
  period: number; // 1..5 (Sáng) or 6..9 (Chiều)
  classId: string;
  subjectName: string;
  note?: string;
}

export interface TeacherReminder {
  id: string;
  text: string;
  done: boolean;
  dueLabel?: string;
  createdAt: string;
}

export interface TeacherWorkspacePrefs {
  quickPresets: QuickLogPreset[];
  seatingByClass: Record<string, ClassSeatingConfig>;
  timetable: TimetableSlot[];
  reminders: TeacherReminder[];
  reportComments: Record<string, string>; // key: `${studentId}__${term}`
  lastClassId: string;
}

export const DEFAULT_QUICK_PRESETS: QuickLogPreset[] = [
  {
    id: 'pre_pos_1',
    label: '+ Phát biểu tích cực',
    template: 'Em {name} tích cực giơ tay phát biểu xây dựng bài, nắm chắc kiến thức.',
    sentiment: 'positive',
    category: 'Tinh thần học tập',
  },
  {
    id: 'pre_pos_2',
    label: '+ Hoàn thành tốt BTVN',
    template: 'Em {name} hoàn thành đầy đủ, trình bày bài tập về nhà cẩn thận và chính xác.',
    sentiment: 'positive',
    category: 'Bài tập về nhà',
  },
  {
    id: 'pre_pos_3',
    label: '+ Hỗ trợ bạn học tốt',
    template: 'Em {name} nhiệt tình hướng dẫn, hỗ trợ bạn cùng bàn hoàn thành nhiệm vụ học tập.',
    sentiment: 'positive',
    category: 'Nề nếp & Hợp tác',
  },
  {
    id: 'pre_neg_1',
    label: '- Nói chuyện riêng',
    template: 'Em {name} còn nói chuyện riêng trong giờ học, cần tập trung nghe giảng hơn.',
    sentiment: 'negative',
    category: 'Nề nếp lớp học',
  },
  {
    id: 'pre_neg_2',
    label: '- Quên vở / Chưa làm BTVN',
    template: 'Em {name} chưa hoàn thành bài tập về nhà / quên mang sách vở, cần rèn thói quen chuẩn bị bài.',
    sentiment: 'negative',
    category: 'Bài tập về nhà',
  },
  {
    id: 'pre_neg_3',
    label: '- Mất tập trung / Mệt mỏi',
    template: 'Em {name} có dấu hiệu mệt mỏi, mất tập trung trong tiết học, cần hỏi thăm và trao đổi gia đình.',
    sentiment: 'negative',
    urgentAction: true,
    category: 'Tâm lý & Sức khỏe',
  },
];

export const PERIOD_TIME_WINDOWS: { period: number; label: string; startMin: number; endMin: number }[] = [
  { period: 1, label: 'Tiết 1 (07:15 – 08:00)', startMin: 7 * 60 + 15, endMin: 8 * 60 },
  { period: 2, label: 'Tiết 2 (08:05 – 08:50)', startMin: 8 * 60 + 5, endMin: 8 * 60 + 50 },
  { period: 3, label: 'Tiết 3 (09:05 – 09:50)', startMin: 9 * 60 + 5, endMin: 9 * 60 + 50 },
  { period: 4, label: 'Tiết 4 (09:55 – 10:40)', startMin: 9 * 60 + 55, endMin: 10 * 60 + 40 },
  { period: 5, label: 'Tiết 5 (10:45 – 11:30)', startMin: 10 * 60 + 45, endMin: 11 * 60 + 30 },
  { period: 6, label: 'Tiết 6 (13:30 – 14:15)', startMin: 13 * 60 + 30, endMin: 14 * 60 + 15 },
  { period: 7, label: 'Tiết 7 (14:20 – 15:05)', startMin: 14 * 60 + 20, endMin: 15 * 60 + 5 },
  { period: 8, label: 'Tiết 8 (15:20 – 16:05)', startMin: 15 * 60 + 20, endMin: 16 * 60 + 5 },
];

export const DAY_OF_WEEK_LABELS: Record<number, string> = {
  2: 'Thứ 2',
  3: 'Thứ 3',
  4: 'Thứ 4',
  5: 'Thứ 5',
  6: 'Thứ 6',
  7: 'Thứ 7',
};

function storageKey(mode: WorkspaceMode, teacherId: string): string {
  return `edupulse_teacher_prefs_v1_${mode}_${teacherId}`;
}

export function createDefaultPrefs(): TeacherWorkspacePrefs {
  return {
    quickPresets: DEFAULT_QUICK_PRESETS,
    seatingByClass: {},
    timetable: [],
    reminders: [],
    reportComments: {},
    lastClassId: '',
  };
}

export function loadTeacherPrefs(mode: WorkspaceMode, teacherId: string): TeacherWorkspacePrefs {
  if (!teacherId) return createDefaultPrefs();
  try {
    const raw = window.localStorage.getItem(storageKey(mode, teacherId));
    if (!raw) return createDefaultPrefs();
    const parsed = JSON.parse(raw) as Partial<TeacherWorkspacePrefs>;
    return {
      quickPresets:
        Array.isArray(parsed.quickPresets) && parsed.quickPresets.length > 0
          ? parsed.quickPresets
          : DEFAULT_QUICK_PRESETS,
      seatingByClass:
        parsed.seatingByClass && typeof parsed.seatingByClass === 'object'
          ? parsed.seatingByClass
          : {},
      timetable: Array.isArray(parsed.timetable) ? parsed.timetable : [],
      reminders: Array.isArray(parsed.reminders) ? parsed.reminders : [],
      reportComments:
        parsed.reportComments && typeof parsed.reportComments === 'object'
          ? parsed.reportComments
          : {},
      lastClassId: typeof parsed.lastClassId === 'string' ? parsed.lastClassId : '',
    };
  } catch {
    return createDefaultPrefs();
  }
}

export function saveTeacherPrefs(
  mode: WorkspaceMode,
  teacherId: string,
  prefs: TeacherWorkspacePrefs,
): void {
  if (!teacherId) return;
  try {
    window.localStorage.setItem(storageKey(mode, teacherId), JSON.stringify(prefs));
  } catch {
    // ignore quota errors
  }
}

export function createQuickPreset(
  label: string,
  template: string,
  sentiment: LogSentiment,
  category = 'Ghi nhận nhanh',
): QuickLogPreset {
  return {
    id: generateId('pre'),
    label: label.trim().slice(0, 48),
    template: template.trim().slice(0, 220),
    sentiment,
    category,
  };
}

export function createReminder(text: string, dueLabel?: string): TeacherReminder {
  return {
    id: generateId('rem'),
    text: text.trim().slice(0, 180),
    done: false,
    dueLabel: dueLabel?.trim().slice(0, 40) || undefined,
    createdAt: new Date().toISOString(),
  };
}

/**
 * Strip Vietnamese diacritics for fast, forgiving student search ("ha linh" matches "Nguyễn Hà Linh").
 */
export function normalizeVietnamese(input: string): string {
  return input
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .trim();
}

/**
 * Detect current or next scheduled timetable slot for today.
 */
export function getActiveOrNextTimetableSlot(
  slots: TimetableSlot[],
  now = new Date(),
): { slot: TimetableSlot; status: 'now' | 'next' } | null {
  if (!slots || slots.length === 0) return null;
  const jsDay = now.getDay(); // 0=Sun, 1=Mon..6=Sat
  const vnDay = jsDay === 0 ? 8 : jsDay + 1; // 2=Thứ 2..7=Thứ 7
  const todaySlots = slots
    .filter((s) => s.dayOfWeek === vnDay)
    .sort((a, b) => a.period - b.period);

  if (todaySlots.length === 0) return null;

  const nowMin = now.getHours() * 60 + now.getMinutes();

  for (const slot of todaySlots) {
    const win = PERIOD_TIME_WINDOWS.find((w) => w.period === slot.period);
    if (!win) continue;
    if (nowMin >= win.startMin - 10 && nowMin <= win.endMin + 5) {
      return { slot, status: 'now' };
    }
  }

  for (const slot of todaySlots) {
    const win = PERIOD_TIME_WINDOWS.find((w) => w.period === slot.period);
    if (!win) continue;
    if (nowMin < win.startMin) {
      return { slot, status: 'next' };
    }
  }

  return null;
}

/**
 * Find students whose birthday falls within the next `daysAhead` days (inclusive of today).
 */
export function getUpcomingBirthdays<T extends { id: string; dob: string }>(
  students: T[],
  daysAhead = 7,
  now = new Date(),
): { student: T; daysUntil: number; displayDate: string }[] {
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const results: { student: T; daysUntil: number; displayDate: string }[] = [];

  for (const student of students) {
    if (!student.dob) continue;
    const parts = student.dob.split('-').map(Number);
    if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) continue;
    const [, month, day] = parts;
    if (month < 1 || month > 12 || day < 1 || day > 31) continue;

    let nextBday = new Date(now.getFullYear(), month - 1, day);
    if (nextBday < todayStart) {
      nextBday = new Date(now.getFullYear() + 1, month - 1, day);
    }
    const diffDays = Math.round((nextBday.getTime() - todayStart.getTime()) / (1000 * 60 * 60 * 24));
    if (diffDays >= 0 && diffDays <= daysAhead) {
      results.push({
        student,
        daysUntil: diffDays,
        displayDate: `${String(day).padStart(2, '0')}/${String(month).padStart(2, '0')}`,
      });
    }
  }

  return results.sort((a, b) => a.daysUntil - b.daysUntil);
}
