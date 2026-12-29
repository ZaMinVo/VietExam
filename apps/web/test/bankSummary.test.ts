import { describe, expect, it } from "vitest";
import type { DuplicatePair, Level, Question } from "@vietexam/core/schema";
import { findDuplicates } from "@vietexam/core/dedup";
import {
  CHAPTER_COLORS,
  UNASSIGNED,
  UNASSIGNED_COLOR,
  chapterKey,
  countPendingPairs,
  levelKey,
  pairKey,
  summarizeBank,
} from "../src/teacher/bank/bankSummary";

const q = (id: string, chapter?: string, level?: Level, stem = `Câu hỏi ${id}`): Question => ({
  id,
  type: "single",
  stem: [{ kind: "text", text: stem }],
  options: ["A", "B", "C", "D"].map((o) => ({ id: o, content: [{ kind: "text", text: `phương án ${o}` }] })),
  correct: ["A"],
  keep_option_order: false,
  topic: "t",
  tags: [],
  source: { file: "a.csv", locator: "row 1" },
  simhash: "0000000000000000",
  low_confidence_hash: false,
  has_media: false,
  has_ole_equation: false,
  ...(chapter === undefined ? {} : { chapter }),
  ...(level === undefined ? {} : { level }),
});

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

const bank = [
  q("1", "Chương 10", "van_dung"),
  q("2", "Chương 2", "nhan_biet"),
  q("3", "Chương 2"),
  q("4", undefined, "thong_hieu"),
  q("5", "   "),
  q("6", " Chương 2 ".normalize("NFD"), "nhan_biet"),
];

describe("summarizeBank", () => {
  it("tổng các nhóm chương, mức độ và từng ô bằng số câu", () => {
    const s = summarizeBank(bank);
    expect(s.total).toBe(6);
    expect(sum(s.chapters.map((c) => c.count))).toBe(6);
    expect(sum(s.levels.map((l) => l.count))).toBe(6);
    for (const chapter of s.chapters) expect(sum(Object.values(chapter.levels))).toBe(chapter.count);
  });

  it("xếp chương theo số tự nhiên, gộp khác khoảng trắng/Unicode, 'Chưa gán' ở cuối", () => {
    const s = summarizeBank(bank);
    expect(s.chapters.map((c) => [c.key, c.label, c.count])).toEqual([
      ["Chương 2", "Chương 2", 3],
      ["Chương 10", "Chương 10", 1],
      [UNASSIGNED, "Chưa gán", 2],
    ]);
    expect(s.levels.map((l) => [l.key, l.label, l.count])).toEqual([
      ["nhan_biet", "Nhận biết", 2],
      ["thong_hieu", "Thông hiểu", 1],
      ["van_dung", "Vận dụng", 1],
      [UNASSIGNED, "Chưa gán", 2],
    ]);
  });

  it("chapterKey và levelKey cho đúng nhóm đã đếm", () => {
    const s = summarizeBank(bank);
    for (const c of s.chapters) expect(bank.filter((x) => chapterKey(x) === c.key)).toHaveLength(c.count);
    for (const l of s.levels) expect(bank.filter((x) => levelKey(x) === l.key)).toHaveLength(l.count);
  });

  it("kho không có chương: hasChapters=false, chỉ còn nhóm xám", () => {
    const s = summarizeBank([q("1"), q("2", "")]);
    expect(s.hasChapters).toBe(false);
    expect(s.chapters).toEqual([expect.objectContaining({ key: UNASSIGNED, count: 2, color: UNASSIGNED_COLOR })]);
  });

  it("kho trống: không có chương, mức độ đều bằng 0", () => {
    const s = summarizeBank([]);
    expect(s).toMatchObject({ total: 0, hasChapters: false, chapters: [] });
    expect(s.levels.map((l) => l.count)).toEqual([0, 0, 0, 0]);
  });

  it("màu không đổi khi đổi thứ tự câu; lọc xong tra màu từ bản tóm tắt cả kho", () => {
    const full = summarizeBank(bank);
    expect(summarizeBank([...bank].reverse())).toEqual(full);
    const onlyTen = bank.filter((x) => chapterKey(x) === "Chương 10");
    expect(full.colors.get(chapterKey(onlyTen[0]!))).toBe(CHAPTER_COLORS[1]);
    expect(full.colors.get(UNASSIGNED)).toBe(UNASSIGNED_COLOR);
    expect(CHAPTER_COLORS).not.toContain(UNASSIGNED_COLOR);
  });

  it("tên chương trùng thuộc tính đối tượng vẫn đếm đúng; quá số màu thì quay vòng", () => {
    const many = Array.from({ length: CHAPTER_COLORS.length + 1 }, (_, i) => q(String(i), `C${i + 1}`));
    const s = summarizeBank(many);
    expect(s.chapters.at(-1)!.color).toBe(CHAPTER_COLORS[0]);
    expect(summarizeBank([q("1", "__proto__"), q("2", "constructor")]).chapters.map((c) => c.count)).toEqual([1, 1]);
  });
});

describe("countPendingPairs", () => {
  const pair = (a: string, b: string, decision: DuplicatePair["decision"] = "pending"): DuplicatePair => ({
    a,
    b,
    method: "simhash",
    distance: 0,
    low_confidence: false,
    decision,
  });
  const questions = ["1", "2", "3", "4"].map((id) => q(id));
  const pairs = [pair("1", "2"), pair("1", "3"), pair("2", "3"), pair("3", "4")];

  it("chỉ đếm cặp chưa quyết định", () => {
    expect(countPendingPairs(pairs, {}, questions)).toBe(4);
    expect(
      countPendingPairs(pairs, { "1::2": "keep_both", "1::3": "drop_a", "2::3": "drop_b", "3::4": "pending" }, questions),
    ).toBe(1);
    expect(countPendingPairs([pair("1", "2", "keep_both")], {}, questions)).toBe(0);
  });

  it("không đếm cặp có câu đã xóa (kết quả dò cũ)", () => {
    expect(countPendingPairs(pairs, {}, questions.slice(1))).toBe(2);
  });

  it("pairKey trùng khóa đang lưu", () => {
    expect(pairKey({ a: "1", b: "2" })).toBe("1::2");
  });
});

// Kế hoạch đợt 2: dò quá 300 ms với 1.000 câu thì phải báo. Số đo in ra; ngưỡng ở đây chỉ bắt treo.
describe("dò trùng 1.000 câu", () => {
  it("đo thời gian", () => {
    const words = "hàm số đạo tích phân giới hạn vectơ mặt phẳng đường tròn xác suất nghiệm phương trình".split(" ");
    const stem = (i: number) => Array.from({ length: 30 }, (_, k) => words[(i * 7 + k * (i % 11 + 1)) % words.length]).join(" ") + ` ${i % 50}`;
    const questions = Array.from({ length: 1000 }, (_, i) => q(String(i).padStart(4, "0"), `C${i % 8}`, undefined, stem(i)));
    const t0 = performance.now();
    const pairs = findDuplicates(questions);
    const t1 = performance.now();
    summarizeBank(questions);
    countPendingPairs(pairs, {}, questions);
    const t2 = performance.now();
    console.log(`findDuplicates(1000): ${Math.round(t1 - t0)} ms, ${pairs.length} cặp; tóm tắt + đếm: ${Math.round(t2 - t1)} ms`);
    expect(t2 - t0).toBeLessThan(10_000);
  }, 20_000);
});
