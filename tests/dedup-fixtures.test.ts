/// <reference types="vite/client" />
import { describe, expect, it } from "vitest";

interface Item {
  stem: string;
  options: string[];
  correct: string;
}
interface Pair {
  id: string;
  label: "duplicate" | "not_duplicate";
  note?: string;
  a: Item;
  b: Item;
}
interface FixtureFile {
  category: string;
  pairs: Pair[];
}

const files = import.meta.glob<FixtureFile>("../fixtures/dedup/*.json", {
  eager: true,
  import: "default",
});

const CATEGORIES = [
  "exact",
  "formula-only",
  "light-edit",
  "long-stem-change",
  "number-change",
  "option-order",
  "punct-whitespace",
  "shared-words",
  "short",
  "unicode-nfc-nfd",
];

const byCategory = new Map(Object.values(files).map((f) => [f.category, f.pairs]));
const all = [...byCategory.values()].flat();
const pairsOf = (category: string): Pair[] => byCategory.get(category) ?? [];

const texts = (q: Item): string[] => [q.stem, ...q.options];
const whole = (q: Item): string => texts(q).join(" | ");
const nfc = (s: string): string => s.normalize("NFC");
/** Bỏ dấu câu và khoảng trắng; giữ chữ, số và ký hiệu toán. */
const bare = (s: string): string => nfc(s).replace(/[\p{P}\p{Z}\s]/gu, "");
/** Số kèm dấu âm và phần thập phân, để việc "chỉ khác dấu câu" không đổi giá trị. */
const numbers = (s: string): string[] => s.match(/(?<![\p{L}\p{N}])-?\d+(?:,\d+)?|\d+(?:,\d+)?/gu) ?? [];
const words = (q: Item): Set<string> =>
  new Set(nfc(whole(q)).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
const answer = (q: Item): string | undefined => q.options["ABCD".indexOf(q.correct)];

describe("fixtures/dedup", () => {
  it("có đủ các nhóm, mỗi file tên trùng category, ít nhất 200 cặp", () => {
    expect([...byCategory.keys()].sort()).toEqual(CATEGORIES);
    for (const [path, file] of Object.entries(files)) {
      expect(path).toBe(`../fixtures/dedup/${file.category}.json`);
    }
    expect(all.length).toBeGreaterThanOrEqual(200);
  });

  it("mỗi cặp đúng định dạng", () => {
    for (const [category, pairs] of byCategory) {
      pairs.forEach((p, i) => {
        expect(p.id).toBe(`${category}-${String(i + 1).padStart(3, "0")}`);
        expect(["duplicate", "not_duplicate"], p.id).toContain(p.label);
        for (const q of [p.a, p.b]) {
          expect(q.options, p.id).toHaveLength(4);
          expect(["A", "B", "C", "D"], p.id).toContain(q.correct);
          for (const t of texts(q)) expect(t.trim(), p.id).not.toBe("");
          expect(new Set(q.options.map(nfc)).size, p.id).toBe(4);
        }
      });
    }
  });

  it("không lặp câu gốc và cặp không trùng thật sự khác nhau", () => {
    expect(new Set(all.map((p) => bare(whole(p.a)))).size).toBe(all.length);
    for (const p of all.filter((x) => x.label === "not_duplicate")) {
      // formula-only có cặp chỉ khác "·" và ":" (Unicode xếp là dấu câu) nên so chuỗi nguyên.
      const same = p.id.startsWith("formula-only-") ? (q: Item) => nfc(whole(q)) : (q: Item) => bare(whole(q));
      expect(same(p.a), p.id).not.toBe(same(p.b));
    }
  });

  it("exact: giống nguyên văn", () => {
    for (const p of pairsOf("exact")) {
      expect(p.label).toBe("duplicate");
      expect(p.b, p.id).toEqual(p.a);
    }
  });

  it("punct-whitespace: khác chuỗi nhưng chỉ ở dấu câu, khoảng trắng", () => {
    for (const p of pairsOf("punct-whitespace")) {
      expect(p.label).toBe("duplicate");
      expect(whole(p.b), p.id).not.toBe(whole(p.a));
      expect(texts(p.b).map(bare), p.id).toEqual(texts(p.a).map(bare));
      expect(numbers(whole(p.b)), p.id).toEqual(numbers(whole(p.a)));
      expect(p.b.correct, p.id).toBe(p.a.correct);
    }
  });

  it("option-order: cùng phương án, khác thứ tự, cùng đáp án", () => {
    for (const p of pairsOf("option-order")) {
      expect(p.label).toBe("duplicate");
      expect(p.b.stem, p.id).toBe(p.a.stem);
      expect(p.b.options, p.id).not.toEqual(p.a.options);
      expect([...p.b.options].sort(), p.id).toEqual([...p.a.options].sort());
      expect(answer(p.b), p.id).toBe(answer(p.a));
    }
  });

  it("unicode-nfc-nfd: khác byte, bằng nhau sau NFC", () => {
    for (const p of pairsOf("unicode-nfc-nfd")) {
      expect(p.label).toBe("duplicate");
      expect(whole(p.a), p.id).toBe(nfc(whole(p.a)));
      expect(whole(p.b), p.id).not.toBe(whole(p.a));
      expect(texts(p.b).map(nfc), p.id).toEqual(texts(p.a));
      expect(p.b.correct, p.id).toBe(p.a.correct);
    }
  });

  it("number-change: phần dẫn chỉ khác ở số", () => {
    const skeleton = (s: string): string => s.replace(/\d+(?:,\d+)?/g, "#");
    for (const p of pairsOf("number-change")) {
      expect(p.label).toBe("not_duplicate");
      expect(skeleton(p.b.stem), p.id).toBe(skeleton(p.a.stem));
      expect(numbers(p.b.stem), p.id).not.toEqual(numbers(p.a.stem));
    }
  });

  it("short: phần dẫn dưới 8 từ, có cả hai nhãn", () => {
    const pairs = pairsOf("short");
    expect(new Set(pairs.map((p) => p.label)).size).toBe(2);
    for (const p of pairs) {
      for (const q of [p.a, p.b]) {
        expect(nfc(q.stem).trim().split(/\s+/).length, p.id).toBeLessThan(8);
      }
    }
  });

  it("shared-words: không trùng nhưng chung ít nhất một nửa số từ (Jaccard)", () => {
    for (const p of pairsOf("shared-words")) {
      expect(p.label).toBe("not_duplicate");
      const a = words(p.a);
      const b = words(p.b);
      const common = [...a].filter((w) => b.has(w)).length;
      expect(common / (a.size + b.size - common), p.id).toBeGreaterThanOrEqual(0.5);
    }
  });

  it("formula-only: cùng phương án, phần dẫn khác ký hiệu hoặc biểu thức, khác đáp án", () => {
    for (const p of pairsOf("formula-only")) {
      expect(p.label).toBe("not_duplicate");
      expect(p.b.stem, p.id).not.toBe(p.a.stem);
      expect(p.b.options, p.id).toEqual(p.a.options);
      expect(p.b.correct, p.id).not.toBe(p.a.correct);
    }
  });

  it("long-stem-change: phần dẫn từ 30 từ, chỉ đổi một đoạn ngắn, khác đáp án", () => {
    for (const p of pairsOf("long-stem-change")) {
      expect(p.label).toBe("not_duplicate");
      const a = p.a.stem.split(" ");
      const b = p.b.stem.split(" ");
      expect(a.length, p.id).toBeGreaterThanOrEqual(30);
      let head = 0;
      while (head < a.length && a[head] === b[head]) head++;
      let tail = 0;
      while (tail < a.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++;
      expect(a.length - head - tail, p.id).toBeLessThanOrEqual(5);
      expect(p.b.options, p.id).toEqual(p.a.options);
      expect(p.b.correct, p.id).not.toBe(p.a.correct);
    }
  });

  it("light-edit: sửa vài chữ, cùng phương án và đáp án", () => {
    for (const p of pairsOf("light-edit")) {
      expect(p.label).toBe("duplicate");
      expect(bare(p.b.stem), p.id).not.toBe(bare(p.a.stem));
      expect(p.b.options, p.id).toEqual(p.a.options);
      expect(p.b.correct, p.id).toBe(p.a.correct);
    }
  });
});
