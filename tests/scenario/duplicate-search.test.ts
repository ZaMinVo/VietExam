import { describe, expect, it } from "vitest";
import { importCsv } from "@vietexam/core/import/csv";
import { findDuplicates, isLowConfidence, simhash } from "@vietexam/core/dedup";
import { buildIndex, search } from "@vietexam/core/search";
import { SAMPLE_CSV, SAMPLE_Q1_ID, SAMPLE_Q2_ID, SAMPLE_Q3_ID } from "./helpers.ts";

function sampleBank() {
  return importCsv(new TextEncoder().encode(SAMPLE_CSV), "mau.csv").questions;
}

describe("duplicate-search", () => {
  describe("Chữ ký SimHash 64 bit", () => {
    it("Vector: ba câu mẫu khớp chữ ký hex cố định", () => {
      const bank = sampleBank();
      const q1 = bank.find((q) => q.id === SAMPLE_Q1_ID)!;
      const q2 = bank.find((q) => q.id === SAMPLE_Q2_ID)!;
      const q3 = bank.find((q) => q.id === SAMPLE_Q3_ID)!;
      expect(simhash(q1)).toBe("6725ec55b2106874");
      expect(simhash(q2)).toBe("3c8e25791561f933");
      expect(simhash(q3)).toBe("dd32254df321f268");
    });

    it("Đổi thứ tự phương án, hoa thường, dấu câu cho cùng chữ ký", () => {
      const bank = sampleBank();
      const q1 = bank.find((q) => q.id === SAMPLE_Q1_ID)!;
      const modified = {
        ...q1,
        stem: [{ kind: "text" as const, text: "THỦ ĐÔ CỦA VIỆT NAM LÀ THÀNH PHỐ NÀO?!" }],
        options: [...q1.options].reverse().map((o) => ({
          ...o,
          content: [{ kind: "text" as const, text: o.content[0]!.text.toUpperCase() }],
        })),
      };
      expect(simhash(modified)).toBe(simhash(q1));
    });

    it("Câu rỗng trả 0000000000000000", () => {
      expect(
        simhash({
          stem: [{ kind: "text", text: "" }],
          options: [],
        }),
      ).toBe("0000000000000000");
    });
  });

  describe("Đánh dấu độ tin cậy thấp", () => {
    it("Câu dài: Q1 mẫu (10 từ) là false", () => {
      const q1 = sampleBank().find((q) => q.id === SAMPLE_Q1_ID)!;
      expect(isLowConfidence(q1)).toBe(false);
    });

    it("Biên: đúng 8 từ là false, 7 từ là true", () => {
      expect(
        isLowConfidence({ stem: [{ kind: "text", text: "một hai ba bốn năm sáu bảy tám" }] }),
      ).toBe(false);
      expect(
        isLowConfidence({ stem: [{ kind: "text", text: "một hai ba bốn năm sáu bảy" }] }),
      ).toBe(true);
    });

    it("Thân rỗng là true", () => {
      expect(isLowConfidence({ stem: [{ kind: "text", text: "" }] })).toBe(true);
    });
  });

  describe("Báo cặp trùng", () => {
    it("Câu trùng giống hệt nội dung khác id -> một cặp distance 0", () => {
      const q1 = sampleBank().find((q) => q.id === SAMPLE_Q1_ID)!;
      const pairs = findDuplicates([
        { ...q1, id: "id-a" },
        { ...q1, id: "id-b" },
      ]);
      expect(pairs).toEqual([
        {
          a: "id-a",
          b: "id-b",
          method: "simhash",
          distance: 0,
          low_confidence: false,
          decision: "pending",
        },
      ]);
    });

    it("Khác một dấu: x-1 và x+1 không bị báo trùng", () => {
      const base = sampleBank()[0]!;
      const qA = {
        ...base,
        id: "math-1",
        stem: [{ kind: "text" as const, text: "Tìm giá trị biểu thức dài hơn tám từ là x-1" }],
      };
      const qB = {
        ...base,
        id: "math-2",
        stem: [{ kind: "text" as const, text: "Tìm giá trị biểu thức dài hơn tám từ là x+1" }],
      };
      expect(findDuplicates([qA, qB], { maxHamming: 64 })).toEqual([]);
    });

    it("Ngưỡng sai: -1, 65 hoặc 1.5 ném RangeError", () => {
      const bank = sampleBank();
      for (const bad of [-1, 65, 1.5]) {
        expect(() => findDuplicates(bank, { maxHamming: bad })).toThrow(RangeError);
      }
    });
  });

  describe("Tìm kiếm BM25", () => {
    it("Tìm theo từ có dấu: 'đỏ' chỉ trúng Q3; 'do' không trúng Q3", () => {
      const index = buildIndex(sampleBank());
      const withMark = search(index, "đỏ");
      expect(withMark.map((h) => h.question_id)).toEqual([SAMPLE_Q3_ID]);

      const withoutMark = search(index, "do");
      expect(withoutMark.map((h) => h.question_id)).not.toContain(SAMPLE_Q3_ID);
    });

    it("Truy vấn rỗng có chủ đề trả mọi câu chủ đề đó với điểm 0", () => {
      const index = buildIndex(sampleBank());
      const hits = search(index, "", { topic: "toán" });
      expect(hits).toEqual([
        { question_id: SAMPLE_Q2_ID, score: 0, matched_terms: [] },
      ]);
    });

    it("Truy vấn rỗng không chủ đề trả mảng rỗng", () => {
      const index = buildIndex(sampleBank());
      expect(search(index, "")).toEqual([]);
    });
  });
});
