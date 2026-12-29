import { describe, expect, it } from "vitest";
import { importCsv } from "@vietexam/core/import/csv";
import { mixExam } from "@vietexam/core/mix";
import { drawByBlueprint } from "@vietexam/core/blueprint";
import {
  SAMPLE_CSV,
  SAMPLE_EXAM_ID,
  SAMPLE_Q1_ID,
  SAMPLE_Q2_ID,
  SAMPLE_Q3_ID,
} from "./helpers.ts";

function sampleBank() {
  return importCsv(new TextEncoder().encode(SAMPLE_CSV), "mau.csv").questions;
}

describe("exam-mixing", () => {
  describe("Kiểm tra cấu hình trộn", () => {
    it("Cấu hình hợp lệ trả variants và answerKey", () => {
      const bank = sampleBank();
      const result = mixExam(bank, {
        variant_count: 2,
        seed: "2026",
        question_ids: [SAMPLE_Q1_ID, SAMPLE_Q2_ID, SAMPLE_Q3_ID],
        locked_tail: [],
        shuffle_options: true,
        balance_topics: false,
      });
      expect(result.variants).toHaveLength(2);
      expect(result.answerKey.exam_id).toBeTruthy();
      expect(Object.keys(result.answerKey.variants)).toEqual(["101", "102"]);
    });

    it("Biên số mã đề: 899 cho mã cuối 999; 0 hoặc 900 ném RangeError", () => {
      const bank = sampleBank();
      const base = {
        seed: "2026",
        question_ids: [SAMPLE_Q1_ID],
        locked_tail: [],
        shuffle_options: true,
        balance_topics: false,
      };
      const maxRes = mixExam(bank, { ...base, variant_count: 899 });
      expect(maxRes.variants).toHaveLength(899);
      expect(maxRes.variants[898]?.variant_code).toBe("999");

      expect(() => mixExam(bank, { ...base, variant_count: 0 })).toThrow(RangeError);
      expect(() => mixExam(bank, { ...base, variant_count: 900 })).toThrow(RangeError);
    });

    it("Câu không trộn được: id lạ, true_false, hai đáp án đúng, chọn 0 câu, lặp id", () => {
      const bank = sampleBank();
      const base = {
        variant_count: 1,
        seed: "2026",
        locked_tail: [],
        shuffle_options: true,
        balance_topics: false,
      };
      expect(() => mixExam(bank, { ...base, question_ids: ["missing-id"] })).toThrow();
      expect(() => mixExam(bank, { ...base, question_ids: [] })).toThrow();
      expect(() =>
        mixExam(bank, { ...base, question_ids: [SAMPLE_Q1_ID, SAMPLE_Q1_ID] }),
      ).toThrow();
      expect(() =>
        mixExam(bank, {
          ...base,
          question_ids: [SAMPLE_Q1_ID, SAMPLE_Q2_ID],
          locked_tail: [SAMPLE_Q2_ID, SAMPLE_Q2_ID],
        }),
      ).toThrow();

      const first = bank[0]!;
      expect(() =>
        mixExam(
          [{ ...first, type: "true_false" } as typeof first],
          { ...base, question_ids: [first.id] },
        ),
      ).toThrow();

      expect(() =>
        mixExam(
          [{ ...first, correct: ["A", "B"] }],
          { ...base, question_ids: [first.id] },
        ),
      ).toThrow();

      expect(() =>
        mixExam([first, first], { ...base, question_ids: [first.id] }),
      ).toThrow();
    });
  });

  describe("Trộn tất định theo seed", () => {
    it("Vector cố định: mã 101, 102 và answerKey.variants đúng spec", () => {
      const bank = sampleBank();
      const res = mixExam(bank, {
        variant_count: 2,
        seed: "2026",
        question_ids: [SAMPLE_Q1_ID, SAMPLE_Q2_ID, SAMPLE_Q3_ID],
        locked_tail: [],
        shuffle_options: true,
        balance_topics: false,
      });

      const v101 = res.variants[0]!;
      expect(v101.variant_code).toBe("101");
      expect(v101.items.map((it) => [it.position, it.question_id, it.option_order.join("")])).toEqual([
        [1, SAMPLE_Q1_ID, "CBAD"],
        [2, SAMPLE_Q3_ID, "ADCB"],
        [3, SAMPLE_Q2_ID, "DBCA"],
      ]);

      const v102 = res.variants[1]!;
      expect(v102.variant_code).toBe("102");
      expect(v102.items.map((it) => [it.position, it.question_id, it.option_order.join("")])).toEqual([
        [1, SAMPLE_Q3_ID, "ABDC"],
        [2, SAMPLE_Q1_ID, "ADBC"],
        [3, SAMPLE_Q2_ID, "ABDC"],
      ]);

      expect(res.answerKey.variants).toEqual({
        "101": ["B", "D", "B"],
        "102": ["B", "C", "B"],
      });
    });

    it("Câu khoá cuối và giữ thứ tự phương án", () => {
      const bank = sampleBank().map((q) =>
        q.id === SAMPLE_Q2_ID ? { ...q, keep_option_order: true } : q,
      );
      const res = mixExam(bank, {
        variant_count: 5,
        seed: "lock-test",
        question_ids: [SAMPLE_Q1_ID, SAMPLE_Q2_ID, SAMPLE_Q3_ID],
        locked_tail: [SAMPLE_Q3_ID],
        shuffle_options: true,
        balance_topics: false,
      });
      for (const variant of res.variants) {
        const last = variant.items[variant.items.length - 1]!;
        expect(last.question_id).toBe(SAMPLE_Q3_ID);
        const q2 = variant.items.find((it) => it.question_id === SAMPLE_Q2_ID)!;
        expect(q2.option_order.join("")).toBe("ABCD");
      }
    });

    it("Tắt trộn phương án giữ thứ tự gốc", () => {
      const bank = sampleBank();
      const res = mixExam(bank, {
        variant_count: 3,
        seed: "no-opt-shuffle",
        question_ids: [SAMPLE_Q1_ID, SAMPLE_Q2_ID, SAMPLE_Q3_ID],
        locked_tail: [],
        shuffle_options: false,
        balance_topics: false,
      });
      for (const variant of res.variants) {
        for (const item of variant.items) {
          expect(item.option_order.join("")).toBe("ABCD");
        }
      }
    });
  });

  describe("Mã nhận diện đề", () => {
    it("Vector: exam_id là f38707d7643baf3f", () => {
      const bank = sampleBank();
      const res = mixExam(bank, {
        variant_count: 2,
        seed: "2026",
        question_ids: [SAMPLE_Q1_ID, SAMPLE_Q2_ID, SAMPLE_Q3_ID],
        locked_tail: [],
        shuffle_options: true,
        balance_topics: false,
      });
      expect(res.answerKey.exam_id).toBe(SAMPLE_EXAM_ID);
    });

    it("Chạy lại cho toàn bộ kết quả giống hệt", () => {
      const bank = sampleBank();
      const cfg = {
        variant_count: 3,
        seed: "repeat",
        question_ids: [SAMPLE_Q1_ID, SAMPLE_Q2_ID, SAMPLE_Q3_ID],
        locked_tail: [],
        shuffle_options: true,
        balance_topics: false,
      };
      expect(mixExam(bank, cfg)).toEqual(mixExam(bank, cfg));
    });

    it("Đổi seed làm đổi thứ tự thì exam_id khác", () => {
      const bank = sampleBank();
      const base = {
        variant_count: 2,
        question_ids: [SAMPLE_Q1_ID, SAMPLE_Q2_ID, SAMPLE_Q3_ID],
        locked_tail: [],
        shuffle_options: true,
        balance_topics: false,
      };
      const a = mixExam(bank, { ...base, seed: "2026" });
      const b = mixExam(bank, { ...base, seed: "2027" });
      expect(a.answerKey.exam_id).not.toBe(b.answerKey.exam_id);
    });
  });

  describe("Rải đều chủ đề", () => {
    function makeTopicBank(topics: string[]) {
      const lines = ["question,A,B,C,D,answer,topic"];
      topics.forEach((t, i) => {
        lines.push(`Câu hỏi số ${i + 1} về chủ đề ${t} là gì?,1,2,3,4,A,${t}`);
      });
      return importCsv(new TextEncoder().encode(lines.join("\n")), "topics.csv").questions;
    }

    it("Hai chủ đề đều nhau (4 X và 4 Y) xen kẽ trong mỗi mã đề", () => {
      const bank = makeTopicBank(["X", "X", "X", "X", "Y", "Y", "Y", "Y"]);
      const topicById = new Map(bank.map((q) => [q.id, q.topic]));
      const res = mixExam(bank, {
        variant_count: 5,
        seed: "bal",
        question_ids: bank.map((q) => q.id),
        locked_tail: [],
        shuffle_options: false,
        balance_topics: true,
      });
      for (const variant of res.variants) {
        const order = variant.items.map((it) => topicById.get(it.question_id));
        for (let i = 1; i < order.length; i++) {
          expect(order[i]).not.toBe(order[i - 1]);
        }
      }
    });

    it("Một chủ đề vẫn đủ mọi câu, mỗi câu một lần", () => {
      const bank = makeTopicBank(["Z", "Z", "Z", "Z"]);
      const ids = bank.map((q) => q.id);
      const res = mixExam(bank, {
        variant_count: 2,
        seed: "single-topic",
        question_ids: ids,
        locked_tail: [],
        shuffle_options: false,
        balance_topics: true,
      });
      for (const variant of res.variants) {
        expect(variant.items.map((it) => it.question_id).sort()).toEqual([...ids].sort());
      }
    });

    it("Cấu hình lỗi: question_ids lặp khi balance_topics bật vẫn ném lỗi", () => {
      const bank = sampleBank();
      expect(() =>
        mixExam(bank, {
          variant_count: 1,
          seed: "err",
          question_ids: [SAMPLE_Q1_ID, SAMPLE_Q1_ID],
          locked_tail: [],
          shuffle_options: false,
          balance_topics: true,
        }),
      ).toThrow();
    });
  });

  describe("Rút câu theo ma trận", () => {
    it("Vector: drawByBlueprint(ngânHàngMẫu, [{count:2}], '2026') trả [Q2, Q1]", () => {
      const bank = sampleBank();
      const res = drawByBlueprint(bank, [{ count: 2 }], "2026");
      expect(res).toEqual({
        ok: true,
        question_ids: [SAMPLE_Q2_ID, SAMPLE_Q1_ID],
      });
    });

    it("Thiếu câu trả ok:false với shortfall requested:5, available:3", () => {
      const bank = sampleBank();
      const res = drawByBlueprint(bank, [{ count: 5 }], "2026");
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.shortfalls).toHaveLength(1);
        expect(res.shortfalls[0]).toMatchObject({ requested: 5, available: 3 });
      }
    });

    it("Ô trùng hoặc count sai đều ném lỗi", () => {
      const bank = sampleBank();
      expect(() =>
        drawByBlueprint(bank, [{ chapter: "C1", level: "nhan_biet", count: 1 }, { chapter: "C1", level: "nhan_biet", count: 1 }], "s"),
      ).toThrow();
      expect(() => drawByBlueprint(bank, [{ count: -1 }], "s")).toThrow();
      expect(() => drawByBlueprint(bank, [{ count: 1.5 }], "s")).toThrow();
      expect(() => drawByBlueprint(bank, [{ count: 0 }], "s")).toThrow();
    });
  });

  describe("Kiểu dữ liệu", () => {
    it("ExamVariant gồm variant_code, seed bằng config.seed và items", () => {
      const { variants, answerKey } = mixExam(sampleBank(), {
        variant_count: 3,
        seed: "seed-kieu",
        question_ids: sampleBank().map((q) => q.id),
        locked_tail: [],
        shuffle_options: true,
        balance_topics: false,
      });
      for (const v of variants) {
        expect(Object.keys(v).sort()).toEqual(["items", "seed", "variant_code"]);
        expect(v.seed).toBe("seed-kieu");
        for (const item of v.items) {
          expect(Object.keys(item).sort()).toEqual(["option_order", "position", "question_id"]);
        }
      }
      expect(Object.keys(answerKey).sort()).toEqual(["exam_id", "variants"]);
    });
  });
});
