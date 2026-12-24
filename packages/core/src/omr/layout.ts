// The printed answer sheet: A4 portrait, millimetres. The print page draws it and the reader
// samples it, so this file is the only place positions are written down.

import type { AnswerLabel, Point, SheetLayout, SheetText, SquareMark } from "./types";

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
