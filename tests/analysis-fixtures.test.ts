/// <reference types="vite/client" />
// Kiểm dữ liệu giả lập: đúng hợp đồng ADR 0002 và tín hiệu sai đáp án thật sự có trong số liệu.
import { describe, expect, it } from "vitest";
import type { AnswerKey, AttemptEvent, ExamVariant, Question } from "../packages/core/src/schema";

interface Fixture {
  name: string;
  note: string;
  expected: {
    wrong_key: Record<string, string>;
    hard_but_correct_key: string[];
    zero_variance: string[];
    rapid_students: string[];
    insufficient_n: boolean;
  };
  questions: Question[];
  variants: ExamVariant[];
  answerKey: AnswerKey;
  events: AttemptEvent[];
}

const fixtures = Object.values(
  import.meta.glob<Fixture>("../fixtures/analysis/*.json", { eager: true, import: "default" }),
);

const mean = (xs: number[]): number => xs.reduce((s, x) => s + x, 0) / xs.length;

/** Pearson giữa đúng/sai của câu và tổng điểm các câu còn lại; null khi phương sai 0. */
function itemRest(f: Fixture, id: string): number | null {
  const key = new Map(f.questions.map((q) => [q.id, q.correct[0]!]));
  const byStudent = new Map<string, { x: number; rest: number }>();
  for (const e of f.events) {
    const row = byStudent.get(e.student_code) ?? { x: 0, rest: 0 };
    const hit = e.selected === key.get(e.question_id) ? 1 : 0;
    if (e.question_id === id) row.x = hit;
    else row.rest += hit;
    byStudent.set(e.student_code, row);
  }
  const rows = [...byStudent.values()];
  const mx = mean(rows.map((r) => r.x));
  const my = mean(rows.map((r) => r.rest));
  const sx = mean(rows.map((r) => (r.x - mx) ** 2));
  const sy = mean(rows.map((r) => (r.rest - my) ** 2));
  if (sx === 0 || sy === 0) return null;
  return mean(rows.map((r) => (r.x - mx) * (r.rest - my))) / Math.sqrt(sx * sy);
}

const chosen = (f: Fixture, id: string, option: string): number =>
  f.events.filter((e) => e.question_id === id && e.selected === option).length;

describe("fixtures/analysis", () => {
  it("có ba bộ: online, thi giấy, lớp dưới 20 học sinh", () => {
    expect(fixtures.map((f) => f.name).sort()).toEqual(["class-15-small", "class-36-paper", "class-80-online"]);
  });

  describe.each(fixtures)("$name", (f) => {
    it("mỗi học sinh trả lời đủ câu theo đúng mã đề", () => {
      const students = new Set(f.events.map((e) => e.student_code));
      expect(f.events).toHaveLength(students.size * f.questions.length);
      expect(f.expected.insufficient_n).toBe(students.size < 20);
      expect(new Set(f.events.map((e) => `${e.student_code}|${e.question_id}`)).size).toBe(f.events.length);
      for (const e of f.events) {
        const item = f.variants.find((v) => v.variant_code === e.variant_code)!.items[e.position - 1]!;
        expect(item.question_id).toBe(e.question_id);
        if (e.selected !== null) expect(item.option_order).toContain(e.selected);
      }
    });

    it("answerKey là nhãn in của đáp án trong từng mã đề", () => {
      const key = new Map(f.questions.map((q) => [q.id, q.correct[0]!]));
      for (const v of f.variants) {
        expect(f.answerKey.variants[v.variant_code]).toEqual(
          v.items.map((i) => "ABCD"[i.option_order.indexOf(key.get(i.question_id)!)]),
        );
      }
    });

    it("câu sai đáp án: phương án thật được chọn nhiều hơn đáp án ghi", () => {
      for (const [id, truth] of Object.entries(f.expected.wrong_key)) {
        const recorded = f.questions.find((q) => q.id === id)!.correct[0]!;
        expect(recorded, id).not.toBe(truth);
        expect(chosen(f, id, truth), id).toBeGreaterThan(chosen(f, id, recorded));
      }
    });

    it.runIf(!f.expected.insufficient_n)("câu sai đáp án có r_pb âm, câu còn lại không âm", () => {
      for (const q of f.questions) {
        const r = itemRest(f, q.id);
        if (q.id in f.expected.wrong_key) expect(r, q.id).toBeLessThan(0);
        else if (f.expected.zero_variance.includes(q.id)) expect(r, q.id).toBeNull();
        else if (!f.expected.hard_but_correct_key.includes(q.id)) expect(r, q.id).toBeGreaterThanOrEqual(0);
      }
    });

    it("thời gian: null khi thi giấy; em làm bừa có ≥30% câu dưới 10% thời gian trung bình", () => {
      if (f.name === "class-36-paper") {
        expect(f.events.every((e) => e.time_spent_ms === null)).toBe(true);
        return;
      }
      const avg = new Map(
        f.questions.map((q) => [q.id, mean(f.events.filter((e) => e.question_id === q.id).map((e) => e.time_spent_ms!))]),
      );
      const flagged = [...new Set(f.events.map((e) => e.student_code))].filter((s) => {
        const own = f.events.filter((e) => e.student_code === s);
        return own.filter((e) => e.time_spent_ms! < 0.1 * avg.get(e.question_id)!).length >= 0.3 * own.length;
      });
      expect(flagged.sort()).toEqual(f.expected.rapid_students);
    });
  });
});
