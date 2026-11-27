import type { LogSentiment, ParentMessageTone } from '../src/types/index.ts';

const URGENT_KEYWORDS = [
  'đánh nhau',
  'xô xát',
  'bạo lực',
  'bắt nạt',
  'đe dọa',
  'bỏ tiết',
  'trốn học',
  'tự ý ra khỏi lớp',
  'tự ý rời lớp',
  'vắng không phép',
  'ngất',
  'chấn thương',
  'khủng hoảng',
  'gục xuống bàn',
  'tránh giao tiếp',
  'gian lận',
  '3 buổi liên tiếp',
  'nhiều buổi liên tiếp',
];

const NEGATIVE_KEYWORDS = [
  'nói chuyện riêng',
  'mất tập trung',
  'chưa tập trung',
  'không làm bài',
  'thiếu bài tập',
  'chưa hoàn thành',
  'quên vở',
  'quên sách',
  'đi muộn',
  'ngủ gật',
  'dùng điện thoại',
  'sử dụng điện thoại',
  'vi phạm',
  'ồn ào',
  'chưa thuộc bài',
  'nghịch',
  'mất trật tự',
  'trễ giờ',
  'mệt mỏi',
];

const POSITIVE_KEYWORDS = [
  'phát biểu',
  'tích cực',
  'giúp đỡ',
  'xuất sắc',
  'điểm cao',
  'tiến bộ',
  'chăm ngoan',
  'chủ động',
  'sáng tạo',
  'tự giác',
  'cẩn thận',
  'gọn gàng',
  'trách nhiệm',
  'xung phong',
  'giải đúng',
  'nhiệt tình',
  'hoàn thành tốt',
  'gương mẫu',
  'tuyên dương',
];

export function classifyDailyLogLocally(content: string): {
  sentiment: LogSentiment;
  urgentAction: boolean;
  urgencyReason: string;
  category: string;
  suggestedAction: string;
} {
  const lower = content.toLowerCase();

  const matchedUrgent = URGENT_KEYWORDS.find((kw) => lower.includes(kw));
  const negativeHits = NEGATIVE_KEYWORDS.filter((kw) => lower.includes(kw));
  const positiveHits = POSITIVE_KEYWORDS.filter((kw) => lower.includes(kw));

  if (matchedUrgent) {
    const isSafety =
      lower.includes('đánh') ||
      lower.includes('bắt nạt') ||
      lower.includes('bỏ tiết') ||
      lower.includes('rời lớp') ||
      lower.includes('ra khỏi lớp') ||
      lower.includes('vắng không phép');
    return {
      sentiment: 'negative',
      urgentAction: true,
      urgencyReason: `Phát hiện dấu hiệu ưu tiên cao ("${matchedUrgent}") — bộ quy tắc nội bộ LAN đề xuất xử lý sớm trong ngày.`,
      category: isSafety ? 'Chuyên cần & An toàn' : 'Tâm lý & Hỗ trợ',
      suggestedAction:
        'GVCN trao đổi riêng với học sinh ngay trong ngày và liên hệ trực tiếp phụ huynh để phối hợp hỗ trợ kịp thời.',
    };
  }

  if (negativeHits.length > positiveHits.length) {
    const isHomework =
      lower.includes('bài tập') || lower.includes('quên vở') || lower.includes('chưa thuộc');
    const isDiscipline =
      lower.includes('nói chuyện') || lower.includes('ồn') || lower.includes('tập trung');
    return {
      sentiment: 'negative',
      urgentAction: false,
      urgencyReason: 'Phân loại nội bộ (LAN): Cần nhắc nhở nhẹ và theo dõi trong tuần.',
      category: isHomework
        ? 'Ý thức học tập'
        : isDiscipline
          ? 'Kỷ luật lớp học'
          : 'Nề nếp rèn luyện',
      suggestedAction: isHomework
        ? 'Kiểm tra lại vở bài tập vào buổi học kế tiếp và nhắn phụ huynh nhắc em hoàn thành bài ở nhà.'
        : 'Nhắc nhở nhẹ nhàng cuối tiết, khuyến khích em tập trung hơn trong các buổi học tiếp theo.',
    };
  }

  if (positiveHits.length > 0) {
    const isSpeaking = lower.includes('phát biểu') || lower.includes('thuyết trình');
    return {
      sentiment: 'positive',
      urgentAction: false,
      urgencyReason: 'Phân loại nội bộ (LAN): Ghi nhận tích cực, khích lệ tinh thần học tập.',
      category: isSpeaking ? 'Phát biểu tích cực' : 'Ý thức & Thành tích tốt',
      suggestedAction:
        'Tuyên dương trước lớp trong tiết sinh hoạt tuần và chia sẻ tin vui tới phụ huynh.',
    };
  }

  return {
    sentiment: 'neutral',
    urgentAction: false,
    urgencyReason: 'Phân loại nội bộ (LAN): Ghi nhận thông tin theo dõi thường kỳ.',
    category: 'Ghi nhận chung',
    suggestedAction: 'Lưu vào sổ theo dõi tuần của lớp để tổng hợp cuối kỳ.',
  };
}

export function draftParentMessageLocally(payload: {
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
}): { subject: string; message: string; highlights: string[] } {
  const parent = payload.parentName || 'Quý phụ huynh';
  const period = payload.periodLabel || 'Tuần học vừa qua';

  const subject =
    payload.tone === 'praise'
      ? `Khen ngợi tinh thần học tập của em ${payload.studentName} — Lớp ${payload.className}`
      : payload.tone === 'urgent'
        ? `Trao đổi phối hợp hỗ trợ em ${payload.studentName} — Lớp ${payload.className}`
        : `Thông báo tình hình học tập ${period} của em ${payload.studentName} (${payload.className})`;

  const lines: string[] = [
    `Kính chào ${parent},`,
    '',
    `Thầy/Cô ${payload.teacherName} (${payload.schoolName}) xin gửi tới gia đình cập nhật tình hình học tập và rèn luyện của em ${payload.studentName} (Lớp ${payload.className}) trong ${period.toLowerCase()}.`,
  ];

  if (payload.averageScore && payload.averageScore !== 'Chưa tổng kết') {
    lines.push(
      `• Kết quả học tập hiện tại: Điểm trung bình chung đạt ${payload.averageScore}${
        payload.subjectSummary ? ` (${payload.subjectSummary})` : ''
      }.`,
    );
  }

  if (payload.positiveLogs.length > 0) {
    lines.push(`• Điểm tích cực nổi bật: ${payload.positiveLogs.slice(0, 2).join('; ')}.`);
  }

  if (payload.negativeLogs.length > 0) {
    lines.push(`• Nội dung cần lưu ý thêm: ${payload.negativeLogs.slice(0, 2).join('; ')}.`);
  }

  if (payload.customNote) {
    lines.push(`• Ghi chú từ giáo viên: ${payload.customNote}`);
  }

  lines.push('');
  if (payload.tone === 'praise') {
    lines.push(
      `Nhà trường rất vui mừng trước sự cố gắng của em ${payload.studentName}. Rất mong gia đình tiếp tục động viên để em phát huy tinh thần học tập tích cực này.`,
    );
  } else if (payload.tone === 'urgent') {
    lines.push(
      `Rất mong ${parent} thu xếp thời gian trao đổi sớm cùng giáo viên để gia đình và nhà trường kịp thời đồng hành, hỗ trợ em ổn định học tập và nề nếp.`,
    );
  } else {
    lines.push(
      `Rất mong gia đình cùng quan tâm, nhắc nhở nhẹ nhàng để em rèn thói quen tự học và tập trung hơn trong tuần tới.`,
    );
  }

  lines.push('', 'Trân trọng cảm ơn sự đồng hành của gia đình!', `GV: ${payload.teacherName}`);

  const highlights: string[] = [];
  if (payload.averageScore) highlights.push(`ĐTB hiện tại: ${payload.averageScore}`);
  if (payload.positiveLogs.length > 0)
    highlights.push(`${payload.positiveLogs.length} ghi nhận tích cực`);
  if (payload.negativeLogs.length > 0)
    highlights.push(`${payload.negativeLogs.length} mục cần gia đình phối hợp`);

  return {
    subject,
    message: lines.join('\n'),
    highlights: highlights.length > 0 ? highlights : ['Mẫu tổng hợp nội bộ (không cần Internet)'],
  };
}

export function draftParentMeetingSummaryLocally(payload: {
  className: string;
  schoolName: string;
  academicYear: string;
  teacherName: string;
  periodLabel: string;
  statsSummary: string;
  topStudents: string;
  attentionAreas: string;
}): {
  title: string;
  openingRemark: string;
  academicHighlights: string[];
  conductHighlights: string[];
  challengesAndSolutions: string[];
  upcomingGoals: string[];
  closingMessage: string;
} {
  return {
    title: `Báo cáo Sơ kết & Họp Phụ huynh Lớp ${payload.className} (${payload.periodLabel})`,
    openingRemark: `Kính thưa toàn thể quý bậc phụ huynh học sinh lớp ${payload.className}, năm học ${payload.academicYear}. Thay mặt Ban Giám Hiệu ${payload.schoolName}, giáo viên chủ nhiệm ${payload.teacherName} xin trân trọng cảm ơn quý phụ huynh đã dành thời gian tới dự buổi họp hôm nay để cùng nhìn lại chặng đường học tập và rèn luyện của các em.`,
    academicHighlights: [
      payload.statsSummary,
      `Biểu dương tinh thần học tập tiêu biểu của các em: ${payload.topStudents}.`,
      'Đa số học sinh duy trì được nhịp học tập ổn định và hoàn thành các đầu điểm đúng tiến độ.',
    ],
    conductHighlights: [
      'Tinh thần đoàn kết, hỗ trợ bạn bè trong giờ học và hoạt động tập thể được duy trì tốt.',
      'Nhiều học sinh chủ động phát biểu xây dựng bài và tham gia tích cực các tiết thực hành, thuyết trình.',
    ],
    challengesAndSolutions: [
      payload.attentionAreas,
      'Giải pháp phối hợp: Gia đình hỗ trợ kiểm tra góc học tập, giờ giấc nghỉ ngơi và giữ liên lạc thường xuyên với GVCN qua sổ theo dõi cuối tuần.',
      'Với các học sinh cần bồi dưỡng thêm, GVCN sẽ trao đổi riêng với từng gia đình để bảo đảm sự tôn trọng và khích lệ tâm lý cho các em.',
    ],
    upcomingGoals: [
      'Nâng cao ý thức tự học và hoàn thành đầy đủ bài tập về nhà trước khi đến lớp.',
      'Duy trì 100% chuyên cần đi học đúng giờ, chủ động thông báo sớm với GVCN khi có việc xin nghỉ phép.',
      'Chuẩn bị tốt kiến thức và tâm thế cho đợt kiểm tra định kỳ sắp tới.',
    ],
    closingMessage: `Một lần nữa xin chân thành cảm ơn sự tin tưởng và đồng hành của quý bậc phụ huynh lớp ${payload.className}. Kính chúc quý phụ huynh sức khỏe, bình an và chúc các em học sinh ngày càng tiến bộ!`,
  };
}
