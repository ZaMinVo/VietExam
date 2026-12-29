// The printed answer sheet: A4 portrait, millimetres. The print page draws it and the reader
// samples it, so this file is the only place positions are written down.

import type { AnswerLabel, Box, ExamSheetLayout, ExamTemplate, Point, SheetLayout, SheetText, SquareMark } from "./types";

export const MAX_SHEET_QUESTIONS = 50;
export const ANSWER_LABELS: readonly AnswerLabel[] = ["A", "B", "C", "D"];

const PAGE = { width: 210, height: 297 };
const MARKER = 8;
const CODE_CELL = 4;
const CHECK_MARK = 4;
const ROWS_PER_COLUMN = 25;

/** 1, the question count in 6 bits, the same 6 bits inverted, 1. */
export function layoutCodeBits(questionCount: number): number[] {
  const count = Array.from({ length: 6 }, (_, i) => (questionCount >> (5 - i)) & 1);
  return [1, ...count, ...count.map((b) => 1 - b), 1];
}

export function sheetLayout(questionCount: number): SheetLayout {
  if (!Number.isInteger(questionCount) || questionCount < 1 || questionCount > MAX_SHEET_QUESTIONS) {
    throw new RangeError(`question count must be 1–${MAX_SHEET_QUESTIONS}`);
  }
  const markers: SquareMark[] = [
    { x: 12, y: 12, size: MARKER },
    { x: 198, y: 12, size: MARKER },
    { x: 198, y: 285, size: MARKER },
    { x: 12, y: 285, size: MARKER },
  ];
  const checkMarks: SquareMark[] = [80, 148, 216].flatMap((y) => [12, 96, 198].map((x) => ({ x, y, size: CHECK_MARK })));
  const codeCells = layoutCodeBits(questionCount).map((bit, i) => ({
    x: 20 + i * 6,
    y: 42,
    size: CODE_CELL,
    filled: bit === 1,
  }));

  const texts: SheetText[] = [];
  const text = (x: number, y: number, value: string, size = 3.2, align: SheetText["align"] = "center") =>
    texts.push({ x, y, text: value, size, align });
  text(105, 13, "PHIẾU TRẢ LỜI TRẮC NGHIỆM", 5.5);
  text(20, 27, "Họ và tên: ..............................................................", 3.6, "left");
  text(130, 27, "Lớp: ........................", 3.6, "left");
  text(20, 35, "Tô kín một ô cho mỗi dòng bằng bút chì hoặc bút đậm. Tẩy sạch nếu đổi đáp án.", 3, "left");

  const digitGrid = (left: number, columns: number, title: string): Point[][] => {
    text(left + ((columns - 1) * 7) / 2, 50, title, 3.6);
    for (let d = 0; d < 10; d++) text(left - 7, 64 + d * 5.6, String(d));
    return Array.from({ length: columns }, (_, c) =>
      Array.from({ length: 10 }, (_, d) => ({ x: left + c * 7, y: 64 + d * 5.6 })),
    );
  };
  const studentCode = digitGrid(40, 6, "SỐ BÁO DANH");
  const variantCode = digitGrid(130, 3, "MÃ ĐỀ");

  const answers = Array.from({ length: questionCount }, (_, i) => {
    const column = Math.floor(i / ROWS_PER_COLUMN);
    const x = 46 + column * 84;
    const y = 130 + (i % ROWS_PER_COLUMN) * 5.9;
    if (i % ROWS_PER_COLUMN === 0) ANSWER_LABELS.forEach((l, k) => text(x + k * 8, 123.5, l, 3.6));
    text(x - 6, y, String(i + 1), 3.2, "right");
    return { position: i + 1, bubbles: ANSWER_LABELS.map((label, k) => ({ label, x: x + k * 8, y })) };
  });

  return {
    page: { ...PAGE },
    questionCount,
    markers,
    checkMarks,
    codeCells,
    studentCode,
    variantCode,
    answers,
    bubbleRadius: 2.2,
    bubbleStroke: 0.35,
    texts,
  };
}

// Templates 51–57. The code row carries the template number where the 1–50 sheet carries its count.

const template = (id: number, name: string, part1: number, part2: number, part3: number, essay = false): ExamTemplate => ({
  id,
  name,
  part1,
  part2,
  part3,
  essay,
});

export const EXAM_TEMPLATES: readonly ExamTemplate[] = [
  template(51, "TOÁN (THPT)", 12, 4, 6),
  template(52, "LÝ - HOÁ - SINH - ĐỊA (THPT)", 18, 4, 6),
  template(53, "LỊCH SỬ - GDKT&PL - TIN HỌC - CÔNG NGHỆ (THPT)", 24, 4, 0),
  template(54, "KIỂM TRA ĐỊNH KỲ (CÓ TRẢ LỜI NGẮN)", 12, 2, 4, true),
  template(55, "KIỂM TRA ĐỊNH KỲ (KHÔNG TRẢ LỜI NGẮN)", 12, 4, 0, true),
  template(56, "ĐÚNG / SAI", 0, 8, 0),
  template(57, "TRẢ LỜI NGẮN", 0, 0, 10),
];
export const EXAM_TEMPLATE_IDS: readonly number[] = EXAM_TEMPLATES.map((t) => t.id);

/** As on the 1–50 sheet, but the middle column sits on the page centre, in a clear gutter. */
export const EXAM_CHECK_MARKS: readonly SquareMark[] = [80, 148, 216].flatMap((y) =>
  [12, 105, 198].map((x) => ({ x, y, size: CHECK_MARK })),
);

export function examSheetLayout(templateId: number): ExamSheetLayout {
  const t = EXAM_TEMPLATES.find((e) => e.id === templateId);
  if (!t) throw new RangeError(`template must be one of ${EXAM_TEMPLATE_IDS.join(", ")}`);
  const base = sheetLayout(1);
  const texts: SheetText[] = [];
  const boxes: Box[] = [];
  const text = (x: number, y: number, value: string, size = 3.2, align: SheetText["align"] = "center") =>
    texts.push({ x, y, text: value, size, align });

  text(105, 11, "PHIẾU TRẢ LỜI VietExam", 5.5);
  text(105, 18.5, t.name, 3.6);
  text(20, 27, "Họ và tên: ..............................................................", 3.6, "left");
  text(130, 27, "Lớp: ........................", 3.6, "left");
  text(20, 35, "Tô kín ô bằng bút chì hoặc bút đậm. Tẩy sạch nếu đổi đáp án.", 3, "left");

  const digitGrid = (left: number, columns: number, title: string): Point[][] => {
    text(left + ((columns - 1) * 7) / 2, 50, title, 3.6);
    for (let d = 0; d < 10; d++) text(left - 7, 64 + d * 5.6, String(d));
    return Array.from({ length: columns }, (_, c) => Array.from({ length: 10 }, (_, d) => ({ x: left + c * 7, y: 64 + d * 5.6 })));
  };
  const studentCode = digitGrid(40, 6, "SỐ BÁO DANH");
  const variantCode = digitGrid(128, 3, "MÃ ĐỀ");

  const writeRow = (grid: Point[][]): Box[] => grid.map((col) => ({ x: col[0]!.x - 3, y: 54, width: 6, height: 6 }));
  const writeBoxes = { student: writeRow(studentCode), variant: writeRow(variantCode) };

  let essay: ExamSheetLayout["essay"] = null;
  if (t.essay) {
    text(171, 50, "ĐIỂM TỰ LUẬN", 3.2);
    text(171, 55, "(giáo viên tô)", 2.8);
    text(165, 61, "Nguyên", 2.6);
    text(179, 61, "Lẻ", 2.6);
    const whole = [0, 1, 2, 3].map((d) => ({ x: 165, y: 68 + d * 6.5 }));
    const frac = [0, 1, 2, 3].map((d) => ({ x: 179, y: 68 + d * 6.5 }));
    whole.forEach((p, i) => text(p.x - 5, p.y, String(i), 2.8));
    frac.forEach((p, i) => text(p.x + 6, p.y, ["00", "25", "50", "75"][i]!, 2.8));
    essay = { whole, frac };
  }

  let top = 120.5;
  const part1: ExamSheetLayout["part1"] = [];
  if (t.part1) {
    text(22, top, "PHẦN I. Chọn một đáp án", 3.2, "left");
    const rows = Math.ceil(t.part1 / 4);
    const lefts = [30, 65, 128, 163];
    for (let i = 0; i < t.part1; i++) {
      const column = Math.floor(i / rows);
      const x = lefts[column]!;
      const y = top + 10 + (i % rows) * 5.6;
      if (i % rows === 0) ["A", "B", "C", "D"].forEach((l, k) => text(x + k * 7, top + 4.8, l));
      text(x - 4, y, String(i + 1), 2.8, "right");
      part1.push({ position: i + 1, bubbles: [0, 1, 2, 3].map((k) => ({ x: x + k * 7, y })) });
    }
    top += 10 + (rows - 1) * 5.6 + 7;
  }

  const part2: ExamSheetLayout["part2"] = [];
  if (t.part2) {
    if (t.part1 === 0) top = 120.5;
    text(22, top, "PHẦN II. Đúng (Đ) / Sai (S)", 3.2, "left");
    const lefts = { 2: [51, 144], 4: [36, 66, 129, 159], 8: [28, 45, 62, 79, 122, 139, 156, 173] }[t.part2]!;
    lefts.forEach((x, i) => {
      text(x + 3.25, top + 4.5, `Câu ${i + 1}`, 2.8);
      text(x, top + 8.8, "Đ", 2.8);
      text(x + 6.5, top + 8.8, "S", 2.8);
      const rows = [0, 1, 2, 3].map((r) => [{ x, y: top + 13.3 + r * 5.6 }, { x: x + 6.5, y: top + 13.3 + r * 5.6 }]);
      rows.forEach((row, r) => text(x - 4.5, row[0]!.y, "abcd"[r]!, 2.8));
      part2.push({ position: i + 1, rows });
    });
    top += 13.3 + 3 * 5.6 + 6;
  }

  const part3: ExamSheetLayout["part3"] = [];
  if (t.part3) {
    const lefts = t.part3 === 4 ? [36, 66, 128, 158] : [26.5, 50.5, 74.5, 117.5, 141.5, 165.5];
    const title = 200;
    const starts = t.part3 > 6 ? [119, title] : [title];
    text(22, starts[0]!, "PHẦN III. Trả lời ngắn", 3.2, "left");
    const chars = ["-", ",", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
    for (let i = 0; i < t.part3; i++) {
      const block = Math.floor(i / 6);
      const x0 = lefts[i % lefts.length]!;
      const y0 = starts[block]!;
      text(x0 + 9, y0 + 3.6, `Câu ${i + 1}`, 2.8);
      for (let c = 0; c < 4; c++) boxes.push({ x: x0 + c * 6 - 2.5, y: y0 + 5.6, width: 5, height: 4.2 });
      const columns = [0, 1, 2, 3].map((c) => {
        const rows = chars.map((ch, r) => ({ ch, r })).filter(({ ch }) => (ch === "-" ? c === 0 : ch === "," ? c === 1 || c === 2 : true));
        return { chars: rows.map((v) => v.ch), points: rows.map((v) => ({ x: x0 + c * 6, y: y0 + 14 + v.r * 5.5 })) };
      });
      // One label column per half: a digit beside every block sits too close to the next column.
      const first = i % lefts.length === 0 || i % lefts.length === lefts.length / 2;
      if (first) chars.forEach((ch, r) => text(x0 - 4.8, y0 + 14 + r * 5.5, ch, 2.2));
      part3.push({ position: i + 1, columns });
    }
  }

  return {
    templateId,
    page: base.page,
    markers: base.markers,
    checkMarks: EXAM_CHECK_MARKS.map((m) => ({ ...m })),
    codeCells: layoutCodeBits(templateId).map((bit, i) => ({ x: 20 + i * 6, y: 42, size: CODE_CELL, filled: bit === 1 })),
    studentCode,
    variantCode,
    part1,
    part2,
    part3,
    essay,
    bubbleRadius: 2.2,
    bubbleStroke: 0.35,
    texts,
    boxes,
    writeBoxes,
  };
}
