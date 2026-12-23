import { describe, expect, it } from "vitest";
import { importCsv } from "../import/csv";
import type { Question } from "../schema";
import { findDuplicates, isLowConfidence, simhash } from "./simhash";

declare const TextEncoder: new () => { encode: (s: string) => Uint8Array };

const block = (text: string) => [{ kind: "text" as const, text }];

function q(id: string, stem: string, options = ["một", "hai", "ba", "bốn"]): Question {
  return {
    id,
    type: "single",
    stem: block(stem),
    options: options.map((o, i) => ({ id: "ABCD"[i]!, content: block(o) })),
    correct: ["A"],
    keep_option_order: false,
    topic: "",
    tags: [],
    source: { file: "t.csv", locator: "row 2" },
    simhash: "0000000000000000",
    low_confidence_hash: true,
    has_media: false,
    has_ole_equation: false,
  };
}
const long = "Thủ đô của nước Việt Nam hiện nay là thành phố nào sau đây";
const same = (a: Question, b: Question) => simhash(a) === simhash(b);

describe("simhash", () => {
  it("is 16 hex characters", () => {
    expect(simhash(q("1", long))).toMatch(/^[0-9a-f]{16}$/);
  });

  it("ignores NFC/NFD, case, punctuation, spacing and option order", () => {
    const a = q("1", long);
    const b = q("2", `  ${long.toUpperCase().normalize("NFD")}?? `, ["bốn", "ba", "hai", "một"]);
    expect(same(a, b)).toBe(true);
  });

  it.each([
    ["Tính -5 cộng 3", "Tính 5 cộng 3"],
    ["Làm tròn số 1,5", "Làm tròn số 15"],
    ["Giá trị của x + 1", "Giá trị của x - 1"],
    ["Kết quả 6 / 2", "Kết quả 6 * 2"],
  ])("keeps the meaning of signs and numbers: %s vs %s", (x, y) => {
    expect(same(q("1", x), q("2", y))).toBe(false);
  });

  it("marks stems under 8 words as low confidence", () => {
    expect(isLowConfidence(q("1", "Một cộng một bằng mấy?"))).toBe(true);
    expect(isLowConfidence(q("1", long))).toBe(false);
  });
});

describe("findDuplicates", () => {
  it("returns sorted pairs with the id order a < b", () => {
    const bank = [q("c", long), q("a", long), q("b", long), q("d", "Công thức hóa học của muối ăn thông thường là gì vậy", ["NaCl", "KCl", "HCl", "NaOH"])];
    const pairs = findDuplicates(bank);
    expect(pairs.map((p) => [p.a, p.b])).toEqual([["a", "b"], ["a", "c"], ["b", "c"]]);
    expect(pairs[0]).toEqual({ a: "a", b: "b", method: "simhash", distance: 0, low_confidence: false, decision: "pending" });
  });

  it("does not trust the stored hash (banks saved before plan 1.2 hold zeros)", () => {
    const bank = [q("a", long), q("b", "Công thức hóa học của muối ăn thông thường là gì vậy", ["NaCl", "KCl", "HCl", "NaOH"])];
    expect(findDuplicates(bank)).toEqual([]);
  });

  it("honours maxHamming and rejects invalid values", () => {
    const bank = [q("a", long), q("b", "Sông nào dài nhất chảy qua lãnh thổ nước ta", ["Hồng", "Đà", "Mã", "Cả"])];
    expect(findDuplicates(bank, { maxHamming: 64 })).toHaveLength(1);
    for (const maxHamming of [-1, 65, 1.5, NaN]) {
      expect(() => findDuplicates(bank, { maxHamming })).toThrow(RangeError);
    }
  });
});

describe("importCsv hashes", () => {
  it("stores the real SimHash and confidence flag", () => {
    const csv = `question,A,B,answer\n${long},Hà Nội,Huế,A\n`;
    const [question] = importCsv(new TextEncoder().encode(csv), "a.csv").questions;
    expect(question!.simhash).toBe(simhash(question!));
    expect(question!.simhash).not.toBe("0000000000000000");
    expect(question!.low_confidence_hash).toBe(false);
  });
});

// Signs that change the question (found by Rigel).
describe("math signs", () => {
  const stem = (f: string) => `Trên khoảng nào sau đây thì hàm số ${f} nghịch biến, biết x là số thực?`;

  it.each([
    ["y = x²", "y = -x²"],
    ["y = cos x", "y = -cos x"],
    ["y = (x + 1)²", "y = -(x + 1)²"],
    ["y = x-a", "y = x+a"],
    ["y = a · b", "y = a b"],
    ["y = a² : a³", "y = a² a³"],
    ["y = 6:2", "y = 6 2"],
    ["y = n!", "y = n"],
    ["y' = 2x", "y = 2x"],
    ["f''(x) = 0", "f'(x) = 0"],
  ])("signs %s and %s differently", (a, b) => {
    expect(same(q("1", stem(a)), q("2", stem(b)))).toBe(false);
  });

  it("does not report y = x² and y = -x² as duplicates", () => {
    expect(findDuplicates([q("a", stem("y = x²")), q("b", stem("y = -x²"))])).toEqual([]);
  });

  it.each([
    ["Chọn đáp án đúng nhất: thủ đô là gì?", "Chọn đáp án đúng nhất thủ đô là gì"],
    ["Hãy chọn câu đúng!", "Hãy chọn câu đúng"],
    ["Chữ 'a' đứng đầu bảng chữ cái", "Chữ a đứng đầu bảng chữ cái"],
    ["Tỉnh Bà Rịa-Vũng Tàu ở đâu?", "Tỉnh Bà Rịa Vũng Tàu ở đâu"],
    ["Tính giá trị −x khi x = 2", "Tính giá trị -x khi x = 2"],
  ])("still ignores punctuation: %s", (a, b) => {
    expect(same(q("1", a), q("2", b))).toBe(true);
  });
});

describe("pairs that differ in math", () => {
  const stem = (f: string) =>
    `Một học sinh khảo sát đồ thị trên mặt phẳng tọa độ rồi ghi lại kết quả vào vở, hỏi hàm số ${f} nghịch biến trên khoảng nào sau đây, biết x là số thực bất kỳ?`;
  const report = (a: string, b: string, maxHamming = 64) =>
    findDuplicates([q("a", stem(a)), q("b", stem(b))], { maxHamming });

  it.each([
    ["y = x²", "y = -x²"],
    ["y = 2x + 1", "y = 2x - 1"],
    ["y = x²", "y = x³"],
    ["y = A ∪ B", "y = A ∩ B"],
  ])("never reports %s vs %s, however close the hashes are", (a, b) => {
    expect(report(a, b)).toEqual([]);
  });

  it("is not triggered by a dash between words", () => {
    expect(report("y = x² - SGK - trang đầu", "y = x² - SGK, trang đầu")).toHaveLength(1);
  });
});
