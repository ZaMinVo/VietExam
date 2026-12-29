import { describe, expect, it } from "vitest";
import { analyze } from "@vietexam/core/analyze";
import type { AttemptEvent, Question, AnswerKey, ExamVariant } from "@vietexam/core/schema";

function makeQuestions(count: number): Question[] {
  return Array.from({ length: count }, (_, idx) => {
    const id = `Q${String(idx + 1).padStart(2, "0")}`;
    return {
      id,
      type: "single" as const,
      stem: [{ kind: "text" as const, text: `Câu hỏi số ${idx + 1} để kiểm thử chỉ số?` }],
      options: ["A", "B", "C", "D"].map((oid) => ({
        id: oid,
        content: [{ kind: "text" as const, text: `Phương án ${oid}` }],
      })),
      correct: ["A"],
      keep_option_order: false,
      topic: "Toán",
      tags: [],
      source: { file: "test.csv", locator: `row ${idx + 2}` },
      simhash: "0000000000000000",
      low_confidence_hash: false,
      has_media: false,
      has_ole_equation: false,
    };
  });
}

function makeSingleVariantKey(questions: Question[], variantCode = "101"): {
  answerKey: AnswerKey;
  variant: ExamVariant;
} {
  const variant: ExamVariant = {
    variant_code: variantCode,
    seed: "test",
    items: questions.map((q, idx) => ({
      position: idx + 1,
      question_id: q.id,
      option_order: q.options.map((o) => o.id),
    })),
  };
  const answerKey: AnswerKey = {
    exam_id: "exam-test",
    variants: {
      [variantCode]: questions.map(() => "A"),
    },
  };
  return { answerKey, variant };
}

function ev(
  attempt_id: string,
  question_id: string,
  position: number,
  selected: string | null,
  opts?: { variant_code?: string; time_spent_ms?: number | null; student_code?: string; answered_at?: string },
): AttemptEvent {
  return {
    attempt_id,
    session_id: "S1",
    student_code: opts?.student_code ?? attempt_id,
    variant_code: opts?.variant_code ?? "101",
    question_id,
    position,
    selected,
    time_spent_ms: opts?.time_spent_ms !== undefined ? opts.time_spent_ms : 10000,
    answered_at: opts?.answered_at ?? "2026-12-29T00:00:00.000Z",
  };
}

describe("item-analysis", () => {
  describe("Đối chiếu khoá đáp án", () => {
    it("Đề trộn: học sinh chọn đúng id gốc dù nhãn đổi ở mã 102 vẫn được tính đúng", () => {
      const bank = makeQuestions(1);
      const v101: ExamVariant = {
        variant_code: "101",
        seed: "test",
        items: [{ position: 1, question_id: "Q01", option_order: ["A", "B", "C", "D"] }],
      };
      const v102: ExamVariant = {
        variant_code: "102",
        seed: "test",
        items: [{ position: 1, question_id: "Q01", option_order: ["D", "C", "B", "A"] }],
      };
      const key: AnswerKey = {
        exam_id: "e1",
        variants: { "101": ["A"], "102": ["D"] },
      };
      const events = [
        ev("a1", "Q01", 1, "A", { variant_code: "101" }),
        ev("a2", "Q01", 1, "A", { variant_code: "102" }),
      ];
      const report = analyze(events, key, bank, { variants: [v101, v102], minStudents: 1 });
      expect(report.attempts.find((a) => a.attempt_id === "a1")?.score).toBe(1);
      expect(report.attempts.find((a) => a.attempt_id === "a2")?.score).toBe(1);
    });

    it("Một mã không có variants chấm theo đáp án trong ngân hàng", () => {
      const bank = makeQuestions(1);
      const key: AnswerKey = { exam_id: "e1", variants: { "101": ["B"] } };
      const events = [ev("a1", "Q01", 1, "A")];
      const report = analyze(events, key, bank, { minStudents: 1 });
      expect(report.attempts[0]?.score).toBe(1);
    });

    it("Khoá lệch: số nhãn khác số vị trí của mã đề ném RangeError", () => {
      const bank = makeQuestions(2);
      const { variant } = makeSingleVariantKey(bank);
      const badKey: AnswerKey = { exam_id: "e1", variants: { "101": ["A"] } };
      expect(() => analyze([], badKey, bank, { variants: [variant] })).toThrow(RangeError);
    });

    it("Khoá nhiều mã thiếu opts.variants hoặc hai mã lệch đáp án gốc ném RangeError", () => {
      const bank = makeQuestions(1);
      const multiKey: AnswerKey = { exam_id: "e1", variants: { "101": ["A"], "102": ["A"] } };
      expect(() => analyze([], multiKey, bank)).toThrow(RangeError);

      const v101: ExamVariant = {
        variant_code: "101",
        seed: "test",
        items: [{ position: 1, question_id: "Q01", option_order: ["A", "B", "C", "D"] }],
      };
      const v102: ExamVariant = {
        variant_code: "102",
        seed: "test",
        items: [{ position: 1, question_id: "Q01", option_order: ["A", "B", "C", "D"] }],
      };
      const clashKey: AnswerKey = { exam_id: "e1", variants: { "101": ["A"], "102": ["B"] } };
      expect(() => analyze([], clashKey, bank, { variants: [v101, v102] })).toThrow(RangeError);
    });
  });

  describe("Làm sạch sự kiện", () => {
    it("Gửi lại câu trả lời: sự kiện sau được dùng, có cảnh báo DUPLICATE_ANSWER", () => {
      const bank = makeQuestions(1);
      const { answerKey, variant } = makeSingleVariantKey(bank);
      const events = [
        ev("a1", "Q01", 1, "B"),
        ev("a1", "Q01", 1, "A"),
      ];
      const report = analyze(events, answerKey, bank, { variants: [variant], minStudents: 1 });
      expect(report.attempts[0]?.score).toBe(1);
      expect(report.warnings.some((w) => w.code === "DUPLICATE_ANSWER")).toBe(true);
    });

    it("Thời gian âm coi như không có thời gian", () => {
      const bank = makeQuestions(1);
      const { answerKey, variant } = makeSingleVariantKey(bank);
      const events = [ev("a1", "Q01", 1, "A", { time_spent_ms: -1 })];
      const report = analyze(events, answerKey, bank, { variants: [variant], minStudents: 1 });
      expect(report.attempts[0]?.rapid_share).toEqual({
        value: null,
        reason_if_null: "NO_TIMING",
      });
    });

    it("Phương án lạ Z tính là bỏ trống và có cảnh báo INVALID_SELECTION", () => {
      const bank = makeQuestions(1);
      const { answerKey, variant } = makeSingleVariantKey(bank);
      const events = [ev("a1", "Q01", 1, "Z")];
      const report = analyze(events, answerKey, bank, { variants: [variant], minStudents: 1 });
      expect(report.attempts[0]?.answered).toBe(0);
      expect(report.warnings.some((w) => w.code === "INVALID_SELECTION")).toBe(true);
    });

    it("Câu lạ, mã đề lạ, câu không thuộc mã đề tạo cảnh báo đúng mã và bị bỏ", () => {
      const bank = makeQuestions(2);
      const variant: ExamVariant = {
        variant_code: "101",
        seed: "test",
        items: [{ position: 1, question_id: "Q01", option_order: ["A", "B", "C", "D"] }],
      };
      const key: AnswerKey = { exam_id: "e1", variants: { "101": ["A"] } };
      const events = [
        ev("a1", "NOPE", 1, "A"),
        ev("a1", "Q01", 1, "A", { variant_code: "999" }),
        ev("a1", "Q02", 1, "A"),
        ev("a1", "Q01", 1, "A"),
      ];
      const report = analyze(events, key, bank, { variants: [variant], minStudents: 1 });
      expect(report.attempts).toHaveLength(1);
      const codes = report.warnings.map((w) => w.code);
      expect(codes).toContain("UNKNOWN_QUESTION");
      expect(codes).toContain("UNKNOWN_VARIANT");
    });
  });

  describe("Chỉ số từng câu", () => {
    it("Đủ lớp: 20 lượt, 12 đúng -> p=0.6, có khoảng Wilson, stable=true", () => {
      const bank = makeQuestions(2);
      const { answerKey, variant } = makeSingleVariantKey(bank);
      const events: AttemptEvent[] = [];
      for (let i = 0; i < 20; i++) {
        const aid = `S${String(i).padStart(2, "0")}`;
        events.push(ev(aid, "Q01", 1, i < 12 ? "A" : "B"));
        events.push(ev(aid, "Q02", 2, i < 10 ? "A" : "B"));
      }
      const report = analyze(events, answerKey, bank, { variants: [variant] });
      const q1 = report.items.find((it) => it.question_id === "Q01")!;
      expect(q1.p.value).toBeCloseTo(0.6, 6);
      expect(q1.p_low.value).not.toBeNull();
      expect(q1.p_high.value).not.toBeNull();
      expect(q1.p_low.value!).toBeLessThan(0.6);
      expect(q1.p_high.value!).toBeGreaterThan(0.6);
      expect(q1.stable).toBe(true);
    });

    it("19 lượt: p, r_pb null với INSUFFICIENT_N", () => {
      const bank = makeQuestions(1);
      const { answerKey, variant } = makeSingleVariantKey(bank);
      const events = Array.from({ length: 19 }, (_, i) =>
        ev(`S${String(i).padStart(2, "0")}`, "Q01", 1, "A"),
      );
      const report = analyze(events, answerKey, bank, { variants: [variant] });
      const q1 = report.items[0]!;
      expect(q1.p).toEqual({ value: null, reason_if_null: "INSUFFICIENT_N" });
      expect(q1.r_pb).toEqual({ value: null, reason_if_null: "INSUFFICIENT_N" });
      expect(q1.stable).toBe(false);
    });

    it("Cả lớp cùng đúng: r_pb null ZERO_VARIANCE và có cảnh báo", () => {
      const bank = makeQuestions(2);
      const { answerKey, variant } = makeSingleVariantKey(bank);
      const events: AttemptEvent[] = [];
      for (let i = 0; i < 20; i++) {
        const aid = `S${String(i).padStart(2, "0")}`;
        events.push(ev(aid, "Q01", 1, "A"));
        events.push(ev(aid, "Q02", 2, i < 10 ? "A" : "B"));
      }
      const report = analyze(events, answerKey, bank, { variants: [variant] });
      const q1 = report.items.find((it) => it.question_id === "Q01")!;
      expect(q1.r_pb).toEqual({ value: null, reason_if_null: "ZERO_VARIANCE" });
      expect(
        report.warnings.some(
          (w) =>
            w.code === "ZERO_VARIANCE" &&
            w.message === "Mọi học sinh cùng đúng hoặc cùng sai; không tính được độ phân biệt.",
        ),
      ).toBe(true);
    });

    it("Cờ LOW_P, DISTRACTOR_OVER_KEY và NEGATIVE_RPB", () => {
      const bank = makeQuestions(2);
      const { answerKey, variant } = makeSingleVariantKey(bank);
      const events: AttemptEvent[] = [];
      // 20 học sinh:
      // Q01: 4 đúng (p=0.2 < 1.25/4=0.3125 -> LOW_P), 16 chọn B (B>A -> DISTRACTOR_OVER_KEY).
      // 4 em đúng Q01 đều sai Q02, 16 em sai Q01 đều đúng Q02 -> NEGATIVE_RPB cho Q01.
      for (let i = 0; i < 20; i++) {
        const aid = `S${String(i).padStart(2, "0")}`;
        const rightQ1 = i < 4;
        events.push(ev(aid, "Q01", 1, rightQ1 ? "A" : "B"));
        events.push(ev(aid, "Q02", 2, rightQ1 ? "B" : "A"));
      }
      const report = analyze(events, answerKey, bank, { variants: [variant] });
      const q1 = report.items.find((it) => it.question_id === "Q01")!;
      const flagCodes = q1.flags.map((f) => f.code);
      expect(flagCodes).toContain("LOW_P");
      expect(flagCodes).toContain("DISTRACTOR_OVER_KEY");
      expect(flagCodes).toContain("NEGATIVE_RPB");
    });
  });

  describe("Chỉ số từng lượt", () => {
    it("Lượt đáng xem: 20 lượt, một lượt rất nhanh ở >=30% số câu -> RAPID_ANSWERS", () => {
      const bank = makeQuestions(10);
      const { answerKey, variant } = makeSingleVariantKey(bank);
      const events: AttemptEvent[] = [];
      for (let s = 0; s < 20; s++) {
        const aid = `S${String(s).padStart(2, "0")}`;
        for (let q = 0; q < 10; q++) {
          const isFast = s === 0 && q < 4;
          events.push(
            ev(aid, `Q${String(q + 1).padStart(2, "0")}`, q + 1, "A", {
              time_spent_ms: isFast ? 100 : 10000,
            }),
          );
        }
      }
      const report = analyze(events, answerKey, bank, { variants: [variant] });
      const fast = report.attempts.find((a) => a.attempt_id === "S00")!;
      expect(fast.rapid_share.value).toBeGreaterThanOrEqual(0.3);
      expect(fast.reasons.map((r) => r.code)).toContain("RAPID_ANSWERS");
      expect(fast.needs_review).toBe(true);
    });

    it("Đề ngắn: 14 câu thì h_t null", () => {
      const bank = makeQuestions(14);
      const { answerKey, variant } = makeSingleVariantKey(bank);
      const events: AttemptEvent[] = [];
      for (let s = 0; s < 20; s++) {
        const aid = `S${String(s).padStart(2, "0")}`;
        for (let q = 0; q < 14; q++) {
          events.push(ev(aid, `Q${String(q + 1).padStart(2, "0")}`, q + 1, s % 2 === 0 ? "A" : "B"));
        }
      }
      const report = analyze(events, answerKey, bank, { variants: [variant] });
      expect(report.attempts[0]?.h_t.value).toBeNull();
      expect(report.attempts[0]?.h_t.reason_if_null).toBe("INSUFFICIENT_N");
    });

    it("Bài giấy: mọi time_spent_ms null -> rapid_share null NO_TIMING, không RAPID_ANSWERS", () => {
      const bank = makeQuestions(5);
      const { answerKey, variant } = makeSingleVariantKey(bank);
      const events: AttemptEvent[] = [];
      for (let s = 0; s < 20; s++) {
        const aid = `S${String(s).padStart(2, "0")}`;
        for (let q = 0; q < 5; q++) {
          events.push(
            ev(aid, `Q${String(q + 1).padStart(2, "0")}`, q + 1, "A", { time_spent_ms: null }),
          );
        }
      }
      const report = analyze(events, answerKey, bank, { variants: [variant] });
      for (const a of report.attempts) {
        expect(a.rapid_share).toEqual({ value: null, reason_if_null: "NO_TIMING" });
        expect(a.reasons.map((r) => r.code)).not.toContain("RAPID_ANSWERS");
      }
    });
  });

  describe("Dạng kết quả", () => {
    it("flags, reasons dùng {code, reason}; warnings dùng message; đủ trường", () => {
      const bank = makeQuestions(2);
      const { answerKey, variant } = makeSingleVariantKey(bank);
      const events: AttemptEvent[] = [];
      for (let s = 0; s < 20; s++) {
        const aid = `S${String(s).padStart(2, "0")}`;
        // Câu 1: hầu hết sai (LOW_P); câu 2: đúng một nửa. Mọi lượt S00 trả lời rất nhanh.
        events.push(ev(aid, "Q01", 1, s === 0 ? "A" : "B", { time_spent_ms: s === 0 ? 100 : 10000 }));
        events.push(ev(aid, "Q02", 2, s % 2 === 0 ? "A" : "C", { time_spent_ms: s === 0 ? 100 : 10000 }));
      }
      events.push(ev("S00", "Q99", 3, "A"));
      const report = analyze(events, answerKey, bank, { variants: [variant] });

      expect(Object.keys(report).sort()).toEqual(["attempts", "items", "warnings"]);
      const item = report.items.find((i) => i.question_id === "Q01")!;
      expect(item.option_counts).toMatchObject({ A: 1, B: 19 });
      expect(item).toMatchObject({ n: 20, blank_count: 0, correct_count: 1, stable: expect.any(Boolean) });
      const flag = item.flags.find((f) => f.code === "LOW_P")!;
      expect(Object.keys(flag).sort()).toEqual(["code", "reason"]);
      expect(flag.reason.length).toBeGreaterThan(0);
      const reason = report.attempts.find((a) => a.attempt_id === "S00")!.reasons[0]!;
      expect(reason.code).toBe("RAPID_ANSWERS");
      expect(Object.keys(reason).sort()).toEqual(["code", "reason"]);
      expect(report.warnings.length).toBeGreaterThan(0);
      for (const w of report.warnings) expect(typeof w.message).toBe("string");
    });
  });
});
