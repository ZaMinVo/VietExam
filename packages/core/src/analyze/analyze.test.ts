import { describe, expect, it } from "vitest";
import type { AnswerKey, AttemptEvent, Question } from "../schema";
import { analyze } from "./analyze";

const IDS = ["A", "B", "C", "D"];
const bank = (items: number, key = "A"): Question[] =>
  Array.from({ length: items }, (_, i) => ({
    id: `q${String(i + 1).padStart(2, "0")}`,
    type: "single",
    stem: [{ kind: "text", text: `Câu ${i + 1}` }],
    options: IDS.map((id) => ({ id, content: [{ kind: "text", text: id }] })),
    correct: [key],
    keep_option_order: false,
    topic: "",
    tags: [],
    source: { file: "t", locator: "row 1" },
    simhash: "",
    low_confidence_hash: false,
    has_media: false,
    has_ole_equation: false,
  }));

const keyFor = (questions: Question[]): AnswerKey => ({
  exam_id: "e",
  variants: { "101": questions.map((q) => q.correct[0]!) },
});

/** rows[s][i] is the option student s picked for question i (null = blank). */
function sit(rows: (string | null)[][], ms: (s: number, i: number) => number | null = () => 30_000): AttemptEvent[] {
  return rows.flatMap((row, s) =>
    row.map((selected, i) => ({
      attempt_id: `a${String(s).padStart(3, "0")}`,
      session_id: "s",
      student_code: `HS${s}`,
      variant_code: "101",
      question_id: `q${String(i + 1).padStart(2, "0")}`,
      position: i + 1,
      selected,
      time_spent_ms: ms(s, i),
      answered_at: "2026-01-01T00:00:00.000Z",
    })),
  );
}

const run = (rows: (string | null)[][], ms?: Parameters<typeof sit>[1], opts?: Parameters<typeof analyze>[3]) => {
  const questions = bank(rows[0]!.length);
  return analyze(sit(rows, ms), keyFor(questions), questions, opts);
};

// Guttman pattern: `items` items from easiest to hardest, student s solves the first (s % (items - 1)) + 1.
const guttman = (students: number, items = 10) =>
  Array.from({ length: students }, (_, s) =>
    Array.from({ length: items }, (_, i) => (i <= s % (items - 1) ? "A" : "B")),
  );

describe("hand-computed values", () => {
  it("p and Wilson 95% interval: 15 of 20 correct", () => {
    const item = run(Array.from({ length: 20 }, (_, s) => [s < 15 ? "A" : "B"])).items[0]!;
    expect(item.p.value).toBe(0.75);
    expect(item.p_low.value).toBeCloseTo(0.531299, 5);
    expect(item.p_high.value).toBeCloseTo(0.888138, 5);
    expect(item.option_counts).toEqual({ A: 15, B: 5, C: 0, D: 0 });
    expect(item.stable).toBe(false); // only 5 wrong answers
  });

  it("item-rest correlation: the phi of an 8/2/4/6 table is 0.408248", () => {
    const rows = [
      ...Array.from({ length: 8 }, () => ["A", "A"]),
      ...Array.from({ length: 2 }, () => ["A", "B"]),
      ...Array.from({ length: 4 }, () => ["B", "A"]),
      ...Array.from({ length: 6 }, () => ["B", "B"]),
    ];
    const [first, second] = run(rows).items;
    expect(first!.r_pb.value).toBeCloseTo(0.408248, 6);
    expect(second!.r_pb.value).toBeCloseTo(0.408248, 6);
  });

  it("H^T: 1 for a Guttman pattern, negative and flagged for a reversed student", () => {
    const reversedRow = Array.from({ length: 15 }, (_, i) => (i < 10 ? "B" : "A"));
    const rows = [...guttman(27, 15), reversedRow];
    const clean = run(guttman(27, 15));
    for (const a of clean.attempts) expect(a.h_t.value).toBeCloseTo(1, 10);
    expect(clean.attempts.some((a) => a.needs_review)).toBe(false);

    const reversed = run(rows).attempts.at(-1)!;
    expect(reversed.h_t.value).toBeLessThan(0);
    expect(reversed.needs_review).toBe(true);
    expect(reversed.reasons.map((r) => r.code)).toEqual(["LOW_HT"]);
  });

  it("skips H^T and LOW_HT by default when an exam has fewer than 15 items (12 items)", () => {
    const reversedRow = Array.from({ length: 12 }, (_, i) => (i < 9 ? "B" : "A"));
    const rows = [...guttman(27, 12), reversedRow];
    const report = run(rows);
    for (const a of report.attempts) {
      expect(a.h_t).toEqual({ value: null, reason_if_null: "INSUFFICIENT_N" });
      expect(a.reasons.map((r) => r.code)).not.toContain("LOW_HT");
    }
  });
});

describe("small or missing data", () => {
  it("10 students: counts only, no flags, no NaN", () => {
    const report = run(Array.from({ length: 10 }, () => Array.from({ length: 10 }, () => "B")));
    expect(report.items.flatMap((i) => i.flags)).toEqual([]);
    expect(report.attempts.some((a) => a.needs_review)).toBe(false);
    expect(report.items[0]!.p).toEqual({ value: null, reason_if_null: "INSUFFICIENT_N" });
    expect(report.items[0]!.option_counts).toEqual({ A: 0, B: 10, C: 0, D: 0 });
    expect(report.attempts[0]!.h_t.reason_if_null).toBe("INSUFFICIENT_N");
    expect(JSON.stringify(report)).not.toMatch(/NaN|Infinity/);
  });

  it("counts students who answered, not blanks, towards the minimum of 20", () => {
    const report = run(Array.from({ length: 25 }, (_, s) => [s < 19 ? "B" : null, "A"]));
    expect(report.items[0]).toMatchObject({ n: 19, blank_count: 6, flags: [] });
    expect(report.items[0]!.p.reason_if_null).toBe("INSUFFICIENT_N");
  });

  it("a missing event counts as a blank", () => {
    const rows = Array.from({ length: 20 }, () => ["A", "A"]);
    const questions = bank(2);
    const events = sit(rows).filter((e) => !(e.attempt_id === "a000" && e.question_id === "q02"));
    const report = analyze(events, keyFor(questions), questions);
    expect(report.items[1]).toMatchObject({ n: 19, blank_count: 1 });
    expect(report.attempts[0]).toMatchObject({ score: 1, answered: 1 });
  });

  it("zero variance: null r_pb with a warning", () => {
    const report = run(Array.from({ length: 20 }, () => ["A"]));
    expect(report.items[0]!.r_pb).toEqual({ value: null, reason_if_null: "ZERO_VARIANCE" });
    expect(report.items[0]!.flags).toEqual([]);
    expect(report.warnings).toContainEqual(expect.objectContaining({ code: "ZERO_VARIANCE", question_id: "q01" }));
    expect(report.attempts[0]!.h_t.reason_if_null).toBe("INSUFFICIENT_N"); // fewer than 15 items
  });

  it("paper exam: NO_TIMING instead of a rapid share", () => {
    const report = run(guttman(20), () => null);
    expect(report.attempts[0]!.rapid_share).toEqual({ value: null, reason_if_null: "NO_TIMING" });
  });
});

describe("flags", () => {
  it("explains low p, negative r_pb and a distractor that beats the key", () => {
    // Question 1's key is wrong: the 15 strongest pick B.
    const rows = Array.from({ length: 30 }, (_, s) =>
      s < 24 ? ["B", "A", "A"] : ["A", "B", s % 2 ? "A" : "B"],
    );
    const item = run(rows).items[0]!;
    expect(item.flags.map((f) => f.code)).toEqual(["LOW_P", "NEGATIVE_RPB", "DISTRACTOR_OVER_KEY"]);
    for (const flag of item.flags) expect(flag.reason.length).toBeGreaterThan(10);
  });

  it("flags answers faster than 10% of the question mean on 30% of the questions", () => {
    const report = run(guttman(30), (s, i) => (s === 0 && i < 3 ? 500 : s === 1 && i < 2 ? 500 : 30_000));
    expect(report.attempts[0]!.rapid_share.value).toBe(0.3);
    expect(report.attempts[0]!.reasons.map((r) => r.code)).toContain("RAPID_ANSWERS");
    expect(report.attempts[1]!.reasons.map((r) => r.code)).not.toContain("RAPID_ANSWERS");
  });

  it("never uses the word for cheating", () => {
    const report = run(guttman(30), (s, i) => (s === 0 && i < 5 ? 1 : 30_000));
    expect(JSON.stringify(report).toLowerCase()).not.toContain("gian lận");
  });
});

describe("untrusted events", () => {
  it("skips unknown questions and variants and cleans bad values, with warnings", () => {
    const questions = bank(1);
    const good = sit(Array.from({ length: 20 }, () => ["A"]));
    const bad: AttemptEvent[] = [
      { ...good[0]!, attempt_id: "x1", question_id: "__proto__" },
      { ...good[0]!, attempt_id: "x2", variant_code: "constructor" },
      { ...good[0]!, selected: "Z", time_spent_ms: Number.NaN },
    ];
    const report = analyze([...good, ...bad], keyFor(questions), questions);
    expect(report.attempts).toHaveLength(20);
    expect(report.items[0]).toMatchObject({ n: 19, blank_count: 1 }); // the later answer "Z" replaced "A"
    expect(report.warnings.map((w) => w.code).sort()).toEqual(
      ["DUPLICATE_ANSWER", "INVALID_SELECTION", "UNKNOWN_QUESTION", "UNKNOWN_VARIANT"],
    );
    expect(JSON.stringify(report)).not.toContain("NaN");
  });

  it("handles no events at all", () => {
    const questions = bank(1);
    expect(analyze([], keyFor(questions), questions)).toEqual({ items: [], attempts: [], warnings: [] });
  });
});
