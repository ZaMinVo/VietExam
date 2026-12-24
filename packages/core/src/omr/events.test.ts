import { describe, expect, it } from "vitest";
import { importPaperAnswers } from "../import/paper";
import type { AnswerKey, ExamVariant } from "../schema";
import { confirmedFromScan, toAttemptEvents } from "./events";
import type { AnswerRead, ConfirmedSheet, ScannedSheet } from "./types";

const variants: ExamVariant[] = [
  {
    variant_code: "101",
    seed: "s",
    items: [
      { position: 1, question_id: "q1", option_order: ["C", "A", "B", "D"] },
      { position: 2, question_id: "q2", option_order: ["A", "B", "C", "D"] },
    ],
  },
];
const key: AnswerKey = { exam_id: "e1", variants: { "101": ["C", "B"] } };
const sheet = (over: Partial<ConfirmedSheet> = {}): ConfirmedSheet => ({
  studentCode: "000007",
  variantCode: "101",
  answers: ["A", null],
  ...over,
});

describe("toAttemptEvents", () => {
  it("gives the same events as typing the sheet into the CSV", () => {
    const at = "2026-12-24T01:00:00.000Z";
    const csv = "student_code,variant_code,1,2\n000007,101,A,";
    const bytes = Uint8Array.from(csv, (c) => c.charCodeAt(0));
    const expected = importPaperAnswers(bytes, key, variants, { answered_at: at });
    expect(expected.events).toHaveLength(2);
    expect(toAttemptEvents([sheet()], key, variants, { answered_at: at })).toEqual(expected);
  });

  it("keeps the latest scan of the same student and says so", () => {
    const result = toAttemptEvents([sheet(), sheet({ answers: ["B", "C"] })], key, variants);
    expect(result.events.map((e) => e.selected)).toEqual(["A", "C"]);
    expect(result.warnings.some((w) => w.message.includes("000007"))).toBe(true);
  });

  it("skips a printed sheet with fewer questions than the variant", () => {
    const result = toAttemptEvents([sheet({ answers: ["A"] })], key, variants);
    expect(result.events).toEqual([]);
    expect(result.warnings).toMatchObject([{ code: "BAD_ROW", severity: "warning" }]);
  });

  it("ignores blank extra rows but refuses marks beyond the variant", () => {
    expect(toAttemptEvents([sheet({ answers: ["A", "B", null] })], key, variants).events).toHaveLength(2);
    expect(toAttemptEvents([sheet({ answers: ["A", "B", "C"] })], key, variants).events).toEqual([]);
  });

  it.each([
    ["SBD with a comma", { studentCode: "1,2" }],
    ["empty SBD", { studentCode: "" }],
    ["mã đề with a newline", { variantCode: "101\nx" }],
    ["unknown label", { answers: ["E" as "A", null] }],
  ])("refuses a %s instead of writing it into the CSV", (_, over) => {
    const result = toAttemptEvents([sheet(over)], key, variants);
    expect(result.events).toEqual([]);
    expect(result.warnings).toMatchObject([{ code: "BAD_ROW" }]);
  });
});

describe("confirmedFromScan", () => {
  const answer = (selected: AnswerRead["selected"], uncertain = false): AnswerRead => ({
    position: 1,
    selected,
    uncertain,
    fills: [0, 0, 0, 0],
  });
  const code = (value: string) => ({ value, uncertain: false, digits: [] });
  const scan: ScannedSheet = {
    questionCount: 1,
    studentCode: code("000007"),
    variantCode: code("101"),
    answers: [answer("A")],
    blocked: false,
    corners: [],
  };

  it("turns a certain scan into a confirmed sheet", () => {
    expect(confirmedFromScan(scan)).toEqual({ studentCode: "000007", variantCode: "101", answers: ["A"] });
  });

  it("returns nothing while anything needs the teacher", () => {
    expect(confirmedFromScan({ ...scan, blocked: true })).toBeUndefined();
    expect(confirmedFromScan({ ...scan, answers: [answer("A", true)] })).toBeUndefined();
  });
});
