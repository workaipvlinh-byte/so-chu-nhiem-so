import { readSheet } from 'read-excel-file/browser';
import writeXlsxFile, { type Row } from 'write-excel-file/browser';
import type { AcademicTerm, Classroom, GradeRecord, Student, Subject } from '../types';
import { computeWeightedAverage } from './grades';

function sanitizeCellString(val: unknown, maxLen = 180): string {
  if (val === undefined || val === null) return '';
  if (val instanceof Date) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  return String(val).replace(/[\u0000-\u001F]/g, '').trim().slice(0, maxLen);
}

function parseCsvRows(text: string): Record<string, string>[] {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];

  const splitLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitLine(lines[0]);
  return lines.slice(1).map((line) => {
    const cols = splitLine(line);
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = cols[idx] ?? '';
    });
    return obj;
  });
}

async function readTabularFile(file: File): Promise<Record<string, unknown>[]> {
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Tệp vượt quá giới hạn 5MB.');
  }
  if (file.name.toLowerCase().endsWith('.csv')) {
    const text = await file.text();
    return parseCsvRows(text);
  }
  const rows = await readSheet(file);
  if (!rows || rows.length < 2) {
    throw new Error('Không tìm thấy dữ liệu hợp lệ trong trang tính.');
  }
  const headers = rows[0].map((h) => sanitizeCellString(h, 80));
  return rows.slice(1).map((row) => {
    const obj: Record<string, unknown> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = row[idx] ?? '';
    });
    return obj;
  });
}

export async function exportStudentsToExcel(students: Student[], classroom: Classroom) {
  const headerRow: Row = [
    { value: 'STT', fontWeight: 'bold' },
    { value: 'Mã HS', fontWeight: 'bold' },
    { value: 'Họ và tên', fontWeight: 'bold' },
    { value: 'Giới tính', fontWeight: 'bold' },
    { value: 'Ngày sinh (YYYY-MM-DD)', fontWeight: 'bold' },
    { value: 'Họ tên phụ huynh', fontWeight: 'bold' },
    { value: 'SĐT / Zalo phụ huynh', fontWeight: 'bold' },
    { value: 'Email phụ huynh', fontWeight: 'bold' },
    { value: 'Ghi chú', fontWeight: 'bold' },
  ];

  const dataRows: Row[] = students.map((s, idx) => [
    { type: Number, value: idx + 1 },
    { type: String, value: s.code },
    { type: String, value: s.fullName },
    { type: String, value: s.gender },
    { type: String, value: s.dob },
    { type: String, value: s.parentName },
    { type: String, value: s.parentPhone },
    { type: String, value: s.parentEmail },
    { type: String, value: s.note },
  ]);

  await writeXlsxFile([headerRow, ...dataRows], {
    columns: [
      { width: 6 },
      { width: 14 },
      { width: 24 },
      { width: 10 },
      { width: 20 },
      { width: 24 },
      { width: 20 },
      { width: 26 },
      { width: 30 },
    ],
    sheet: `Lop_${classroom.name}`,
  }).toFile(`DanhSachHocSinh_Lop_${classroom.name}.xlsx`);
}

export async function downloadStudentTemplate(classroom: Classroom) {
  const headerRow: Row = [
    { value: 'Mã HS', fontWeight: 'bold' },
    { value: 'Họ và tên', fontWeight: 'bold' },
    { value: 'Giới tính', fontWeight: 'bold' },
    { value: 'Ngày sinh (YYYY-MM-DD)', fontWeight: 'bold' },
    { value: 'Họ tên phụ huynh', fontWeight: 'bold' },
    { value: 'SĐT / Zalo phụ huynh', fontWeight: 'bold' },
    { value: 'Email phụ huynh', fontWeight: 'bold' },
    { value: 'Ghi chú', fontWeight: 'bold' },
  ];

  const sampleRow: Row = [
    { type: String, value: `HS${classroom.name}-01` },
    { type: String, value: 'Nguyễn Minh An' },
    { type: String, value: 'Nữ' },
    { type: String, value: '2013-05-15' },
    { type: String, value: 'Chị Nguyễn Lan Hương' },
    { type: String, value: '0912345678' },
    { type: String, value: 'phuhuynh@example.com' },
    { type: String, value: 'Học sinh tiêu biểu' },
  ];

  await writeXlsxFile([headerRow, sampleRow], {
    columns: [
      { width: 14 },
      { width: 24 },
      { width: 10 },
      { width: 20 },
      { width: 24 },
      { width: 20 },
      { width: 26 },
      { width: 28 },
    ],
    sheet: 'Mau_HocSinh',
  }).toFile(`Mau_NhapHocSinh_Lop_${classroom.name}.xlsx`);
}

export interface ParsedStudentRow {
  code: string;
  fullName: string;
  gender: 'Nam' | 'Nữ';
  dob: string;
  parentName: string;
  parentPhone: string;
  parentEmail: string;
  note: string;
}

export async function parseStudentsExcel(file: File): Promise<ParsedStudentRow[]> {
  const rawRows = await readTabularFile(file);

  const parsed: ParsedStudentRow[] = [];
  for (let i = 0; i < rawRows.length; i++) {
    const r = rawRows[i];
    const fullName = sanitizeCellString(
      r['Họ và tên'] ?? r['Ho va ten'] ?? r['Họ tên'] ?? r['fullName'] ?? r['Tên học sinh'],
      120,
    );
    if (!fullName) continue;

    const code =
      sanitizeCellString(r['Mã HS'] ?? r['Ma HS'] ?? r['code'] ?? r['Mã học sinh'], 32) ||
      `HS-IMP-${i + 1}`;
    const rawGender = sanitizeCellString(r['Giới tính'] ?? r['Gioi tinh'] ?? r['gender'], 12).toLowerCase();
    const gender: 'Nam' | 'Nữ' = rawGender === 'nam' || rawGender === 'male' ? 'Nam' : 'Nữ';
    const dob =
      sanitizeCellString(r['Ngày sinh (YYYY-MM-DD)'] ?? r['Ngày sinh'] ?? r['dob'], 20) ||
      '2013-01-01';
    const parentName = sanitizeCellString(
      r['Họ tên phụ huynh'] ?? r['Phụ huynh'] ?? r['parentName'],
      120,
    );
    const parentPhone = sanitizeCellString(
      r['SĐT / Zalo phụ huynh'] ?? r['SĐT phụ huynh'] ?? r['SĐT'] ?? r['parentPhone'],
      24,
    );
    const parentEmail = sanitizeCellString(
      r['Email phụ huynh'] ?? r['Email'] ?? r['parentEmail'],
      120,
    );
    const note = sanitizeCellString(r['Ghi chú'] ?? r['note'], 240);

    parsed.push({
      code,
      fullName,
      gender,
      dob,
      parentName,
      parentPhone,
      parentEmail,
      note,
    });
  }

  if (parsed.length === 0) {
    throw new Error('Không đọc được dòng học sinh nào. Hãy kiểm tra cột "Họ và tên" theo tệp mẫu.');
  }
  return parsed;
}

export async function exportGradesToExcel(
  students: Student[],
  grades: GradeRecord[],
  classroom: Classroom,
  subject: Subject,
  term: AcademicTerm,
) {
  const headerRow: Row = [
    { value: 'STT', fontWeight: 'bold' },
    { value: 'Mã HS', fontWeight: 'bold' },
    { value: 'Họ và tên', fontWeight: 'bold' },
    ...subject.criteria.map((c) => ({
      value: subject.evaluationType === 'numeric' ? `${c.name} (HS ${c.weight})` : c.name,
      fontWeight: 'bold' as const,
    })),
    {
      value: subject.evaluationType === 'numeric' ? 'Điểm TB' : 'Xếp loại',
      fontWeight: 'bold' as const,
    },
  ];

  const dataRows: Row[] = students.map((student, idx) => {
    const record = grades.find(
      (g) => g.studentId === student.id && g.subjectId === subject.id && g.term === term,
    );
    const criteriaCells: Row = subject.criteria.map((c) => {
      const val = record?.scores?.[c.id];
      if (subject.evaluationType === 'numeric' && typeof val === 'number') {
        return { type: Number, value: val };
      }
      return { type: String, value: val !== undefined && val !== null ? String(val) : '' };
    });

    const summaryCell =
      subject.evaluationType === 'numeric'
        ? record?.average !== null && record?.average !== undefined
          ? { type: Number, value: record.average }
          : { type: String, value: '' }
        : { type: String, value: record?.qualitativeResult ?? '' };

    return [
      { type: Number, value: idx + 1 },
      { type: String, value: student.code },
      { type: String, value: student.fullName },
      ...criteriaCells,
      summaryCell,
    ];
  });

  await writeXlsxFile([headerRow, ...dataRows], {
    sheet: `${classroom.name}_${subject.code}`,
  }).toFile(`BangDiem_${classroom.name}_${subject.code}_${term}.xlsx`);
}

export async function downloadGradeTemplate(
  students: Student[],
  classroom: Classroom,
  subject: Subject,
  term: AcademicTerm,
) {
  const headerRow: Row = [
    { value: 'Mã HS', fontWeight: 'bold' },
    { value: 'Họ và tên', fontWeight: 'bold' },
    ...subject.criteria.map((c) => ({
      value: subject.evaluationType === 'numeric' ? `${c.name} (HS ${c.weight})` : c.name,
      fontWeight: 'bold' as const,
    })),
    ...(subject.evaluationType === 'qualitative'
      ? [{ value: 'Xếp loại', fontWeight: 'bold' as const }]
      : []),
  ];

  const dataRows: Row[] = students.map((s) => [
    { type: String, value: s.code },
    { type: String, value: s.fullName },
    ...subject.criteria.map(() => ({
      type: String,
      value: subject.evaluationType === 'numeric' ? '' : 'Đạt',
    })),
    ...(subject.evaluationType === 'qualitative' ? [{ type: String, value: 'Đạt' }] : []),
  ]);

  await writeXlsxFile([headerRow, ...dataRows], {
    sheet: `Mau_${subject.code}`,
  }).toFile(`Mau_NhapDiem_${classroom.name}_${subject.code}_${term}.xlsx`);
}

export interface ParsedGradeImportRow {
  studentId: string;
  studentCode: string;
  studentName: string;
  scores: Record<string, number | string>;
  average: number | null;
  qualitativeResult: 'Tốt' | 'Đạt' | 'Chưa đạt' | null;
}

export async function parseGradesExcel(
  file: File,
  classStudents: Student[],
  subject: Subject,
): Promise<{ matched: ParsedGradeImportRow[]; unmatchedNames: string[] }> {
  const rawRows = await readTabularFile(file);

  const matched: ParsedGradeImportRow[] = [];
  const unmatchedNames: string[] = [];

  for (const r of rawRows) {
    const code = sanitizeCellString(r['Mã HS'] ?? r['Ma HS'] ?? r['code'], 40);
    const name = sanitizeCellString(r['Họ và tên'] ?? r['Ho va ten'] ?? r['Họ tên'], 120);
    if (!code && !name) continue;

    const student = classStudents.find(
      (s) =>
        (code && s.code.toLowerCase() === code.toLowerCase()) ||
        (name && s.fullName.toLowerCase() === name.toLowerCase()),
    );
    if (!student) {
      unmatchedNames.push(name || code);
      continue;
    }

    const scores: Record<string, number | string> = {};
    const keys = Object.keys(r);

    for (const c of subject.criteria) {
      const exactKey = `${c.name} (HS ${c.weight})`;
      const matchedKey =
        keys.find((k) => k.trim().toLowerCase() === exactKey.toLowerCase()) ||
        keys.find((k) => k.trim().toLowerCase() === c.name.toLowerCase()) ||
        keys.find((k) => k.trim().toLowerCase().startsWith(c.name.toLowerCase()));

      if (matchedKey) {
        const rawVal = r[matchedKey];
        if (rawVal !== '' && rawVal !== null && rawVal !== undefined) {
          if (subject.evaluationType === 'numeric') {
            const num = parseFloat(String(rawVal).replace(',', '.'));
            if (!Number.isNaN(num) && num >= 0 && num <= c.maxScore) {
              scores[c.id] = Math.round(num * 100) / 100;
            }
          } else {
            scores[c.id] = sanitizeCellString(rawVal, 30);
          }
        }
      }
    }

    const average = computeWeightedAverage(scores, subject);
    let qualitativeResult: 'Tốt' | 'Đạt' | 'Chưa đạt' | null = null;
    if (subject.evaluationType === 'qualitative') {
      const rawQ = sanitizeCellString(r['Xếp loại'] ?? r['Đánh giá'] ?? r['Kết quả'], 30).toLowerCase();
      if (rawQ.includes('tốt') || rawQ.includes('tot')) qualitativeResult = 'Tốt';
      else if (rawQ.includes('chưa') || rawQ.includes('chua')) qualitativeResult = 'Chưa đạt';
      else qualitativeResult = 'Đạt';
    }

    matched.push({
      studentId: student.id,
      studentCode: student.code,
      studentName: student.fullName,
      scores,
      average,
      qualitativeResult,
    });
  }

  return { matched, unmatchedNames };
}

export interface YearEndExcelRow {
  studentCode: string;
  studentName: string;
  hk1Overall: number | null;
  hk2Overall: number | null;
  annualOverall: number | null;
  rating: string;
  attendanceSummary: string;
  comment: string;
}

export async function exportYearEndSummaryToExcel(
  rows: YearEndExcelRow[],
  classroom: Classroom,
  academicYear: string,
): Promise<void> {
  const headerRow: Row = [
    { value: 'STT', fontWeight: 'bold' },
    { value: 'Mã HS', fontWeight: 'bold' },
    { value: 'Họ và tên', fontWeight: 'bold' },
    { value: 'ĐTB HK1', fontWeight: 'bold' },
    { value: 'ĐTB HK2', fontWeight: 'bold' },
    { value: 'ĐTB Cả năm', fontWeight: 'bold' },
    { value: 'Xếp loại TT22', fontWeight: 'bold' },
    { value: 'Chuyên cần', fontWeight: 'bold' },
    { value: 'Nhận xét học bạ', fontWeight: 'bold' },
  ];

  const dataRows: Row[] = rows.map((r, idx) => [
    { type: Number, value: idx + 1 },
    { type: String, value: r.studentCode },
    { type: String, value: r.studentName },
    { type: Number, value: r.hk1Overall ?? undefined },
    { type: Number, value: r.hk2Overall ?? undefined },
    { type: Number, value: r.annualOverall ?? undefined },
    { type: String, value: r.rating },
    { type: String, value: r.attendanceSummary },
    { type: String, value: r.comment },
  ]);

  await writeXlsxFile([headerRow, ...dataRows], {
    columns: [
      { width: 6 },
      { width: 14 },
      { width: 24 },
      { width: 10 },
      { width: 10 },
      { width: 12 },
      { width: 16 },
      { width: 24 },
      { width: 58 },
    ],
    sheet: `TongKet_${classroom.name}`,
  }).toFile(`TongKet_HocBa_Lop_${classroom.name}_${academicYear.replace(/[^0-9]/g, '')}.xlsx`);
}

