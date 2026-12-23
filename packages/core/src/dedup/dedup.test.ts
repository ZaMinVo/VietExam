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
