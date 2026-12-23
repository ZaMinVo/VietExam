import { describe, expect, it } from "vitest";
import { mixExam } from "../mix/mix";
import type { AnswerKey, AttemptEvent, ExamVariant, Question } from "../schema";
import { analyze } from "./analyze";

const bank: Question[] = Array.from({ length: 12 }, (_, i) => ({
  id: `q${String(i + 1).padStart(2, "0")}`,
  type: "single",
  stem: [{ kind: "text", text: `Câu ${i + 1}` }],
  options: ["A", "B", "C", "D"].map((id) => ({ id, content: [{ kind: "text", text: id }] })),
  correct: ["ABCD"[i % 4]!],
  keep_option_order: false,
  topic: "",
  tags: [],
  source: { file: "t", locator: "row 1" },
  simhash: "",
  low_confidence_hash: false,
  has_media: false,
  has_ole_equation: false,
}));

const { variants, answerKey } = mixExam(bank, {
  variant_count: 2,
  seed: "s",
  question_ids: bank.map((q) => q.id),
  locked_tail: [],
  shuffle_options: true,
  balance_topics: false,
});

// What student s picked, by question: independent of the variant they sat.
const picked = (s: number, q: number) => (q <= s % 13 ? bank[q]!.correct[0]! : "ABCD"[(s + q) % 4]!);

function sit(variantOf: (s: number) => ExamVariant): AttemptEvent[] {
  return Array.from({ length: 30 }, (_, s) => s).flatMap((s) =>
    variantOf(s).items.map((item) => ({
      attempt_id: `a${String(s).padStart(2, "0")}`,
      session_id: "s",
      student_code: `HS${s}`,
      variant_code: variantOf(s).variant_code,
      question_id: item.question_id,
      position: item.position,
      selected: picked(s, bank.findIndex((q) => q.id === item.question_id)),
      time_spent_ms: 20_000 + s,
      answered_at: "2026-01-01T00:00:00.000Z",
    })),
  );
}

const withoutCode = (report: ReturnType<typeof analyze>) => ({
  ...report,
  attempts: report.attempts.map((a) => ({ ...a, variant_code: "" })),
});

describe("analyze with variants", () => {
  it("two differently mixed variants give the same report as one variant", () => {
    const [first, second] = [variants[0]!, variants[1]!];
    expect(answerKey.variants[first.variant_code]).not.toEqual(answerKey.variants[second.variant_code]);
    const mixed = analyze(sit((s) => (s % 2 ? second : first)), answerKey, bank, { variants });
    const single = analyze(sit(() => first), answerKey, bank, { variants });
    expect(withoutCode(mixed)).toEqual(withoutCode(single));
    expect(mixed.items[0]!.correct_count).toBeGreaterThan(0);
  });

  it("scores by the answer key, not by the bank's `correct`", () => {
    const edited = bank.map((q) => ({ ...q, correct: ["D"] }));
    const events = sit((s) => variants[s % 2]!);
    expect(analyze(events, answerKey, edited, { variants })).toEqual(
      analyze(events, answerKey, bank, { variants }),
    );
  });

  it("refuses several variant codes without `variants`", () => {
    expect(() => analyze(sit(() => variants[0]!), answerKey, bank)).toThrow(RangeError);
  });

  it("refuses a key that does not fit the variants", () => {
    const run = (key: AnswerKey, v: ExamVariant[] = variants) => () => analyze([], key, bank, { variants: v });
    const [code, labels] = Object.entries(answerKey.variants)[0]!;
    const change = (next: string[]) => ({ ...answerKey, variants: { ...answerKey.variants, [code]: next } });
    expect(run(change(labels.slice(1)))).toThrow(RangeError);
    expect(run(change(["Z", ...labels.slice(1)]))).toThrow(RangeError);
    // One variant's key now names another option for the same question.
    expect(run(change([labels[0] === "A" ? "B" : "A", ...labels.slice(1)]))).toThrow(RangeError);
    expect(run(answerKey, [variants[0]!])).toThrow(RangeError);
  });

  it("skips an answer to a question that is not on the student's variant", () => {
    const one = mixExam(bank, {
      variant_count: 1,
      seed: "s",
      question_ids: ["q01"],
      locked_tail: [],
      shuffle_options: false,
      balance_topics: false,
    });
    const event = sit(() => variants[0]!)[0]!;
    const report = analyze(
      [{ ...event, variant_code: "101", question_id: "q02" }],
      one.answerKey,
      bank,
      { variants: one.variants },
    );
    expect(report.attempts).toEqual([]);
    expect(report.warnings.map((w) => w.code)).toEqual(["UNKNOWN_QUESTION"]);
  });
});
