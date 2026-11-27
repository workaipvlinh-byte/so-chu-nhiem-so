import { jsPDF } from 'jspdf';
import type {
  Classroom,
  DailyLog,
  GradeRecord,
  SchoolConfig,
  Student,
  Subject,
} from '../types';
import {
  formatDisplayDate,
  getAcademicTierLabel,
  getStudentOverallAverage,
  getStudentSubjectGradeSummary,
} from './grades';
import { isSafeImageDataUrl } from './crypto';

interface StudentReportPdfParams {
  schoolConfig: SchoolConfig;
  classroom: Classroom;
  student: Student;
  subjects: Subject[];
  grades: GradeRecord[];
  logs: DailyLog[];
  periodLabel: string;
  teacherName: string;
  attendanceSummary?: string;
  parentMessageDraft?: string;
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const para of paragraphs) {
    if (!para.trim()) {
      lines.push('');
      continue;
    }
    const words = para.split(/\s+/);
    let current = '';
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (ctx.measureText(test).width > maxWidth && current) {
        lines.push(current);
        current = word;
      } else {
        current = test;
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function slugifyFileName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

export async function exportStudentPdfReport(params: StudentReportPdfParams): Promise<void> {
  const {
    schoolConfig,
    classroom,
    student,
    subjects,
    grades,
    logs,
    periodLabel,
    teacherName,
    attendanceSummary,
    parentMessageDraft,
  } = params;

  // Wait for custom Vietnamese fonts if ready
  if (typeof document !== 'undefined' && document.fonts) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore
    }
  }

  // A4 portrait at crisp high-DPI canvas resolution (210mm x 297mm)
  const W = 1588;
  const H = 2246;
  const PAD = 96;
  const CONTENT_W = W - PAD * 2;
  const primary = schoolConfig.primaryColor || '#3730A3';

  const pages: HTMLCanvasElement[] = [];

  const createPageCanvas = () => {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);
    pages.push(canvas);
    return ctx;
  };

  let ctx = createPageCanvas();
  let y = PAD;

  const ensureSpace = (neededHeight: number) => {
    if (y + neededHeight > H - PAD - 60) {
      ctx = createPageCanvas();
      y = PAD;
    }
  };

  // Top brand accent strip
  ctx.fillStyle = primary;
  ctx.fillRect(0, 0, W, 18);

  // Header: school logo + title
  let logoOffset = 0;
  if (schoolConfig.logoDataUrl && isSafeImageDataUrl(schoolConfig.logoDataUrl)) {
    const img = await loadImage(schoolConfig.logoDataUrl);
    if (img) {
      ctx.drawImage(img, PAD, y, 92, 92);
      logoOffset = 114;
    }
  } else {
    // Draw clean geometric book crest
    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.roundRect(PAD, y, 88, 88, 18);
    ctx.fill();
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 4.5;
    ctx.strokeRect(PAD + 18, y + 20, 52, 48);
    ctx.beginPath();
    ctx.moveTo(PAD + 44, y + 20);
    ctx.lineTo(PAD + 44, y + 68);
    ctx.stroke();
    logoOffset = 110;
  }

  ctx.fillStyle = '#1C1917';
  ctx.font = '700 34px "Plus Jakarta Sans", "Be Vietnam Pro", sans-serif';
  ctx.fillText(schoolConfig.schoolName.toUpperCase(), PAD + logoOffset, y + 36);

  ctx.fillStyle = '#57534E';
  ctx.font = '500 22px "Be Vietnam Pro", sans-serif';
  ctx.fillText(
    `Năm học ${schoolConfig.academicYear}  ·  ${schoolConfig.tagline}`,
    PAD + logoOffset,
    y + 72,
  );

  // Right date badge text
  ctx.textAlign = 'right';
  ctx.fillStyle = '#57534E';
  ctx.font = '500 21px "Be Vietnam Pro", sans-serif';
  ctx.fillText(`Ngày xuất: ${formatDisplayDate(new Date().toISOString())}`, W - PAD, y + 34);
  ctx.fillText(`Kỳ báo cáo: ${periodLabel}`, W - PAD, y + 68);
  ctx.textAlign = 'left';

  y += 126;
  ctx.strokeStyle = '#E7E5E0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(PAD, y);
  ctx.lineTo(W - PAD, y);
  ctx.stroke();
  y += 46;

  // Report main title
  ctx.fillStyle = primary;
  ctx.font = '700 42px "Plus Jakarta Sans", "Be Vietnam Pro", sans-serif';
  ctx.fillText('PHIẾU BÁO CÁO TIẾN TRÌNH HỌC TẬP & RÈN LUYỆN', PAD, y);
  y += 44;

  // Student info card (flat border, soft warm tint)
  ctx.fillStyle = '#FAF9F6';
  ctx.strokeStyle = '#E7E5E0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(PAD, y, CONTENT_W, 186, 16);
  ctx.fill();
  ctx.stroke();

  const overallAvg = getStudentOverallAverage(student.id, grades, undefined, subjects);

  const positiveCount = logs.filter((l) => l.sentiment === 'positive').length;
  const negativeCount = logs.filter((l) => l.sentiment === 'negative').length;
  const urgentCount = logs.filter((l) => l.urgentAction).length;

  ctx.fillStyle = '#1C1917';
  ctx.font = '700 30px "Plus Jakarta Sans", "Be Vietnam Pro", sans-serif';
  ctx.fillText(`${student.fullName}  —  Lớp ${classroom.name}`, PAD + 32, y + 52);

  ctx.fillStyle = '#44403C';
  ctx.font = '400 23px "Be Vietnam Pro", sans-serif';
  ctx.fillText(`Mã học sinh: ${student.code}   ·   Ngày sinh: ${formatDisplayDate(student.dob)}   ·   Giới tính: ${student.gender}`, PAD + 32, y + 96);
  ctx.fillText(`Phụ huynh: ${student.parentName || 'Chưa cập nhật'}   ·   SĐT: ${student.parentPhone || '—'}   ·   Email: ${student.parentEmail || '—'}`, PAD + 32, y + 134);
  ctx.fillText(
    `Giáo viên phụ trách: ${teacherName}${attendanceSummary ? `   ·   Chuyên cần: ${attendanceSummary}` : ''}`,
    PAD + 32,
    y + 168,
  );

  y += 226;

  // KPI Summary row (4 flat boxes)
  const kpiW = (CONTENT_W - 48) / 4;
  const kpis = [
    { label: 'Điểm TB các môn', value: overallAvg !== null ? overallAvg.toFixed(2) : '—', sub: getAcademicTierLabel(overallAvg), color: primary },
    { label: 'Ghi nhận tích cực', value: String(positiveCount), sub: 'Lời khen & phát biểu', color: '#15803D' },
    { label: 'Nội dung cần lưu ý', value: String(negativeCount), sub: 'Nhắc nhở rèn luyện', color: '#B45309' },
    { label: 'Cần phối hợp gấp', value: String(urgentCount), sub: urgentCount > 0 ? 'Ưu tiên trao đổi' : 'Không có cảnh báo', color: urgentCount > 0 ? '#B91C1C' : '#57534E' },
  ];

  kpis.forEach((k, i) => {
    const x = PAD + i * (kpiW + 16);
    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#E7E5E0';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(x, y, kpiW, 134, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#57534E';
    ctx.font = '500 20px "Be Vietnam Pro", sans-serif';
    ctx.fillText(k.label, x + 22, y + 36);

    ctx.fillStyle = k.color;
    ctx.font = '700 40px "JetBrains Mono", "Plus Jakarta Sans", monospace';
    ctx.fillText(k.value, x + 22, y + 86);

    ctx.fillStyle = '#78716C';
    ctx.font = '400 18px "Be Vietnam Pro", sans-serif';
    ctx.fillText(k.sub, x + 22, y + 116);
  });

  y += 176;

  // Section 1: Academic Grades Table
  ctx.fillStyle = '#1C1917';
  ctx.font = '700 28px "Plus Jakarta Sans", "Be Vietnam Pro", sans-serif';
  ctx.fillText('1. Kết quả học tập theo môn học', PAD, y);
  y += 24;

  // Table header
  const colWidths = [300, 740, 176, 180];
  const rowH = 54;
  ctx.fillStyle = '#F5F4F0';
  ctx.fillRect(PAD, y, CONTENT_W, rowH);
  ctx.strokeStyle = '#E7E5E0';
  ctx.strokeRect(PAD, y, CONTENT_W, rowH);

  ctx.fillStyle = '#1C1917';
  ctx.font = '600 21px "Be Vietnam Pro", sans-serif';
  ctx.fillText('Môn học', PAD + 18, y + 35);
  ctx.fillText('Chi tiết điểm thành phần / Tiêu chí', PAD + colWidths[0] + 18, y + 35);
  ctx.fillText('Trung bình', PAD + colWidths[0] + colWidths[1] + 18, y + 35);
  ctx.fillText('Xếp loại', PAD + colWidths[0] + colWidths[1] + colWidths[2] + 18, y + 35);
  y += rowH;

  for (const subject of subjects) {
    const summary = getStudentSubjectGradeSummary(student.id, subject.id, grades);
    const latestRec = summary.hk2 || summary.hk1;
    if (!latestRec) continue;
    ensureSpace(rowH + 10);

    let detailStr = 'Chưa nhập chi tiết';
    if (subject.evaluationType === 'numeric' && summary.hk1Avg !== null && summary.hk2Avg !== null) {
      detailStr = `HK1: ${summary.hk1Avg.toFixed(2)}  ·  HK2: ${summary.hk2Avg.toFixed(2)}  (CN theo TT22)`;
    } else {
      const detailParts = subject.criteria
        .map((c) => {
          const val = latestRec.scores[c.id];
          if (val === undefined || val === null || val === '') return null;
          return `${c.name}: ${val}`;
        })
        .filter(Boolean);
      detailStr =
        detailParts.length > 0
          ? `${latestRec.term}: ${detailParts.join('  ·  ')}`
          : 'Chưa nhập chi tiết';
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(PAD, y, CONTENT_W, rowH);
    ctx.strokeStyle = '#E7E5E0';
    ctx.strokeRect(PAD, y, CONTENT_W, rowH);

    ctx.fillStyle = '#1C1917';
    ctx.font = '600 21px "Be Vietnam Pro", sans-serif';
    ctx.fillText(subject.name, PAD + 18, y + 35);

    ctx.fillStyle = '#57534E';
    ctx.font = '400 19px "Be Vietnam Pro", sans-serif';
    const truncatedDetail =
      detailStr.length > 68 ? `${detailStr.slice(0, 65)}...` : detailStr;
    ctx.fillText(truncatedDetail, PAD + colWidths[0] + 18, y + 35);

    ctx.fillStyle = primary;
    ctx.font = '700 22px "JetBrains Mono", monospace';
    ctx.fillText(
      subject.evaluationType === 'numeric'
        ? summary.annualAvg !== null
          ? summary.annualAvg.toFixed(2)
          : '—'
        : summary.latestQualitative || 'Đạt',
      PAD + colWidths[0] + colWidths[1] + 18,
      y + 35,
    );

    ctx.fillStyle = '#44403C';
    ctx.font = '500 20px "Be Vietnam Pro", sans-serif';
    ctx.fillText(
      subject.evaluationType === 'numeric'
        ? getAcademicTierLabel(summary.annualAvg)
        : summary.latestQualitative || 'Đạt',
      PAD + colWidths[0] + colWidths[1] + colWidths[2] + 18,
      y + 35,
    );
    y += rowH;
  }

  y += 48;

  // Section 2: Behavioral & Daily Logs
  ensureSpace(140);
  ctx.fillStyle = '#1C1917';
  ctx.font = '700 28px "Plus Jakarta Sans", "Be Vietnam Pro", sans-serif';
  ctx.fillText('2. Nhật ký theo dõi & nhận xét rèn luyện', PAD, y);
  y += 32;

  if (logs.length === 0) {
    ctx.fillStyle = '#78716C';
    ctx.font = '400 22px "Be Vietnam Pro", sans-serif';
    ctx.fillText('Chưa có ghi nhận phát sinh trong kỳ báo cáo này.', PAD, y + 18);
    y += 52;
  } else {
    for (const log of logs.slice(0, 12)) {
      ctx.font = '400 21px "Be Vietnam Pro", sans-serif';
      const contentLines = wrapText(ctx, log.content, CONTENT_W - 44);
      const boxH = 54 + contentLines.length * 30 + (log.suggestedAction ? 34 : 12);
      ensureSpace(boxH + 16);

      ctx.fillStyle = '#FAF9F6';
      ctx.strokeStyle = '#E7E5E0';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(PAD, y, CONTENT_W, boxH, 12);
      ctx.fill();
      ctx.stroke();

      const sentimentLabel =
        log.sentiment === 'positive'
          ? 'TÍCH CỰC'
          : log.sentiment === 'negative'
            ? log.urgentAction
              ? 'CẦN XỬ LÝ NGAY'
              : 'CẦN LƯU Ý'
            : 'TRUNG TÍNH';
      const sentimentColor =
        log.sentiment === 'positive'
          ? '#15803D'
          : log.urgentAction
            ? '#B91C1C'
            : log.sentiment === 'negative'
              ? '#B45309'
              : '#57534E';

      ctx.fillStyle = sentimentColor;
      ctx.font = '700 19px "Be Vietnam Pro", sans-serif';
      ctx.fillText(sentimentLabel, PAD + 22, y + 34);

      ctx.fillStyle = '#57534E';
      ctx.font = '500 19px "Be Vietnam Pro", sans-serif';
      ctx.fillText(
        `  ·  ${formatDisplayDate(log.date)}  ·  ${log.subjectName}  ·  GV: ${log.teacherName}  ·  ${log.category}`,
        PAD + 22 + ctx.measureText(sentimentLabel).width + 6,
        y + 34,
      );

      ctx.fillStyle = '#1C1917';
      ctx.font = '400 21px "Be Vietnam Pro", sans-serif';
      contentLines.forEach((line, idx) => {
        ctx.fillText(line, PAD + 22, y + 70 + idx * 30);
      });

      if (log.suggestedAction) {
        ctx.fillStyle = '#44403C';
        ctx.font = 'italic 19px "Be Vietnam Pro", sans-serif';
        const suggestionLine = `Hướng hỗ trợ: ${log.suggestedAction}`;
        ctx.fillText(
          suggestionLine.length > 105 ? `${suggestionLine.slice(0, 102)}...` : suggestionLine,
          PAD + 22,
          y + 72 + contentLines.length * 30,
        );
      }

      y += boxH + 14;
    }
  }

  // Section 3: Teacher / Parent Message Note (if provided)
  if (parentMessageDraft && parentMessageDraft.trim()) {
    y += 20;
    ctx.font = '400 21px "Be Vietnam Pro", sans-serif';
    const msgLines = wrapText(ctx, parentMessageDraft.trim(), CONTENT_W - 48);
    const msgBoxH = 44 + msgLines.length * 32;
    ensureSpace(msgBoxH + 80);

    ctx.fillStyle = '#1C1917';
    ctx.font = '700 28px "Plus Jakarta Sans", "Be Vietnam Pro", sans-serif';
    ctx.fillText('3. Lời nhắn gửi Quý Phụ huynh', PAD, y);
    y += 28;

    ctx.fillStyle = '#FFFFFF';
    ctx.strokeStyle = '#D6D3D1';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(PAD, y, CONTENT_W, msgBoxH, 12);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#292524';
    ctx.font = '400 21px "Be Vietnam Pro", sans-serif';
    msgLines.forEach((line, idx) => {
      ctx.fillText(line, PAD + 24, y + 40 + idx * 32);
    });
    y += msgBoxH + 34;
  }

  // Signature block
  ensureSpace(190);
  y += 26;
  ctx.fillStyle = '#57534E';
  ctx.font = '500 22px "Be Vietnam Pro", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('Ý kiến Quý Phụ huynh', PAD + 260, y);
  ctx.fillText('Giáo viên phụ trách', W - PAD - 260, y);
  ctx.font = 'italic 19px "Be Vietnam Pro", sans-serif';
  ctx.fillText('(Ký và ghi rõ họ tên)', PAD + 260, y + 32);
  ctx.fillText('(Ký và ghi rõ họ tên)', W - PAD - 260, y + 32);

  ctx.fillStyle = '#1C1917';
  ctx.font = '700 24px "Be Vietnam Pro", sans-serif';
  ctx.fillText(teacherName, W - PAD - 260, y + 136);
  ctx.textAlign = 'left';

  // Assemble PDF pages
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  pages.forEach((canvas, index) => {
    if (index > 0) pdf.addPage();
    const imgData = canvas.toDataURL('image/jpeg', 0.94);
    pdf.addImage(imgData, 'JPEG', 0, 0, 210, 297);
  });

  const fileName = `BaoCaoHocTap_${slugifyFileName(student.fullName)}_${classroom.name}.pdf`;
  pdf.save(fileName);
}

export interface BatchSlipStudentItem {
  student: Student;
  grades: GradeRecord[];
  attendanceSummary: string;
  positiveCount: number;
  negativeCount: number;
  teacherNote: string;
}

/**
 * Batch print 2 compact parent grade & attendance slips per A4 portrait page
 * with a clean dashed cut-line down the middle — ideal for parent-teacher meetings.
 */
export async function exportBatchParentSlipsPdf(params: {
  schoolConfig: SchoolConfig;
  classroom: Classroom;
  subjects: Subject[];
  items: BatchSlipStudentItem[];
  periodLabel: string;
  teacherName: string;
}): Promise<void> {
  const { schoolConfig, classroom, subjects, items, periodLabel, teacherName } = params;
  if (items.length === 0) return;

  if (typeof document !== 'undefined' && document.fonts) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore
    }
  }

  const W = 1588;
  const H = 2246;
  const HALF_H = Math.floor(H / 2);
  const PAD_X = 76;
  const CONTENT_W = W - PAD_X * 2;
  const primary = schoolConfig.primaryColor || '#3730A3';

  const pages: HTMLCanvasElement[] = [];

  for (let i = 0; i < items.length; i += 2) {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);

    const pair = items.slice(i, i + 2);
    pair.forEach((item, slotIdx) => {
      const originY = slotIdx === 0 ? 54 : HALF_H + 46;
      const boxH = HALF_H - 92;

      // Outer slip border
      ctx.strokeStyle = '#D6D3D1';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(PAD_X, originY, CONTENT_W, boxH, 16);
      ctx.stroke();

      // Header band
      ctx.fillStyle = primary;
      ctx.beginPath();
      ctx.roundRect(PAD_X, originY, CONTENT_W, 112, [16, 16, 0, 0]);
      ctx.fill();

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 28px "Plus Jakarta Sans", "Be Vietnam Pro", sans-serif';
      ctx.fillText(
        `PHIẾU BÁO KẾT QUẢ HỌC TẬP · LỚP ${classroom.name}`,
        PAD_X + 32,
        originY + 48,
      );
      ctx.font = '400 20px "Be Vietnam Pro", sans-serif';
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      ctx.fillText(
        `${schoolConfig.schoolName} · Năm học ${schoolConfig.academicYear} · ${periodLabel}`,
        PAD_X + 32,
        originY + 86,
      );

      let y = originY + 150;

      // Student metadata strip
      ctx.fillStyle = '#1C1917';
      ctx.font = '700 26px "Plus Jakarta Sans", "Be Vietnam Pro", sans-serif';
      ctx.fillText(`${item.student.fullName}`, PAD_X + 32, y);

      ctx.fillStyle = '#57534E';
      ctx.font = '500 20px "Be Vietnam Pro", sans-serif';
      ctx.fillText(
        `Mã HS: ${item.student.code}   |   Phụ huynh: ${item.student.parentName || '—'} (${item.student.parentPhone || '—'})`,
        PAD_X + 32,
        y + 34,
      );
      y += 66;

      // Compact grades grid (Circular 22 consistent overall average)
      const overall = getStudentOverallAverage(item.student.id, item.grades, undefined, subjects);

      ctx.fillStyle = '#FAF9F6';
      ctx.strokeStyle = '#E7E5E4';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(PAD_X + 32, y, CONTENT_W - 64, 72, 10);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#1C1917';
      ctx.font = '600 21px "Be Vietnam Pro", sans-serif';
      ctx.fillText(
        `ĐTB chung: ${overall !== null ? overall.toFixed(2) : '—'} (${getAcademicTierLabel(overall)})`,
        PAD_X + 54,
        y + 44,
      );
      ctx.fillStyle = '#57534E';
      ctx.font = '500 20px "Be Vietnam Pro", sans-serif';
      ctx.fillText(
        `Chuyên cần: ${item.attendanceSummary}`,
        PAD_X + 560,
        y + 44,
      );
      y += 96;

      // Subject pills in clean 2-col table
      const colW = Math.floor((CONTENT_W - 84) / 2);
      const displaySubjects = subjects.slice(0, 8);
      displaySubjects.forEach((sub, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const sx = PAD_X + 32 + col * (colW + 20);
        const sy = y + row * 46;

        const hk2 = item.grades.find((g) => g.subjectId === sub.id && g.term === 'HK2');
        const hk1 = item.grades.find((g) => g.subjectId === sub.id && g.term === 'HK1');
        const scoreText =
          sub.evaluationType === 'numeric'
            ? `HK1: ${hk1?.average !== null && hk1?.average !== undefined ? hk1.average.toFixed(1) : '—'}  ·  HK2: ${hk2?.average !== null && hk2?.average !== undefined ? hk2.average.toFixed(1) : '—'}`
            : `Đánh giá: ${hk2?.qualitativeResult || hk1?.qualitativeResult || '—'}`;

        ctx.fillStyle = '#292524';
        ctx.font = '600 20px "Be Vietnam Pro", sans-serif';
        ctx.fillText(sub.name, sx, sy + 24);
        ctx.fillStyle = '#44403C';
        ctx.font = '500 19px "JetBrains Mono", monospace';
        ctx.textAlign = 'right';
        ctx.fillText(scoreText, sx + colW - 8, sy + 24);
        ctx.textAlign = 'left';

        ctx.strokeStyle = '#F5F5F4';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(sx, sy + 36);
        ctx.lineTo(sx + colW, sy + 36);
        ctx.stroke();
      });

      const subRows = Math.ceil(displaySubjects.length / 2);
      y += subRows * 46 + 22;

      // Teacher remark box
      ctx.fillStyle = '#1C1917';
      ctx.font = '700 21px "Be Vietnam Pro", sans-serif';
      ctx.fillText(
        `Nhận xét GVCN (Khen ngợi: ${item.positiveCount} · Lưu ý: ${item.negativeCount}):`,
        PAD_X + 32,
        y,
      );
      y += 28;
      ctx.fillStyle = '#44403C';
      ctx.font = '400 20px "Be Vietnam Pro", sans-serif';
      const noteLines = wrapText(ctx, item.teacherNote, CONTENT_W - 64).slice(0, 4);
      noteLines.forEach((line, li) => {
        ctx.fillText(line, PAD_X + 32, y + li * 30);
      });

      // Footer signature row inside slip
      const footY = originY + boxH - 42;
      ctx.fillStyle = '#78716C';
      ctx.font = 'italic 19px "Be Vietnam Pro", sans-serif';
      ctx.fillText('Ý kiến / Chữ ký Phụ huynh: ____________________________', PAD_X + 32, footY);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#1C1917';
      ctx.font = '600 20px "Be Vietnam Pro", sans-serif';
      ctx.fillText(`GV: ${teacherName}`, PAD_X + CONTENT_W - 32, footY);
      ctx.textAlign = 'left';
    });

    // Dashed scissors cut line between top and bottom slip
    if (pair.length === 2) {
      ctx.save();
      ctx.setLineDash([12, 10]);
      ctx.strokeStyle = '#A8A29E';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(PAD_X, HALF_H);
      ctx.lineTo(W - PAD_X, HALF_H);
      ctx.stroke();
      ctx.restore();
    }

    pages.push(canvas);
  }

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  pages.forEach((canvas, index) => {
    if (index > 0) pdf.addPage();
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, 210, 297);
  });
  pdf.save(`PhieuBaoDiem_CaLop_${classroom.name}.pdf`);
}

/**
 * Print-ready A4 Parent Meeting Sign-in & Contact Sheet for a class.
 */
export async function exportParentMeetingSignInPdf(params: {
  schoolConfig: SchoolConfig;
  classroom: Classroom;
  students: Student[];
  teacherName: string;
  meetingTitle?: string;
}): Promise<void> {
  const { schoolConfig, classroom, students, teacherName, meetingTitle } = params;
  if (students.length === 0) return;

  if (typeof document !== 'undefined' && document.fonts) {
    try {
      await document.fonts.ready;
    } catch {
      // ignore
    }
  }

  const W = 1588;
  const H = 2246;
  const PAD = 84;
  const CONTENT_W = W - PAD * 2;
  const primary = schoolConfig.primaryColor || '#3730A3';
  const rowsPerPage = 24;
  const pages: HTMLCanvasElement[] = [];

  for (let start = 0; start < students.length; start += rowsPerPage) {
    const chunk = students.slice(start, start + rowsPerPage);
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);

    let y = PAD;

    // Header
    ctx.fillStyle = '#57534E';
    ctx.font = '600 22px "Be Vietnam Pro", sans-serif';
    ctx.fillText(
      `${schoolConfig.schoolName.toUpperCase()} · NĂM HỌC ${schoolConfig.academicYear}`,
      PAD,
      y,
    );
    y += 44;

    ctx.fillStyle = '#1C1917';
    ctx.font = '700 34px "Plus Jakarta Sans", "Be Vietnam Pro", sans-serif';
    ctx.fillText(
      meetingTitle || `DANH SÁCH ĐIỂM DANH & KÝ TÊN HỌP PHỤ HUYNH — LỚP ${classroom.name}`,
      PAD,
      y,
    );
    y += 38;

    ctx.fillStyle = '#57534E';
    ctx.font = '400 21px "Be Vietnam Pro", sans-serif';
    ctx.fillText(
      `GV phụ trách: ${teacherName}   ·   Sĩ số: ${students.length} học sinh   ·   Ngày in: ${formatDisplayDate(new Date().toISOString().slice(0, 10))}`,
      PAD,
      y,
    );
    y += 38;

    // Table header
    const cols = [
      { label: 'STT', w: 74 },
      { label: 'Mã HS', w: 150 },
      { label: 'Họ và tên học sinh', w: 340 },
      { label: 'Họ tên Phụ huynh', w: 310 },
      { label: 'Số điện thoại', w: 210 },
      { label: 'Ký tên', w: 170 },
      { label: 'Ghi chú', w: CONTENT_W - (74 + 150 + 340 + 310 + 210 + 170) },
    ];

    ctx.fillStyle = primary;
    ctx.fillRect(PAD, y, CONTENT_W, 56);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = '700 20px "Be Vietnam Pro", sans-serif';
    let cx = PAD;
    cols.forEach((col) => {
      ctx.fillText(col.label, cx + 12, y + 36);
      cx += col.w;
    });
    y += 56;

    // Rows
    const rowH = 68;
    chunk.forEach((s, idx) => {
      if (idx % 2 === 1) {
        ctx.fillStyle = '#FAF9F6';
        ctx.fillRect(PAD, y, CONTENT_W, rowH);
      }
      ctx.strokeStyle = '#D6D3D1';
      ctx.lineWidth = 1;
      ctx.strokeRect(PAD, y, CONTENT_W, rowH);

      let rx = PAD;
      const values = [
        String(start + idx + 1),
        s.code,
        s.fullName,
        s.parentName || '',
        s.parentPhone || '',
        '',
        '',
      ];
      values.forEach((val, ci) => {
        if (ci > 0) {
          ctx.beginPath();
          ctx.moveTo(rx, y);
          ctx.lineTo(rx, y + rowH);
          ctx.stroke();
        }
        ctx.fillStyle = ci === 2 ? '#1C1917' : '#44403C';
        ctx.font = ci === 2 ? '600 20px "Be Vietnam Pro", sans-serif' : '400 19px "Be Vietnam Pro", sans-serif';
        ctx.fillText(val.slice(0, 28), rx + 12, y + 42);
        rx += cols[ci].w;
      });
      y += rowH;
    });

    pages.push(canvas);
  }

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  pages.forEach((canvas, index) => {
    if (index > 0) pdf.addPage();
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.93), 'JPEG', 0, 0, 210, 297);
  });
  pdf.save(`BangKyTen_HopPhuHuynh_Lop_${classroom.name}.pdf`);
}

