// paper-exam-grading: chấm điểm và CSV.
import { describe, expect, it } from "vitest";
import { toCsv } from "@vietexam/core/export/csv";
import { csvApi, gradeApi, IDS, TEMPLATES, type Confirmed, type ExamKey, type Label, type Score, type TF } from "./api";

const shape = (id: number) => {
  const [, part1, part2, part3, essay] = TEMPLATES.find((t) => t[0] === id)!;
  return { part1, part2, part3, essay };
};
const many = <T>(n: number, make: () => T): T[] => Array.from({ length: n }, make);

const key = (id: number): ExamKey => ({
  part1: many<Label>(shape(id).part1, () => "A"),
  part2: many(shape(id).part2, () => many<TF>(4, () => "D")),
  part3: many(shape(id).part3, () => "0,5"),
});
const right = (id: number): Confirmed => ({
  studentCode: "001209",
  variantCode: "107",
  part1: key(id).part1,
  part2: key(id).part2,
  part3: key(id).part3,
  essayPoints100: shape(id).essay ? 300 : null,
});
const blank = (id: number): Confirmed => ({
  ...right(id),
  part1: many(shape(id).part1, () => null),
  part2: many(shape(id).part2, () => many(4, () => null)),
  part3: many(shape(id).part3, () => null),
  essayPoints100: null,
});
const grade = async (id: number, sheet: Confirmed, k = key(id)) => (await gradeApi()).gradeExamSheet(id, k, sheet);

describe("paper-exam-grading: chấm", () => {
  it("Gọi được", async () => {
    const { gradeExamSheet, normalizeShortAnswer } = await gradeApi();
    const { paperScoresCsv } = await csvApi();
    for (const f of [gradeExamSheet, normalizeShortAnswer, paperScoresCsv]) expect(f).toBeTypeOf("function");
  });

  it.each(IDS)("Điểm tối đa (mẫu %i)", async (id) => {
    expect((await grade(id, right(id))).total).toBe(1000);
  });

  it.each([
    [51, { part1: 300, part2: 400, part3: 300, essay: 0 }],
    [52, { part1: 450, part2: 400, part3: 150, essay: 0 }],
    [53, { part1: 600, part2: 400, part3: 0, essay: 0 }],
    [54, { part1: 300, part2: 200, part3: 200, essay: 300 }],
    [55, { part1: 300, part2: 400, part3: 0, essay: 300 }],
    [57, { part1: 0, part2: 0, part3: 1000, essay: 0 }],
  ])("Thang điểm từng phần (mẫu %i)", async (id, parts) => {
    expect(await grade(id, right(id))).toEqual({ ...parts, total: 1000 });
  });

  it.each(IDS)("Điểm là số nguyên, total bằng tổng các phần (mẫu %i)", async (id) => {
    const sheet = right(id);
    if (sheet.part2[0]) sheet.part2 = [["D", "S", "S", "S"], ...sheet.part2.slice(1)];
    const score = await grade(id, sheet);
    expect(Object.values(score).every(Number.isInteger)).toBe(true);
    expect(score.total).toBe(score.part1 + score.part2 + score.part3 + score.essay);
  });

  it.each([
    [0, 0],
    [1, 10],
    [2, 25],
    [3, 50],
    [4, 100],
  ])("Bậc thang Đúng/Sai: đúng %i ý được %i", async (count, points) => {
    for (const id of [51, 54]) {
      const sheet = blank(id);
      sheet.part2[0] = [0, 1, 2, 3].map((k) => (k < count ? "D" : "S"));
      expect((await grade(id, sheet)).part2).toBe(points);
    }
  });

  it("Mẫu 56 làm tròn nửa lên", async () => {
    const sheet = blank(56);
    sheet.part2[0] = ["D", "D", "D", "D"];
    sheet.part2[1] = ["D", null, null, null];
    expect(await grade(56, sheet)).toMatchObject({ part2: 138, total: 138 });
  });

  it.each(IDS)("Bỏ trống (mẫu %i)", async (id) => {
    expect((await grade(id, blank(id))).total).toBe(0);
  });

  it("Cùng giá trị", async () => {
    const sheet = blank(57);
    sheet.part3[0] = "0,50";
    expect((await grade(57, sheet)).part3).toBe(100);
  });

  it("Chuẩn hoá: bỏ số 0 thừa, -0 thành 0", async () => {
    const { normalizeShortAnswer: n } = await gradeApi();
    expect(n("-0")).toBe("0");
    expect(n("007")).toBe(n("7"));
    expect(n("0,50")).toBe(n("0,5"));
    expect(n("-01,50")).toBe(n("-1,5"));
    expect(n("100")).not.toBe(n("1"));
  });

  it("Đáp án không phải số", async () => {
    const { normalizeShortAnswer } = await gradeApi();
    for (const text of ["1,,2", "", "-", "abc", "1,", ",5"]) expect(normalizeShortAnswer(text), text).toBeNull();
  });

  it.each<[string, number, (k: ExamKey, s: Confirmed) => void]>([
    ["Thiếu đáp án: key.part1 ngắn hơn", 51, (k) => k.part1.pop()],
    ["sheet.part2 thiếu câu", 51, (_, s) => (s.part2 = s.part2.slice(1))],
    ["một câu phần II không đủ 4 ý", 51, (_, s) => (s.part2 = [["D"], ...s.part2.slice(1)])],
    ["sheet.part3 dư câu", 51, (_, s) => (s.part3 = [...s.part3, "1"])],
    ["đáp án ngắn trong key không phải số", 51, (k) => (k.part3[0] = "1,,2")],
    ["tự luận quá 300", 54, (_, s) => (s.essayPoints100 = 325)],
    ["tự luận âm", 54, (_, s) => (s.essayPoints100 = -25)],
    ["tự luận không chia hết cho 25", 54, (_, s) => (s.essayPoints100 = 110)],
    ["mẫu không tự luận mà có điểm", 51, (_, s) => (s.essayPoints100 = 0)],
  ])("Đầu vào sai: %s", async (_, id, spoil) => {
    const { gradeExamSheet } = await gradeApi();
    const k = structuredCloneOf(key(id));
    const s = structuredCloneOf(right(id));
    spoil(k, s);
    expect(() => gradeExamSheet(id, k, s)).toThrow(RangeError);
  });

  it("Đầu vào sai: mã mẫu không hợp lệ", async () => {
    const { gradeExamSheet } = await gradeApi();
    expect(() => gradeExamSheet(50, key(51), right(51))).toThrow(RangeError);
  });
});

function structuredCloneOf<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

describe("paper-exam-grading: CSV", () => {
  const header = ["SBD", "Mã đề", "Phần I", "Phần II", "Phần III", "Tự luận", "Tổng"];
  const score: Score = { part1: 725, part2: 50, part3: 0, essay: 25, total: 1000 };

  it("Xuất CSV là chuỗi", async () => {
    expect((await csvApi()).paperScoresCsv([])).toBeTypeOf("string");
  });

  it("Chưa có bài", async () => {
    expect((await csvApi()).paperScoresCsv([])).toBe(toCsv([header]));
  });

  it("Giữ số 0 đầu và chống công thức; điểm chia 100; giữ thứ tự", async () => {
    const csv = (await csvApi()).paperScoresCsv([
      { studentCode: "001209", variantCode: "007", score },
      { studentCode: "=1+1", variantCode: "101", score },
    ]);
    const points = ["7.25", "0.5", "0", "0.25", "10"];
    expect(csv).toBe(toCsv([header, ["001209", "007", ...points], ["=1+1", "101", ...points]]));
    expect(csv).toContain('"001209"');
    expect(csv).toContain(`"'=1+1"`);
    expect(csv.startsWith("\uFEFF")).toBe(false);
  });
});
