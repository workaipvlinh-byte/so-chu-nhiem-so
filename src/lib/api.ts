import type { LogSentiment, ParentMessageTone } from '../types';
import { getAuthToken } from './lanClient';
import {
  classifyDailyLogLocally,
  draftParentMeetingSummaryLocally,
  draftParentMessageLocally,
} from '../../server/localPedagogy';

export interface ClassifyLogResponse {
  sentiment: LogSentiment;
  urgentAction: boolean;
  urgencyReason: string;
  category: string;
  suggestedAction: string;
}

export interface DraftParentMessageResponse {
  subject: string;
  message: string;
  highlights: string[];
}

export interface ParsedBatchLogItem {
  studentId: string;
  studentName: string;
  content: string;
  sentiment: LogSentiment;
  urgentAction: boolean;
  urgencyReason: string;
  category: string;
  suggestedAction: string;
}

export interface ScannedGradeEntry {
  studentId: string;
  studentName: string;
  scores: { criterionId: string; score: number }[];
}

export interface BatchParentMessageDraft {
  studentId: string;
  subject: string;
  message: string;
}

export interface ParentMeetingBriefing {
  title: string;
  openingRemark: string;
  academicHighlights: string[];
  conductHighlights: string[];
  challengesAndSolutions: string[];
  upcomingGoals: string[];
  closingMessage: string;
}

async function postJson<T>(url: string, body: unknown, offlineMsg: string): Promise<T> {
  if (!navigator.onLine) {
    throw new Error(offlineMsg);
  }
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  const token = getAuthToken();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Dịch vụ tạm thời không phản hồi.');
  }
  return data as T;
}

export async function classifyDailyLogAI(payload: {
  content: string;
  studentName: string;
  className: string;
  subjectName: string;
}): Promise<ClassifyLogResponse> {
  return postJson<ClassifyLogResponse>('/api/ai/classify-log', payload, 'OFFLINE');
}

export async function classifyDailyLogLocal(payload: {
  content: string;
}): Promise<ClassifyLogResponse> {
  try {
    return await postJson<ClassifyLogResponse>(
      '/api/local/classify-log',
      payload,
      'OFFLINE_LOCAL',
    );
  } catch {
    return classifyDailyLogLocally(payload.content);
  }
}

export async function parseBatchDailyLogsAI(payload: {
  content: string;
  className: string;
  subjectName: string;
  students: { id: string; fullName: string }[];
}): Promise<{ items: ParsedBatchLogItem[] }> {
  return postJson<{ items: ParsedBatchLogItem[] }>(
    '/api/ai/parse-batch-logs',
    payload,
    'Cần kết nối Internet để AI tách nhiều học sinh.',
  );
}

export async function scanGradeSheetPhotoAI(payload: {
  imageBase64: string;
  mimeType: string;
  subjectName: string;
  students: { id: string; code: string; fullName: string }[];
  criteria: { id: string; name: string; maxScore: number }[];
}): Promise<{ summary: string; entries: ScannedGradeEntry[] }> {
  return postJson<{ summary: string; entries: ScannedGradeEntry[] }>(
    '/api/ai/scan-grade-sheet',
    payload,
    'Cần kết nối Internet để AI đọc ảnh bảng điểm.',
  );
}

export async function draftParentMessageAI(payload: {
  studentName: string;
  className: string;
  parentName: string;
  schoolName: string;
  teacherName: string;
  periodLabel: string;
  tone: ParentMessageTone;
  averageScore: string;
  subjectSummary: string;
  positiveLogs: string[];
  negativeLogs: string[];
  customNote: string;
}): Promise<DraftParentMessageResponse> {
  return postJson<DraftParentMessageResponse>(
    '/api/ai/draft-parent-message',
    payload,
    'Không có kết nối Internet. Bạn có thể bấm "Mẫu nội bộ LAN" để soạn ngay không cần Internet.',
  );
}

export async function draftParentMessageLocal(payload: {
  studentName: string;
  className: string;
  parentName: string;
  schoolName: string;
  teacherName: string;
  periodLabel: string;
  tone: ParentMessageTone;
  averageScore: string;
  subjectSummary: string;
  positiveLogs: string[];
  negativeLogs: string[];
  customNote: string;
}): Promise<DraftParentMessageResponse> {
  try {
    return await postJson<DraftParentMessageResponse>(
      '/api/local/draft-parent-message',
      payload,
      'OFFLINE_LOCAL',
    );
  } catch {
    return draftParentMessageLocally(payload);
  }
}

export async function draftBatchParentMessagesAI(payload: {
  className: string;
  schoolName: string;
  teacherName: string;
  periodLabel: string;
  students: {
    studentId: string;
    studentName: string;
    parentName: string;
    tone: ParentMessageTone;
    averageScore: string;
    attendanceSummary: string;
    positiveSummary: string;
    negativeSummary: string;
  }[];
}): Promise<{ messages: BatchParentMessageDraft[] }> {
  return postJson<{ messages: BatchParentMessageDraft[] }>(
    '/api/ai/draft-batch-parent-messages',
    payload,
    'Cần kết nối Internet để AI soạn tin nhắn hàng loạt.',
  );
}

export async function draftParentMeetingSummaryAI(payload: {
  className: string;
  schoolName: string;
  academicYear: string;
  teacherName: string;
  periodLabel: string;
  statsSummary: string;
  topStudents: string;
  attentionAreas: string;
}): Promise<ParentMeetingBriefing> {
  return postJson<ParentMeetingBriefing>(
    '/api/ai/draft-meeting-summary',
    payload,
    'Không có Internet. Bạn có thể bấm "Kịch bản nội bộ LAN" để tạo ngay không cần Internet.',
  );
}

export async function draftParentMeetingSummaryLocal(payload: {
  className: string;
  schoolName: string;
  academicYear: string;
  teacherName: string;
  periodLabel: string;
  statsSummary: string;
  topStudents: string;
  attentionAreas: string;
}): Promise<ParentMeetingBriefing> {
  try {
    return await postJson<ParentMeetingBriefing>(
      '/api/local/draft-meeting-summary',
      payload,
      'OFFLINE_LOCAL',
    );
  } catch {
    return draftParentMeetingSummaryLocally(payload);
  }
}
