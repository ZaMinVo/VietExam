// Số liệu cho màn Kho đề (khung atlat, đợt 2): đếm theo chương và mức độ, màu chương, cặp gần trùng
// chưa quyết định. Hàm thuần, không đổi dữ liệu lưu.

import type { DuplicatePair, Level, Question } from "@vietexam/core/schema";
import { formatLevelLabel } from "./levels";

/** Khóa nhóm "Chưa gán", trùng giá trị ô lọc đang dùng ở BankView. */
export const UNASSIGNED = "__none__";
export const UNASSIGNED_COLOR = "#5f6d75";
/** Màu chương, đậm đủ để đặt chữ trắng (từ 4,5:1). Quá 8 chương thì quay vòng. */
export const CHAPTER_COLORS = [
  "#0f4c6b",
  "#9a3a10",
  "#1d6136",
  "#6b3fa0",
  "#7a5c00",
  "#9b2158",
  "#2f6f8f",
  "#4d5b1f",
] as const;

const LEVELS: readonly Level[] = ["nhan_biet", "thong_hieu", "van_dung"];
export type LevelKey = Level | typeof UNASSIGNED;

export interface ChapterSummary {
  key: string;
  label: string;
  count: number;
  color: string;
  levels: Record<LevelKey, number>;
}

export interface LevelSummary {
  key: LevelKey;
  label: string;
  count: number;
}

export interface BankSummary {
  total: number;
  /** false: ẩn dải màu chương. */
  hasChapters: boolean;
  /** Theo tên (số tự nhiên); "Chưa gán" ở cuối, chỉ có khi có câu. */
  chapters: ChapterSummary[];
  /** Luôn đủ bốn nhóm, kể cả nhóm 0 câu. */
  levels: LevelSummary[];
  /** Màu theo `chapterKey`, gồm cả "Chưa gán" khi có. */
  colors: ReadonlyMap<string, string>;
}

/** Khóa chương của một câu. Lọc phải so bằng hàm này để khớp số đếm. */
export function chapterKey(question: Pick<Question, "chapter">): string {
  return question.chapter?.normalize("NFC").trim() || UNASSIGNED;
}

export function levelKey(question: Pick<Question, "level">): LevelKey {
  return question.level && LEVELS.includes(question.level) ? question.level : UNASSIGNED;
}

/**
 * Luôn truyền cả kho, không truyền danh sách đã lọc: màu gán theo thứ tự tên chương trong kho.
 * Thêm, đổi tên hay xóa hẳn một chương thì màu các chương xếp sau có thể đổi.
 */
export function summarizeBank(questions: readonly Question[]): BankSummary {
  const emptyLevels = (): Record<LevelKey, number> => ({ nhan_biet: 0, thong_hieu: 0, van_dung: 0, [UNASSIGNED]: 0 });
  const byChapter = new Map<string, Record<LevelKey, number>>();
  const totals = emptyLevels();
  for (const question of questions) {
    const key = chapterKey(question);
    const level = levelKey(question);
    let counts = byChapter.get(key);
    if (!counts) byChapter.set(key, (counts = emptyLevels()));
    counts[level] += 1;
    totals[level] += 1;
  }

  const names = [...byChapter.keys()]
    .filter((key) => key !== UNASSIGNED)
    // Tên bằng nhau theo collator ("Chương 01" và "Chương 1") vẫn phải có thứ tự cố định.
    .sort((a, b) => a.localeCompare(b, "vi", { numeric: true }) || (a < b ? -1 : 1));
  const colors = new Map<string, string>(names.map((name, i) => [name, CHAPTER_COLORS[i % CHAPTER_COLORS.length]!]));
  if (byChapter.has(UNASSIGNED)) colors.set(UNASSIGNED, UNASSIGNED_COLOR);

  const chapters = (byChapter.has(UNASSIGNED) ? [...names, UNASSIGNED] : names).map((key) => {
    const levels = byChapter.get(key)!;
    return {
      key,
      label: key === UNASSIGNED ? "Chưa gán" : key,
      count: Object.values(levels).reduce((a, b) => a + b, 0),
      color: colors.get(key)!,
      levels,
    };
  });
  const levels = ([...LEVELS, UNASSIGNED] as LevelKey[]).map((key) => ({
    key,
    label: formatLevelLabel(key === UNASSIGNED ? undefined : key),
    count: totals[key],
  }));

  return { total: questions.length, hasChapters: names.length > 0, chapters, levels, colors };
}

/** Khóa của một cặp trong quyết định đã lưu (`duplicateDecisions`). */
export function pairKey(pair: Pick<DuplicatePair, "a" | "b">): string {
  return `${pair.a}::${pair.b}`;
}

/**
 * Số cặp chưa quyết định trong kết quả `findDuplicates`. Cặp có câu không còn trong kho bị bỏ qua,
 * nên dùng được kết quả dò cũ sau khi xóa câu.
 */
export function countPendingPairs(
  pairs: readonly DuplicatePair[],
  decisions: Readonly<Record<string, DuplicatePair["decision"]>>,
  questions: readonly Pick<Question, "id">[],
): number {
  const ids = new Set(questions.map((q) => q.id));
  return pairs.filter(
    (pair) => ids.has(pair.a) && ids.has(pair.b) && (decisions[pairKey(pair)] ?? pair.decision) === "pending",
  ).length;
}
