/// <reference types="vite/client" />
// Runs analyze on the simulated classes in fixtures/analysis. `expected` is read by the test only.
import { describe, expect, it } from "vitest";
import { analyze } from "../src/analyze/analyze";
import type { AnswerKey, AttemptEvent, ExamVariant, Question } from "../src/schema";

interface Fixture {
  name: string;
  questions: Question[];
  variants: ExamVariant[];
  answerKey: AnswerKey;
  events: AttemptEvent[];
  expected: {
    wrong_key: Record<string, string>;
    zero_variance: string[];
    rapid_students: string[];
    insufficient_n: boolean;
  };
}

const fixtures = Object.values(
  import.meta.glob<Fixture>("../../../fixtures/analysis/*.json", { eager: true, import: "default" }),
);

describe("analyze on fixtures/analysis", () => {
  it("finds all three classes", () => expect(fixtures).toHaveLength(3));

  it.each(fixtures)("$name", ({ name, questions, variants, answerKey, events, expected }) => {
    const report = analyze(events, answerKey, questions, { variants });
    const flagged = report.items.filter((i) => i.flags.length > 0);
    const reviewed = report.attempts.filter((a) => a.needs_review);
    console.log(
      `${name}: flagged items ${flagged.map((i) => `${i.question_id}[${i.flags.map((f) => f.code)}]`).join(" ") || "none"}; ` +
        `review ${reviewed.map((a) => `${a.student_code}[${a.reasons.map((r) => r.code)}]`).join(" ") || "none"}`,
    );
    expect(JSON.stringify(report)).not.toMatch(/NaN|Infinity/);

    if (expected.insufficient_n) {
      expect(flagged).toEqual([]);
      expect(reviewed).toEqual([]);
      return;
    }
    for (const [id, trueKey] of Object.entries(expected.wrong_key)) {
      const item = report.items.find((i) => i.question_id === id)!;
      expect(item.flags.map((f) => f.code)).toContain("DISTRACTOR_OVER_KEY");
      // The most chosen option is the answer that should have been recorded.
      const [top] = Object.entries(item.option_counts).sort((a, b) => b[1] - a[1])[0]!;
      expect(top).toBe(trueKey);
    }
    for (const id of expected.zero_variance) {
      expect(report.items.find((i) => i.question_id === id)!.r_pb.reason_if_null).toBe("ZERO_VARIANCE");
    }
    const rapid = reviewed.filter((a) => a.reasons.some((r) => r.code === "RAPID_ANSWERS"));
    expect(rapid.map((a) => a.student_code).sort()).toEqual(expected.rapid_students);

    if (name === "class-36-paper") {
      expect(questions).toHaveLength(12);
      for (const a of report.attempts) {
        expect(a.h_t).toEqual({ value: null, reason_if_null: "INSUFFICIENT_N" });
        expect(a.reasons.map((r) => r.code)).not.toContain("LOW_HT");
      }
    }
  });
});
