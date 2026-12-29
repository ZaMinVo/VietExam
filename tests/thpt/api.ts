// Chữ ký theo openspec/changes/add-thpt-answer-sheets. Nạp lúc chạy để mỗi Scenario tự đỏ khi chưa có mã.
export type Point = { x: number; y: number };
export type Box = { x: number; y: number; width: number; height: number };
export type Mark = Point & { size: number };
export type Label = "A" | "B" | "C" | "D";
export type TF = "D" | "S";

export interface Layout {
  templateId: number;
  page: { width: number; height: number };
  markers: Mark[];
  checkMarks: Mark[];
  codeCells: (Mark & { filled: boolean })[];
  studentCode: Point[][];
  variantCode: Point[][];
  part1: { position: number; bubbles: Point[] }[];
  part2: { position: number; rows: Point[][] }[];
  part3: { position: number; columns: { chars: ArrayLike<string>; points: Point[] }[] }[];
  essay: { whole: Point[]; frac: Point[] } | null;
  bubbleRadius: number;
  bubbleStroke: number;
  texts: (Point & { text: string; size: number; align: "left" | "center" | "right" })[];
  boxes: Box[];
  writeBoxes: { student: Box[]; variant: Box[] };
}

export interface CodeRead {
  value: string | null;
  uncertain: boolean;
}
type Doubt = { uncertain: boolean; reason?: string };

export interface Scanned {
  templateId: number;
  studentCode: CodeRead;
  variantCode: CodeRead;
  part1: ({ position: number; value: Label | null } & Doubt)[];
  part2: { position: number; statements: ({ value: TF | null } & Doubt)[] }[];
  part3: ({ position: number; value: string | null } & Doubt)[];
  essay: ({ points100: number | null } & Doubt) | null;
  blocked: boolean;
  corners: Point[];
}

export type ExamRead = { ok: true; sheet: Scanned } | { ok: false; error: { code: string; message: string } };

export interface ExamKey {
  part1: Label[];
  part2: TF[][];
  part3: string[];
}
export interface Confirmed {
  studentCode: string;
  variantCode: string;
  part1: (Label | null)[];
  part2: (TF | null)[][];
  part3: (string | null)[];
  essayPoints100: number | null;
}
export interface Score {
  part1: number;
  part2: number;
  part3: number;
  essay: number;
  total: number;
}

const load = async <T>(path: string): Promise<T> => (await import(/* @vite-ignore */ path)) as T;

export const layoutApi = () =>
  load<{
    examSheetLayout: (id: number) => Layout;
    EXAM_TEMPLATE_IDS: readonly number[];
    EXAM_TEMPLATES: readonly { id: number; name: string; part1: number; part2: number; part3: number; essay: boolean }[];
  }>("@vietexam/core/omr/layout");

export const readApi = () => load<{ readExamSheet: (image: unknown) => ExamRead }>("@vietexam/core/omr/read");

export const gradeApi = () =>
  load<{
    gradeExamSheet: (templateId: number, key: ExamKey, sheet: Confirmed) => Score;
    normalizeShortAnswer: (text: string) => string | null;
  }>("@vietexam/core/omr/grade");

export const csvApi = () =>
  load<{ paperScoresCsv: (rows: { studentCode: string; variantCode: string; score: Score }[]) => string }>(
    "@vietexam/core/export/paper-csv",
  );

/** Bảng mẫu trong đặc tả: số câu I, II, III và ô tự luận. */
export const TEMPLATES = [
  [51, 12, 4, 6, false],
  [52, 18, 4, 6, false],
  [53, 24, 4, 0, false],
  [54, 12, 2, 4, true],
  [55, 12, 4, 0, true],
  [56, 0, 8, 0, false],
  [57, 0, 0, 10, false],
] as const;
export const IDS = TEMPLATES.map((t) => t[0]);
