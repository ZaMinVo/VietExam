// API of the answer-sheet reader (ADR 0006). The web app builds the print page and the
// "Chấm phiếu" screen from these types. All layout lengths are millimetres on A4.

export type AnswerLabel = "A" | "B" | "C" | "D";

export interface Point {
  x: number;
  y: number;
}

/** A solid black square, given by its centre and side. */
export interface SquareMark extends Point {
  size: number;
}

export interface SheetText extends Point {
  text: string;
  /** Font height in mm. `x` is the text anchor, `y` its vertical centre. */
  size: number;
  align: "left" | "center" | "right";
}

export interface SheetLayout {
  page: { width: number; height: number };
  questionCount: number;
  /** Top-left, top-right, bottom-right, bottom-left. Print solid black. */
  markers: SquareMark[];
  /** Small squares inside the sheet that show how the paper bends. Print solid black, like the markers. */
  checkMarks: SquareMark[];
  /** Tells the reader the question count and which way is up. Print `filled` cells solid black, others not at all. */
  codeCells: (SquareMark & { filled: boolean })[];
  /** 6 columns (left to right) of 10 bubbles, digit = index. */
  studentCode: Point[][];
  /** 3 columns, same shape. */
  variantCode: Point[][];
  answers: { position: number; bubbles: (Point & { label: AnswerLabel })[] }[];
  /** Print bubbles as empty black circles with this radius and line width; nothing inside. */
  bubbleRadius: number;
  bubbleStroke: number;
  texts: SheetText[];
}

/** What a canvas `ImageData` is: RGBA, 4 bytes per pixel. */
export interface ImageLike {
  width: number;
  height: number;
  data: Uint8ClampedArray | Uint8Array;
}

/**
 * Why a mark needs a teacher. faint: a light or partial mark, or ink in or around a bubble; multiple: two or more full marks;
 * erased: one full mark plus a trace in another bubble; missing: a code column left empty;
 * unaligned: the printed bubble is not where expected (bent paper, a stain or something covering it).
 */
export type DoubtReason = "faint" | "multiple" | "erased" | "missing" | "unaligned";

export interface DigitRead {
  /** Best guess, or null when there is none. Trust it only when `uncertain` is false. */
  digit: number | null;
  uncertain: boolean;
  reason?: DoubtReason;
}

export interface CodeRead {
  /** The digits as printed, leading zeros kept; null when any column has no guess. */
  value: string | null;
  uncertain: boolean;
  digits: DigitRead[];
}

export interface AnswerRead {
  position: number;
  /** Best guess; null means blank when `uncertain` is false. */
  selected: AnswerLabel | null;
  uncertain: boolean;
  reason?: DoubtReason;
  /** Darkness of A–D, 0 (paper) to 1 (black), for the review screen. */
  fills: [number, number, number, number];
}

export interface ScannedSheet {
  questionCount: number;
  studentCode: CodeRead;
  variantCode: CodeRead;
  answers: AnswerRead[];
  /** SBD or mã đề is not certain: do not grade until the teacher confirms them. */
  blocked: boolean;
  /** Marker centres in image pixels, in layout order (top-left first), for overlays and thumbnails. */
  corners: Point[];
}

export type ReadErrorCode = "BAD_IMAGE" | "MARKERS_NOT_FOUND" | "SHEET_NOT_FLAT" | "MULTIPLE_SHEETS" | "WRONG_SHEET";

export type ReadResult =
  | { ok: true; sheet: ScannedSheet }
  /** `message` is a Vietnamese sentence for the teacher. */
  | { ok: false; error: { code: ReadErrorCode; message: string } };

/** A sheet the teacher (or a certain read) has settled; only these become attempt events. */
export interface ConfirmedSheet {
  studentCode: string;
  variantCode: string;
  /** Index 0 is question 1; null is blank. Length = the sheet's question count. */
  answers: (AnswerLabel | null)[];
}

// THPT and periodic-test sheets, templates 51–57 (openspec change add-thpt-answer-sheets).

export type TrueFalse = "D" | "S";

export interface Box extends Point {
  width: number;
  height: number;
}

export interface ExamTemplate {
  id: number;
  /** Printed title. */
  name: string;
  /** Question counts of parts I (A–D), II (Đ/S) and III (short answer). */
  part1: number;
  part2: number;
  part3: number;
  essay: boolean;
}

export interface ExamSheetLayout {
  templateId: number;
  page: SheetLayout["page"];
  markers: SquareMark[];
  checkMarks: SquareMark[];
  codeCells: SheetLayout["codeCells"];
  studentCode: Point[][];
  variantCode: Point[][];
  /** A–D. */
  part1: { position: number; bubbles: Point[] }[];
  /** Statements a–d, each [Đ, S]. */
  part2: { position: number; rows: Point[][] }[];
  /** Four columns; `chars[k]` belongs to `points[k]`. */
  part3: { position: number; columns: { chars: string[]; points: Point[] }[] }[];
  /** The teacher's essay mark: whole points 0–3, then 00, 25, 50, 75. */
  essay: { whole: Point[]; frac: Point[] } | null;
  bubbleRadius: number;
  bubbleStroke: number;
  texts: SheetText[];
  boxes: Box[];
  /** Where the student writes the digits by hand; the reader never samples them. */
  writeBoxes: { student: Box[]; variant: Box[] };
}

/** "format": the filled bubbles do not make a number, or an essay mark above 3. */
export type ExamDoubtReason = DoubtReason | "format";

export interface ExamItem<T> {
  value: T | null;
  uncertain: boolean;
  reason?: ExamDoubtReason;
}

export interface ScannedExamSheet {
  templateId: number;
  studentCode: CodeRead;
  variantCode: CodeRead;
  part1: (ExamItem<AnswerLabel> & { position: number })[];
  part2: { position: number; statements: ExamItem<TrueFalse>[] }[];
  part3: (ExamItem<string> & { position: number })[];
  /** null for a template without an essay mark. */
  essay: { points100: number | null; uncertain: boolean; reason?: ExamDoubtReason } | null;
  /** SBD or mã đề is not certain. */
  blocked: boolean;
  corners: Point[];
}
