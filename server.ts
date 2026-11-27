import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import https from 'https';
import os from 'os';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { GoogleGenAI, Type } from '@google/genai';
import { LocalSchoolStore, type MutationRequest } from './server/schoolStore.ts';
import {
  classifyDailyLogLocally,
  draftParentMeetingSummaryLocally,
  draftParentMessageLocally,
} from './server/localPedagogy.ts';
import type { ParentMessageTone, TeacherAccount } from './src/types/index.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
// Dev mode (Vite) serves every file in the app folder, including ./data: never expose it to the LAN.
const HOST = process.env.HOST || (IS_PRODUCTION ? '0.0.0.0' : '127.0.0.1');
const MODEL_NAME = 'gemini-4-hydrogen';

const schoolStore = new LocalSchoolStore();

function getGenAIClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('MISSING_GEMINI_API_KEY');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sanitizeText(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, maxLen);
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== 'string') return null;
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length >= 16 ? token : null;
}

// Real socket address only: X-Forwarded-For is client-controlled on a plain LAN server
function clientIpOf(req: Request): string {
  return (req.socket.remoteAddress || 'LAN nội bộ').replace(/^::ffff:/, '');
}

function isLoopback(req: Request): boolean {
  const ip = clientIpOf(req);
  return ip === '127.0.0.1' || ip === '::1';
}

function requireAuth(req: Request, res: Response): TeacherAccount | null {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn. Vui lòng đăng nhập lại.' });
    return null;
  }
  const user = schoolStore.authenticateToken(token);
  if (!user) {
    res.status(401).json({ error: 'Phiên đăng nhập đã hết hạn hoặc tài khoản bị khóa.' });
    return null;
  }
  return user;
}

// Accepts either an authenticated School LAN teacher token OR an isolated Solo AI helper token.
// NEVER used on school database/sync/backup routes.
// paid=true (Gemini): solo tokens are only accepted when they were issued to the server machine itself,
// so an anonymous device on the Wi-Fi cannot spend the school's API key.
function requireAiOrLocalAuth(req: Request, res: Response, paid = false): boolean {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Phiên làm việc chưa được xác thực.' });
    return false;
  }
  if (schoolStore.authenticateToken(token) || schoolStore.isValidSoloAiToken(token, paid)) {
    return true;
  }
  if (paid && schoolStore.isValidSoloAiToken(token)) {
    res.status(403).json({
      error: 'AI trực tuyến ở chế độ cá nhân chỉ dùng được trên chính máy chạy ứng dụng. Bạn vẫn dùng được chế độ soạn nội bộ.',
      code: 'AI_SOLO_REMOTE_DENIED',
    });
    return false;
  }
  res.status(401).json({ error: 'Phiên làm việc đã hết hạn. Vui lòng mở lại sổ hoặc đăng nhập lại.' });
  return false;
}

function handleGeminiError(res: Response, err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  if (message === 'MISSING_GEMINI_API_KEY') {
    return res.status(503).json({
      error: 'Máy chủ chưa cấu hình GEMINI_API_KEY. Bạn vẫn có thể dùng chế độ Phân tích/Soạn mẫu nội bộ (không cần Internet).',
      code: 'MISSING_API_KEY',
    });
  }
  if (message.includes('429') || message.includes('RESOURCE_EXHAUSTED')) {
    return res.status(429).json({
      error: 'Hệ thống AI tạm vượt giới hạn lượt gọi. Vui lòng thử lại sau hoặc dùng chế độ nội bộ LAN.',
      code: 'RATE_LIMITED',
    });
  }
  if (message.includes('403') || message.includes('PERMISSION_DENIED') || message.includes('API_KEY_INVALID')) {
    return res.status(401).json({
      error: 'Khóa Gemini API không hợp lệ. Bạn có thể dùng chế độ nội bộ (không cần Internet) hoặc kiểm tra khóa API.',
      code: 'INVALID_API_KEY',
    });
  }
  console.error('[AI Route Error]', message);
  return res.status(502).json({
    error: 'Không kết nối được dịch vụ AI qua Internet lúc này. Bạn có thể dùng chế độ nội bộ LAN không cần Internet.',
    code: 'AI_UPSTREAM_ERROR',
  });
}

async function createServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req: Request, res: Response, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
    next();
  });
  app.use('/api', (_req: Request, res: Response, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use(express.json({ limit: '8mb' }));

  // =========================================================================
  // LOCAL SCHOOL LAN SERVER: BOOTSTRAP, AUTH, STATE SYNC, SSE & BACKUPS
  // =========================================================================

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      lanMode: true,
      revision: schoolStore.getRevision(),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/bootstrap', (_req: Request, res: Response) => {
    res.json(schoolStore.getPublicBootstrap());
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const username = sanitizeText(req.body?.username, 60);
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!username || !password) {
      return res.status(400).json({ error: 'Vui lòng nhập đầy đủ tên đăng nhập và mật khẩu.' });
    }
    const clientIp = clientIpOf(req);
    const userAgent = typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '';
    const result = schoolStore.login(username, password, { userAgent, ip: clientIp });
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json({
      token: result.token,
      user: result.user,
      state: result.state,
      revision: result.revision,
      dbStats: schoolStore.getDbStats(),
    });
  });

  app.post('/api/auth/register', (req: Request, res: Response) => {
    const result = schoolStore.registerTeacher({
      fullName: sanitizeText(req.body?.fullName, 120),
      username: sanitizeText(req.body?.username, 40),
      password: typeof req.body?.password === 'string' ? req.body.password : '',
      role: sanitizeText(req.body?.role, 20),
      classId: sanitizeText(req.body?.classId, 60),
      subjectId: sanitizeText(req.body?.subjectId, 60),
      phone: sanitizeText(req.body?.phone, 20),
      email: sanitizeText(req.body?.email, 100),
      inviteCode: sanitizeText(req.body?.inviteCode, 30),
      clientIp: clientIpOf(req),
    });
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.status(201).json(result);
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const token = extractBearerToken(req);
    if (token) {
      schoolStore.revokeSession(token);
    }
    return res.json({ ok: true });
  });

  // Verify current teacher password when unlocking the idle lock screen
  app.post('/api/auth/verify-unlock', (req: Request, res: Response) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const password = typeof req.body?.password === 'string' ? req.body.password : '';
    if (!password) {
      return res.status(400).json({ error: 'Vui lòng nhập mật khẩu để mở khóa màn hình.' });
    }
    const ok = schoolStore.verifyOwnPassword(actor, password);
    if (!ok) {
      return res.status(401).json({ error: 'Mật khẩu mở khóa chưa chính xác.' });
    }
    return res.json({ ok: true });
  });

  // Ephemeral scoped token for Solo Teacher mode (grants stateless AI/local helpers only; zero access to school DB)
  app.post('/api/auth/solo-session', (req: Request, res: Response) => {
    const token = schoolStore.createSoloAiSession(isLoopback(req));
    return res.json({ token, scope: 'solo_helpers_only' });
  });

  app.post('/api/auth/change-password', (req: Request, res: Response) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const oldPassword = typeof req.body?.oldPassword === 'string' ? req.body.oldPassword : '';
    const newPassword = typeof req.body?.newPassword === 'string' ? req.body.newPassword : '';
    const result = schoolStore.changeOwnPassword(actor, oldPassword, newPassword);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json({ ok: true });
  });

  app.get('/api/state', (req: Request, res: Response) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    return res.json({
      user: schoolStore.sanitizeTeacher(actor),
      state: schoolStore.getSanitizedState(actor),
      revision: schoolStore.getRevision(),
      backups: actor.role === 'ADMIN_BGH' ? schoolStore.listBackups() : [],
      dbStats: schoolStore.getDbStats(),
    });
  });

  app.get('/api/db-info', (req: Request, res: Response) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    return res.json({ dbStats: schoolStore.getDbStats() });
  });

  app.get('/api/audit-logs', (req: Request, res: Response) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const search = sanitizeText(req.query?.search, 120);
    const action = sanitizeText(req.query?.action, 80);
    const limit = Number(req.query?.limit) || 150;
    const logs = schoolStore.queryAuditLogs(actor, { search, action, limit });
    return res.json({ logs });
  });

  app.get('/api/archives', (req: Request, res: Response) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    return res.json({ archives: schoolStore.listArchives() });
  });

  app.get('/api/archives/:id', (req: Request, res: Response) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const id = sanitizeText(req.params.id, 80);
    const detail = schoolStore.getArchiveDetail(actor, id);
    if (!detail) {
      return res.status(404).json({ error: 'Không tìm thấy hồ sơ lưu trữ năm học này.' });
    }
    return res.json({ archive: detail });
  });

  app.get('/api/sessions', (req: Request, res: Response) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const token = extractBearerToken(req) || '';
    return res.json({ sessions: schoolStore.listActiveSessions(actor, token) });
  });

  app.delete('/api/sessions/:sessionId', (req: Request, res: Response) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const sessionId = sanitizeText(req.params.sessionId, 80);
    const result = schoolStore.revokeSessionById(actor, sessionId);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    const token = extractBearerToken(req) || '';
    return res.json({ ok: true, sessions: schoolStore.listActiveSessions(actor, token) });
  });

  app.post('/api/sessions/revoke-others', (req: Request, res: Response) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const token = extractBearerToken(req) || '';
    const count = schoolStore.revokeOtherSessions(actor, token);
    return res.json({ ok: true, revokedCount: count, sessions: schoolStore.listActiveSessions(actor, token) });
  });

  app.post('/api/sync/mutate', (req: Request, res: Response) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const mutation = req.body as MutationRequest;
    if (!mutation || typeof mutation.type !== 'string') {
      return res.status(400).json({ error: 'Yêu cầu đồng bộ không hợp lệ.' });
    }
    const result = schoolStore.applyMutation(actor, mutation);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json({
      state: result.state,
      revision: result.revision,
      dbStats: schoolStore.getDbStats(),
    });
  });

  // Real-Time Multi-Device LAN Sync via authenticated Server-Sent Events
  app.get('/api/events', (req: Request, res: Response) => {
    const actor = requireAuth(req, res);
    if (!actor) return;

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    res.write(
      `data: ${JSON.stringify({ type: 'connected', revision: schoolStore.getRevision() })}\n\n`,
    );

    const unregister = schoolStore.registerSseClient((payload) => {
      res.write(`data: ${payload}\n\n`);
    });

    const heartbeat = setInterval(() => {
      res.write(': heartbeat\n\n');
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unregister();
    });
  });

  // Server-side Local Backups (ADMIN_BGH only, strictly confined to ./data/backups)
  app.get('/api/backups', (req: Request, res: Response) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (actor.role !== 'ADMIN_BGH') {
      return res.status(403).json({ error: 'Chỉ Ban Giám Hiệu được xem danh sách sao lưu máy chủ.' });
    }
    return res.json({ backups: schoolStore.listBackups() });
  });

  app.post('/api/backups', (req: Request, res: Response) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    if (actor.role !== 'ADMIN_BGH') {
      return res.status(403).json({ error: 'Chỉ Ban Giám Hiệu được tạo bản sao lưu máy chủ.' });
    }
    try {
      const created = schoolStore.createBackup();
      return res.status(201).json({ backup: created, backups: schoolStore.listBackups() });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Lỗi tạo bản sao lưu.' });
    }
  });

  app.post('/api/backups/restore', (req: Request, res: Response) => {
    const actor = requireAuth(req, res);
    if (!actor) return;
    const filename = sanitizeText(req.body?.filename, 80);
    const result = schoolStore.restoreBackup(actor, filename);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error });
    }
    return res.json({
      state: result.state,
      revision: result.revision,
      backups: schoolStore.listBackups(),
      dbStats: schoolStore.getDbStats(),
    });
  });

  // =========================================================================
  // 100% LOCAL ZERO-INTERNET PEDAGOGY ENGINE (WORKS ON PURE SCHOOL LAN)
  // =========================================================================

  app.post('/api/local/classify-log', (req: Request, res: Response) => {
    if (!requireAiOrLocalAuth(req, res)) return;
    const content = sanitizeText(req.body?.content, 1200);
    if (!content || content.length < 3) {
      return res.status(400).json({ error: 'Nội dung ghi nhận quá ngắn để phân tích.' });
    }
    return res.json(classifyDailyLogLocally(content));
  });

  app.post('/api/local/draft-parent-message', (req: Request, res: Response) => {
    if (!requireAiOrLocalAuth(req, res)) return;
    const toneRaw = sanitizeText(req.body?.tone, 20);
    const tone: ParentMessageTone =
      toneRaw === 'praise' || toneRaw === 'urgent' ? toneRaw : 'reminder';
    const result = draftParentMessageLocally({
      studentName: sanitizeText(req.body?.studentName, 120),
      className: sanitizeText(req.body?.className, 60),
      parentName: sanitizeText(req.body?.parentName, 120),
      schoolName: sanitizeText(req.body?.schoolName, 140),
      teacherName: sanitizeText(req.body?.teacherName, 120),
      periodLabel: sanitizeText(req.body?.periodLabel, 80),
      tone,
      averageScore: sanitizeText(req.body?.averageScore, 40),
      subjectSummary: sanitizeText(req.body?.subjectSummary, 800),
      positiveLogs: Array.isArray(req.body?.positiveLogs)
        ? req.body.positiveLogs.slice(0, 12).map((x: unknown) => sanitizeText(x, 220)).filter(Boolean)
        : [],
      negativeLogs: Array.isArray(req.body?.negativeLogs)
        ? req.body.negativeLogs.slice(0, 12).map((x: unknown) => sanitizeText(x, 220)).filter(Boolean)
        : [],
      customNote: sanitizeText(req.body?.customNote, 500),
    });
    return res.json(result);
  });

  app.post('/api/local/draft-meeting-summary', (req: Request, res: Response) => {
    if (!requireAiOrLocalAuth(req, res)) return;
    const result = draftParentMeetingSummaryLocally({
      className: sanitizeText(req.body?.className, 60),
      schoolName: sanitizeText(req.body?.schoolName, 140),
      academicYear: sanitizeText(req.body?.academicYear, 40),
      teacherName: sanitizeText(req.body?.teacherName, 120),
      periodLabel: sanitizeText(req.body?.periodLabel, 80),
      statsSummary: sanitizeText(req.body?.statsSummary, 800),
      topStudents: sanitizeText(req.body?.topStudents, 400),
      attentionAreas: sanitizeText(req.body?.attentionAreas, 600),
    });
    return res.json(result);
  });

  // =========================================================================
  // OPTIONAL GEMINI AI ROUTES (AUTHENTICATED, REQUIRES INTERNET + API KEY)
  // =========================================================================

  app.post('/api/ai/classify-log', async (req: Request, res: Response) => {
    if (!requireAiOrLocalAuth(req, res, true)) return;
    try {
      const content = sanitizeText(req.body?.content, 1200);
      const studentName = sanitizeText(req.body?.studentName, 120);
      const className = sanitizeText(req.body?.className, 60);
      const subjectName = sanitizeText(req.body?.subjectName, 80);

      if (!content || content.length < 3) {
        return res.status(400).json({ error: 'Nội dung ghi nhận quá ngắn để phân tích.' });
      }

      const ai = getGenAIClient();
      const prompt = [
        'Hãy phân tích ghi nhận hàng ngày của giáo viên về học sinh dưới đây:',
        studentName ? `- Học sinh: ${studentName}` : '',
        className ? `- Lớp: ${className}` : '',
        subjectName ? `- Môn / Tiết học: ${subjectName}` : '',
        `- Nội dung ghi nhận: "${content}"`,
      ]
        .filter(Boolean)
        .join('\n');

      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: prompt,
        config: {
          systemInstruction:
            'Bạn là trợ lý sư phạm giàu kinh nghiệm tại trường học Việt Nam. Nhiệm vụ của bạn là phân loại chính xác ghi nhận hàng ngày của giáo viên thành Tích cực (positive), Cần lưu ý/Chưa tốt (negative), hoặc Trung tính (neutral); đánh giá xem sự việc có cần xử lý ngay (urgentAction = true khi có dấu hiệu bạo lực, bắt nạt, bỏ tiết, vi phạm nghiêm trọng, sa sút bất thường, khủng hoảng tâm lý hoặc tái diễn ảnh hưởng lớp học; false với các lỗi nhẹ hoặc lời khen thông thường). Luôn trả về tiếng Việt tự nhiên, ngắn gọn, mang tính giáo dục tích cực.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              sentiment: {
                type: Type.STRING,
                description: 'Một trong ba giá trị chính xác: positive, negative, neutral',
              },
              urgentAction: {
                type: Type.BOOLEAN,
                description: 'true nếu giáo viên chủ nhiệm hoặc Ban Giám Hiệu cần xử lý ngay trong ngày',
              },
              urgencyReason: {
                type: Type.STRING,
                description: 'Lý do ngắn gọn giải thích mức độ ưu tiên (1 câu)',
              },
              category: {
                type: Type.STRING,
                description: 'Nhóm hành vi ngắn gọn (VD: Phát biểu tích cực, Kỷ luật lớp học, Ý thức học tập, Chuyên cần, Quan hệ bạn bè, Hỗ trợ tâm lý)',
              },
              suggestedAction: {
                type: Type.STRING,
                description: 'Đề xuất hành động sư phạm cụ thể, tinh tế cho giáo viên (1-2 câu)',
              },
            },
            required: ['sentiment', 'urgentAction', 'urgencyReason', 'category', 'suggestedAction'],
          },
        },
      });

      const raw = (response.text ?? '').trim();
      const parsed = JSON.parse(raw) as {
        sentiment?: string;
        urgentAction?: boolean;
        urgencyReason?: string;
        category?: string;
        suggestedAction?: string;
      };

      const sentiment =
        parsed.sentiment === 'positive' || parsed.sentiment === 'negative' || parsed.sentiment === 'neutral'
          ? parsed.sentiment
          : 'neutral';

      return res.json({
        sentiment,
        urgentAction: Boolean(parsed.urgentAction),
        urgencyReason: sanitizeText(parsed.urgencyReason, 300) || 'Theo dõi định kỳ theo tiến trình lớp.',
        category: sanitizeText(parsed.category, 80) || 'Ghi nhận chung',
        suggestedAction: sanitizeText(parsed.suggestedAction, 400) || 'Ghi nhận vào hồ sơ theo dõi tuần.',
      });
    } catch (err) {
      return handleGeminiError(res, err);
    }
  });

  app.post('/api/ai/draft-parent-message', async (req: Request, res: Response) => {
    if (!requireAiOrLocalAuth(req, res, true)) return;
    try {
      const studentName = sanitizeText(req.body?.studentName, 120);
      const className = sanitizeText(req.body?.className, 60);
      const parentName = sanitizeText(req.body?.parentName, 120);
      const schoolName = sanitizeText(req.body?.schoolName, 140);
      const teacherName = sanitizeText(req.body?.teacherName, 120);
      const periodLabel = sanitizeText(req.body?.periodLabel, 80);
      const tone = sanitizeText(req.body?.tone, 30);
      const averageScore = sanitizeText(req.body?.averageScore, 40);
      const subjectSummary = sanitizeText(req.body?.subjectSummary, 800);
      const customNote = sanitizeText(req.body?.customNote, 500);

      const positiveLogs = Array.isArray(req.body?.positiveLogs)
        ? req.body.positiveLogs.slice(0, 12).map((x: unknown) => sanitizeText(x, 220)).filter(Boolean)
        : [];
      const negativeLogs = Array.isArray(req.body?.negativeLogs)
        ? req.body.negativeLogs.slice(0, 12).map((x: unknown) => sanitizeText(x, 220)).filter(Boolean)
        : [];

      if (!studentName || !className) {
        return res.status(400).json({ error: 'Thiếu thông tin học sinh hoặc lớp học.' });
      }

      const toneGuide =
        tone === 'praise'
          ? 'Khen ngợi chân thành, khích lệ tinh thần học sinh và chia sẻ niềm vui với gia đình.'
          : tone === 'urgent'
            ? 'Trao đổi khẩn cấp nhưng điềm tĩnh, tôn trọng, nhấn mạnh sự phối hợp sớm giữa gia đình và nhà trường để hỗ trợ học sinh kịp thời.'
            : 'Nhắc nhở nhẹ nhàng theo hướng xây dựng (khen điểm tốt trước, nêu điểm cần cải thiện cụ thể và đề nghị gia đình đồng hành).';

      const prompt = [
        `Trường: ${schoolName || 'Nhà trường'}`,
        `Giáo viên gửi: ${teacherName || 'Giáo viên chủ nhiệm'}`,
        `Phụ huynh: ${parentName || 'Quý phụ huynh'}`,
        `Học sinh: ${studentName} — Lớp ${className}`,
        `Giai đoạn tổng hợp: ${periodLabel || 'Tuần học vừa qua'}`,
        `Sắc thái mong muốn: ${toneGuide}`,
        averageScore ? `Điểm trung bình hiện tại: ${averageScore}` : '',
        subjectSummary ? `Tóm tắt điểm các môn: ${subjectSummary}` : '',
        positiveLogs.length > 0 ? `Ghi nhận tích cực:\n- ${positiveLogs.join('\n- ')}` : 'Ghi nhận tích cực: Chưa có ghi nhận riêng.',
        negativeLogs.length > 0 ? `Nội dung cần lưu ý:\n- ${negativeLogs.join('\n- ')}` : 'Nội dung cần lưu ý: Không có vi phạm.',
        customNote ? `Ghi chú bổ sung từ giáo viên: ${customNote}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const ai = getGenAIClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: prompt,
        config: {
          systemInstruction:
            'Bạn là giáo viên chủ nhiệm tận tâm, chuẩn mực tại Việt Nam. Hãy soạn tin nhắn gửi phụ huynh qua Zalo/SMS hoặc Email dựa trên dữ liệu thực tế được cung cấp (tuyệt đối không bịa thêm điểm số hay sự kiện không có trong dữ liệu). Văn phong ấm áp, lịch sự, rõ ràng, dễ đọc trên điện thoại (120–220 từ), có lời chào, nội dung trọng tâm, lời nhắn phối hợp và chữ ký giáo viên.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              subject: { type: Type.STRING },
              message: { type: Type.STRING },
              highlights: { type: Type.ARRAY, items: { type: Type.STRING } },
            },
            required: ['subject', 'message', 'highlights'],
          },
        },
      });

      const raw = (response.text ?? '').trim();
      const parsed = JSON.parse(raw) as {
        subject?: string;
        message?: string;
        highlights?: string[];
      };

      return res.json({
        subject: sanitizeText(parsed.subject, 200) || `Thông báo tình hình học tập của em ${studentName} (${className})`,
        message: sanitizeText(parsed.message, 3000),
        highlights: Array.isArray(parsed.highlights)
          ? parsed.highlights.slice(0, 4).map((h) => sanitizeText(h, 200)).filter(Boolean)
          : [],
      });
    } catch (err) {
      return handleGeminiError(res, err);
    }
  });

  app.post('/api/ai/parse-batch-logs', async (req: Request, res: Response) => {
    if (!requireAiOrLocalAuth(req, res, true)) return;
    try {
      const content = sanitizeText(req.body?.content, 3000);
      const className = sanitizeText(req.body?.className, 60);
      const subjectName = sanitizeText(req.body?.subjectName, 80);
      const students = Array.isArray(req.body?.students)
        ? req.body.students.slice(0, 60).map((s: { id?: unknown; fullName?: unknown }) => ({
            id: sanitizeText(s?.id, 60),
            fullName: sanitizeText(s?.fullName, 120),
          }))
        : [];

      if (!content || content.length < 5) {
        return res.status(400).json({ error: 'Nội dung ghi nhận quá ngắn để tách nhiều học sinh.' });
      }
      if (students.length === 0) {
        return res.status(400).json({ error: 'Không có danh sách học sinh trong lớp để đối chiếu.' });
      }

      const rosterLines = students.map((s: { id: string; fullName: string }) => `- ${s.id}: ${s.fullName}`).join('\n');
      const prompt = [
        `Lớp: ${className} | Môn/Tiết: ${subjectName}`,
        'Danh sách học sinh trong lớp (ID: Họ tên):',
        rosterLines,
        '',
        `Đoạn ghi nhận của giáo viên:\n"${content}"`,
        '',
        'Hãy tách đoạn ghi nhận trên thành từng mục riêng cho mỗi học sinh được nhắc tới, khớp chính xác studentId từ danh sách trên, viết lại câu nhận xét rõ ràng cho từng em và phân loại Tích cực / Cần lưu ý / Trung tính + mức độ xử lý ngay.',
      ].join('\n');

      const ai = getGenAIClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: prompt,
        config: {
          systemInstruction:
            'Bạn là trợ lý sư phạm tiếng Việt. Tách chính xác từng học sinh xuất hiện trong đoạn ghi âm/ghi chú của giáo viên. Chỉ trả về những học sinh thực sự được nhắc tên và khớp studentId có trong danh sách.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    studentId: { type: Type.STRING },
                    studentName: { type: Type.STRING },
                    content: { type: Type.STRING },
                    sentiment: { type: Type.STRING },
                    urgentAction: { type: Type.BOOLEAN },
                    urgencyReason: { type: Type.STRING },
                    category: { type: Type.STRING },
                    suggestedAction: { type: Type.STRING },
                  },
                  required: ['studentId', 'studentName', 'content', 'sentiment', 'urgentAction', 'urgencyReason', 'category', 'suggestedAction'],
                },
              },
            },
            required: ['items'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{"items":[]}').trim()) as {
        items?: Array<Record<string, unknown>>;
      };
      const validIds = new Set(students.map((s: { id: string }) => s.id));
      const cleanItems = (parsed.items || [])
        .filter((it) => typeof it.studentId === 'string' && validIds.has(it.studentId))
        .map((it) => ({
          studentId: sanitizeText(it.studentId, 60),
          studentName: sanitizeText(it.studentName, 120),
          content: sanitizeText(it.content, 600),
          sentiment:
            it.sentiment === 'positive' || it.sentiment === 'negative' || it.sentiment === 'neutral'
              ? it.sentiment
              : 'neutral',
          urgentAction: Boolean(it.urgentAction),
          urgencyReason: sanitizeText(it.urgencyReason, 260),
          category: sanitizeText(it.category, 80) || 'Ghi nhận chung',
          suggestedAction: sanitizeText(it.suggestedAction, 320),
        }));

      return res.json({ items: cleanItems });
    } catch (err) {
      return handleGeminiError(res, err);
    }
  });

  app.post('/api/ai/scan-grade-sheet', async (req: Request, res: Response) => {
    if (!requireAiOrLocalAuth(req, res, true)) return;
    try {
      const imageBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64.trim() : '';
      const mimeType = sanitizeText(req.body?.mimeType, 40);
      const subjectName = sanitizeText(req.body?.subjectName, 80);
      const allowedMimes = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

      if (!imageBase64 || imageBase64.length > 6_500_000 || !allowedMimes.has(mimeType)) {
        return res.status(400).json({ error: 'Ảnh không hợp lệ hoặc vượt quá giới hạn dung lượng (tối đa 4.5MB, định dạng PNG/JPG/WebP).' });
      }

      const students = Array.isArray(req.body?.students)
        ? req.body.students.slice(0, 60).map((s: { id?: unknown; code?: unknown; fullName?: unknown }) => ({
            id: sanitizeText(s?.id, 60),
            code: sanitizeText(s?.code, 40),
            fullName: sanitizeText(s?.fullName, 120),
          }))
        : [];
      const criteria = Array.isArray(req.body?.criteria)
        ? req.body.criteria.slice(0, 12).map((c: { id?: unknown; name?: unknown; maxScore?: unknown }) => ({
            id: sanitizeText(c?.id, 60),
            name: sanitizeText(c?.name, 80),
            maxScore: Number(c?.maxScore) || 10,
          }))
        : [];

      if (students.length === 0 || criteria.length === 0) {
        return res.status(400).json({ error: 'Thiếu danh sách học sinh hoặc tiêu chí môn học.' });
      }

      const prompt = [
        `Hãy đọc bảng điểm giấy trong ảnh cho môn ${subjectName}.`,
        'Danh sách học sinh trong lớp (studentId | Mã | Họ tên):',
        ...students.map((s: { id: string; code: string; fullName: string }) => `- ${s.id} | ${s.code} | ${s.fullName}`),
        '',
        'Các cột tiêu chí điểm hiện có (criterionId | Tên cột | Điểm tối đa):',
        ...criteria.map((c: { id: string; name: string; maxScore: number }) => `- ${c.id} | ${c.name} | ${c.maxScore}`),
        '',
        'Chỉ trích xuất những học sinh và điểm số đọc rõ trong ảnh. Không tự đoán hoặc bịa số nếu ảnh mờ.',
      ].join('\n');

      const ai = getGenAIClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: {
          parts: [
            { inlineData: { mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType, data: imageBase64 } },
            { text: prompt },
          ],
        },
        config: {
          systemInstruction:
            'Bạn là hệ thống OCR bảng điểm học sinh chính xác cao. Đối chiếu tên hoặc mã học sinh trên ảnh với danh sách lớp đã cho, trả về đúng studentId và criterionId kèm giá trị điểm số đọc được.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              entries: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    studentId: { type: Type.STRING },
                    studentName: { type: Type.STRING },
                    scores: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          criterionId: { type: Type.STRING },
                          score: { type: Type.NUMBER },
                        },
                        required: ['criterionId', 'score'],
                      },
                    },
                  },
                  required: ['studentId', 'studentName', 'scores'],
                },
              },
            },
            required: ['summary', 'entries'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{"summary":"","entries":[]}').trim()) as {
        summary?: string;
        entries?: Array<{
          studentId?: string;
          studentName?: string;
          scores?: Array<{ criterionId?: string; score?: number }>;
        }>;
      };

      const validStudentIds = new Set(students.map((s: { id: string }) => s.id));
      const criteriaMap = new Map<string, number>(
        criteria.map((c: { id: string; maxScore: number }) => [c.id, c.maxScore]),
      );

      const cleanEntries = (parsed.entries || [])
        .filter((e) => typeof e.studentId === 'string' && validStudentIds.has(e.studentId))
        .map((e) => ({
          studentId: sanitizeText(e.studentId, 60),
          studentName: sanitizeText(e.studentName, 120),
          scores: (e.scores || [])
            .filter(
              (sc) =>
                typeof sc.criterionId === 'string' &&
                criteriaMap.has(sc.criterionId) &&
                typeof sc.score === 'number' &&
                !Number.isNaN(sc.score) &&
                sc.score >= 0 &&
                sc.score <= (criteriaMap.get(sc.criterionId) ?? 10),
            )
            .map((sc) => ({
              criterionId: sanitizeText(sc.criterionId, 60),
              score: Math.round((sc.score as number) * 100) / 100,
            })),
        }))
        .filter((e) => e.scores.length > 0);

      return res.json({
        summary: sanitizeText(parsed.summary, 300) || `Đã nhận diện ${cleanEntries.length} học sinh từ ảnh bảng điểm.`,
        entries: cleanEntries,
      });
    } catch (err) {
      return handleGeminiError(res, err);
    }
  });

  app.post('/api/ai/draft-batch-parent-messages', async (req: Request, res: Response) => {
    if (!requireAiOrLocalAuth(req, res, true)) return;
    try {
      const className = sanitizeText(req.body?.className, 60);
      const schoolName = sanitizeText(req.body?.schoolName, 140);
      const teacherName = sanitizeText(req.body?.teacherName, 120);
      const periodLabel = sanitizeText(req.body?.periodLabel, 80);
      const rawStudents = Array.isArray(req.body?.students) ? req.body.students.slice(0, 15) : [];

      if (rawStudents.length === 0) {
        return res.status(400).json({ error: 'Vui lòng chọn ít nhất 1 học sinh để soạn tin hàng loạt.' });
      }

      const blocks = rawStudents.map(
        (st: Record<string, unknown>, idx: number) =>
          `${idx + 1}. ID: ${sanitizeText(st.studentId, 60)} | HS: ${sanitizeText(st.studentName, 100)} | PH: ${sanitizeText(st.parentName, 100) || 'Quý phụ huynh'} | Sắc thái: ${sanitizeText(st.tone, 20)} | ĐTB: ${sanitizeText(st.averageScore, 20)} | Chuyên cần: ${sanitizeText(st.attendanceSummary, 100)} | Tích cực: ${sanitizeText(st.positiveSummary, 250)} | Lưu ý: ${sanitizeText(st.negativeSummary, 250)}`,
      );

      const prompt = [
        `Trường: ${schoolName} | Lớp: ${className} | GV: ${teacherName} | Kỳ: ${periodLabel}`,
        'Hãy soạn tin nhắn cá nhân hóa ngắn gọn (80–140 từ mỗi tin, ấm áp, lịch sự, sẵn sàng gửi Zalo/SMS) cho từng học sinh sau:',
        ...blocks,
      ].join('\n');

      const ai = getGenAIClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: prompt,
        config: {
          systemInstruction:
            'Bạn là giáo viên chủ nhiệm tận tâm tại Việt Nam. Soạn riêng cho từng học sinh một tin nhắn gửi phụ huynh đúng với dữ liệu thực tế được cung cấp (không bịa số liệu), có lời chào tên phụ huynh, nhận xét điểm nổi bật hoặc nhắc nhở tinh tế, và ký tên giáo viên.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              messages: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    studentId: { type: Type.STRING },
                    subject: { type: Type.STRING },
                    message: { type: Type.STRING },
                  },
                  required: ['studentId', 'subject', 'message'],
                },
              },
            },
            required: ['messages'],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{"messages":[]}').trim()) as {
        messages?: Array<{ studentId?: string; subject?: string; message?: string }>;
      };
      return res.json({
        messages: (parsed.messages || []).map((m) => ({
          studentId: sanitizeText(m.studentId, 60),
          subject: sanitizeText(m.subject, 200),
          message: sanitizeText(m.message, 2500),
        })),
      });
    } catch (err) {
      return handleGeminiError(res, err);
    }
  });

  app.post('/api/ai/draft-meeting-summary', async (req: Request, res: Response) => {
    if (!requireAiOrLocalAuth(req, res, true)) return;
    try {
      const className = sanitizeText(req.body?.className, 60);
      const schoolName = sanitizeText(req.body?.schoolName, 140);
      const academicYear = sanitizeText(req.body?.academicYear, 40);
      const teacherName = sanitizeText(req.body?.teacherName, 120);
      const periodLabel = sanitizeText(req.body?.periodLabel, 80);
      const statsSummary = sanitizeText(req.body?.statsSummary, 800);
      const topStudents = sanitizeText(req.body?.topStudents, 400);
      const attentionAreas = sanitizeText(req.body?.attentionAreas, 600);

      const prompt = [
        `Trường: ${schoolName} | Năm học: ${academicYear} | Lớp: ${className} | GVCN: ${teacherName} | Giai đoạn: ${periodLabel}`,
        `Số liệu lớp: ${statsSummary}`,
        `Học sinh tiêu biểu: ${topStudents}`,
        `Các điểm cần lưu ý chung: ${attentionAreas}`,
        'Hãy lập kịch bản báo cáo họp phụ huynh đầy đủ, trang trọng, ấm áp và mang tính phối hợp xây dựng (không nêu tên bêu xấu học sinh yếu trước tập thể, chỉ nêu xu hướng chung và phương hướng hỗ trợ).',
      ].join('\n');

      const ai = getGenAIClient();
      const response = await ai.models.generateContent({
        model: MODEL_NAME,
        contents: prompt,
        config: {
          systemInstruction:
            'Bạn là chuyên gia sư phạm hỗ trợ GVCN Việt Nam chuẩn bị báo cáo họp phụ huynh chuyên nghiệp, giàu tinh thần nhân văn và phối hợp gia đình - nhà trường.',
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              openingRemark: { type: Type.STRING },
              academicHighlights: { type: Type.ARRAY, items: { type: Type.STRING } },
              conductHighlights: { type: Type.ARRAY, items: { type: Type.STRING } },
              challengesAndSolutions: { type: Type.ARRAY, items: { type: Type.STRING } },
              upcomingGoals: { type: Type.ARRAY, items: { type: Type.STRING } },
              closingMessage: { type: Type.STRING },
            },
            required: [
              'title',
              'openingRemark',
              'academicHighlights',
              'conductHighlights',
              'challengesAndSolutions',
              'upcomingGoals',
              'closingMessage',
            ],
          },
        },
      });

      const parsed = JSON.parse((response.text ?? '{}').trim()) as Record<string, unknown>;
      const toStrArr = (v: unknown) =>
        Array.isArray(v) ? v.slice(0, 8).map((x) => sanitizeText(x, 300)).filter(Boolean) : [];

      return res.json({
        title: sanitizeText(parsed.title, 200) || `Báo cáo họp phụ huynh Lớp ${className}`,
        openingRemark: sanitizeText(parsed.openingRemark, 1000),
        academicHighlights: toStrArr(parsed.academicHighlights),
        conductHighlights: toStrArr(parsed.conductHighlights),
        challengesAndSolutions: toStrArr(parsed.challengesAndSolutions),
        upcomingGoals: toStrArr(parsed.upcomingGoals),
        closingMessage: sanitizeText(parsed.closingMessage, 800),
      });
    } catch (err) {
      return handleGeminiError(res, err);
    }
  });

  if (!IS_PRODUCTION) {
    // When HMR is disabled in middlewareMode, Vite 8's built-in /@vite/client still
    // attempts a WebSocket connection to port 24678. Serve a clean WebSocket-free shim
    // that preserves CSS injection (updateStyle/removeStyle) and module hot context.
    app.get('/@vite/client', (_req: Request, res: Response) => {
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(url, queryToInject) {
  if (typeof url !== 'string' || (!url.startsWith('.') && !url.startsWith('/'))) {
    return url;
  }
  const [pathname, hash = ''] = url.split('#');
  const [pathPart, search = ''] = pathname.split('?');
  const nextSearch = search ? queryToInject + '&' + search : queryToInject;
  return pathPart + '?' + nextSearch + (hash ? '#' + hash : '');
}
export class ErrorOverlay extends HTMLElement {}
`);
    });

    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const getLanIpv4Addresses = (): string[] => {
    const ips: string[] = [];
    const nets = os.networkInterfaces();
    for (const entries of Object.values(nets)) {
      if (!entries) continue;
      for (const info of entries) {
        if (info.family === 'IPv4' && !info.internal) {
          ips.push(info.address);
        }
      }
    }
    return ips;
  };

  const openBrowserUrl = (url: string): void => {
    try {
      if (process.platform === 'win32') {
        const child = spawn('cmd', ['/c', 'start', '""', url], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true,
        });
        child.unref();
      } else if (process.platform === 'darwin') {
        const child = spawn('open', [url], { detached: true, stdio: 'ignore' });
        child.unref();
      } else {
        const child = spawn('xdg-open', [url], { detached: true, stdio: 'ignore' });
        child.unref();
      }
    } catch {
      // ignore if headless or restricted environment
    }
  };

  // Optional HTTPS: put cert files in data/ (or point the env vars elsewhere) to encrypt passwords on Wi-Fi
  const certFile = process.env.HTTPS_CERT_FILE || path.join(__dirname, 'data', 'https-cert.pem');
  const keyFile = process.env.HTTPS_KEY_FILE || path.join(__dirname, 'data', 'https-key.pem');
  const useHttps = fs.existsSync(certFile) && fs.existsSync(keyFile);
  const scheme = useHttps ? 'https' : 'http';

  const onListening = () => {
    const localUrl = `${scheme}://localhost:${PORT}`;
    const lanIps = HOST === '0.0.0.0' ? getLanIpv4Addresses() : [];
    console.log('');
    console.log('============================================================================');
    console.log('  SO CHU NHIEM SO DA SAN SANG! (toihocai.com)');
    console.log(`  - Mo tren may nay:            ${localUrl}`);
    for (const ip of lanIps) {
      console.log(`  - Cac giao vien trong LAN:    ${scheme}://${ip}:${PORT}`);
    }
    if (!IS_PRODUCTION) {
      console.log('  [CHE DO PHAT TRIEN] Chi mo tren may nay. Muon cho ca truong dung,');
      console.log('  hay chay CHAY_UNG_DUNG.bat (ban chinh thuc).');
    } else if (!useHttps) {
      console.log('  [LUU Y] Dang chay HTTP: mat khau di qua Wi-Fi khong ma hoa.');
      console.log('  Xem muc HTTPS trong HUONG_DAN_VA_TINH_NANG.txt neu muon bat ma hoa.');
    }
    console.log('  (Giu cua so nay mo trong suot qua trinh su dung. Dong cua so de tat app.)');
    console.log('============================================================================');
    console.log('');

    if (process.env.AUTO_OPEN_BROWSER === 'true') {
      openBrowserUrl(localUrl);
    }
  };

  const httpServer = useHttps
    ? https
        .createServer({ cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) }, app)
        .listen(PORT, HOST, onListening)
    : app.listen(PORT, HOST, onListening);

  httpServer.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.error('');
      console.error(`[THONG BAO] Cong ${PORT} dang duoc su dung!`);
      console.error('Ung dung co the da dang chay san o mot cua so khac.');
      console.error(`Hay mo trinh duyet va truy cap: http://localhost:${PORT}`);
      console.error('');
      if (process.env.AUTO_OPEN_BROWSER === 'true') {
        openBrowserUrl(`http://localhost:${PORT}`);
      }
      process.exit(1);
    }
    console.error('[LOI MAY CHU]', err);
    process.exit(1);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
