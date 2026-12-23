/// <reference types="vite/client" />
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="../types/papaparse.d.ts" />
import Papa from "papaparse";
import { describe, expect, it } from "vitest";
import { analyze } from "../analyze/analyze";
import type { AnalysisReport, AnswerKey, AttemptEvent, ExamVariant, Question } from "../schema";
import { exportReport } from "./report";

interface Fixture {
  name: string;
  questions: Question[];
  variants: ExamVariant[];
  answerKey: AnswerKey;
  events: AttemptEvent[];
}

const fixtures = Object.values(
  import.meta.glob<Fixture>("../../../../fixtures/analysis/*.json", { eager: true, import: "default" }),
);
const run = (f: Fixture, events = f.events) => analyze(events, f.answerKey, f.questions, { variants: f.variants });
const named = (name: string) => fixtures.find((f) => f.name === name)!;

// The core tsconfig has no DOM or Node types.
declare const TextDecoder: new (label: string, options: { ignoreBOM: boolean }) => { decode: (b: Uint8Array) => string };

function read(report: AnalysisReport, table: "items" | "attempts") {
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(exportReport(report, "csv", { table }));
  expect(text.startsWith("\uFEFF")).toBe(true);
  const [header, ...rows] = Papa.parse(text.slice(1).replace(/\r\n$/, ""), { delimiter: "," }).data;
  const column = (name: string) => {
    const at = header!.indexOf(name);
    expect(at, name).toBeGreaterThanOrEqual(0);
    return at;
  };
  return { header: header!, rows, column };
}

const NOTE = "không có dữ liệu thời gian";

describe("exportReport csv", () => {
  it.each(fixtures)("item numbers match analyze: $name", (fixture) => {
    const report = run(fixture);
    const { rows, column } = read(report, "items");
    expect(rows).toHaveLength(report.items.length);
    report.items.forEach((item, i) => {
      const cell = (name: string) => rows[i]![column(name)]!;
      expect(cell("Câu")).toBe(item.question_id);
      expect(Number(cell("Số trả lời"))).toBe(item.n);
      expect(Number(cell("Bỏ trống"))).toBe(item.blank_count);
      expect(Number(cell("Số đúng"))).toBe(item.correct_count);
      for (const [id, count] of Object.entries(item.option_counts)) expect(Number(cell(`Chọn ${id}`))).toBe(count);
      for (const [name, metric] of [["p", item.p], ["p thấp", item.p_low], ["p cao", item.p_high], ["r_pb", item.r_pb]] as const) {
        if (metric.value === null) expect(Number.isNaN(Number(cell(name))), name).toBe(true);
        else expect(Number(cell(name)), name).toBeCloseTo(metric.value, 4);
      }
      expect(cell("Cờ")).toBe(item.flags.map((f) => f.code).join("; "));
    });
  });

  it.each(fixtures)("student numbers match analyze: $name", (fixture) => {
    const report = run(fixture);
    const { rows, column } = read(report, "attempts");
    report.attempts.forEach((attempt, i) => {
      const cell = (name: string) => rows[i]![column(name)]!;
      expect(cell("student_code")).toBe(attempt.student_code);
      expect(Number(cell("Điểm (số câu đúng)"))).toBe(attempt.score);
      expect(Number(cell("Số câu trả lời"))).toBe(attempt.answered);
      for (const [name, metric] of [["H^T", attempt.h_t], ["Tỉ lệ trả lời quá nhanh", attempt.rapid_share]] as const) {
        if (metric.value === null) expect(Number.isNaN(Number(cell(name))), name).toBe(true);
        else expect(Number(cell(name)), name).toBeCloseTo(metric.value, 4);
      }
      expect(cell("Cần xem lại")).toBe(attempt.needs_review ? "có" : "");
    });
  });

  it("writes negative numbers as numbers, not as quoted text", () => {
    const report = run(named("class-80-online"));
    const { rows, column } = read(report, "items");
    const negative = rows.map((r) => r[column("r_pb")]!).filter((v) => v.includes("-"));
    expect(negative.length).toBeGreaterThan(0);
    for (const v of negative) expect(v).toMatch(/^-\d/);
  });

  it("neutralises formulas in student_code and ids", () => {
    const f = named("class-15-small");
    const first = f.events[0]!.student_code;
    const report = run(f, f.events.map((e) => (e.student_code === first ? { ...e, student_code: "=1+1" } : e)));
    report.items[0]!.question_id = "@cmd";
    const attempts = read(report, "attempts");
    expect(attempts.rows.map((r) => r[attempts.column("student_code")])).toContain("'=1+1");
    const items = read(report, "items");
    expect(items.rows[0]![items.column("Câu")]).toBe("'@cmd");
  });

  it("identifies a student by student_code only", () => {
    const report = run(named("class-80-online"));
    const { header, rows } = read(report, "attempts");
    expect(header.join()).not.toMatch(/attempt|session|answered_at/i);
    expect(rows.flat()).not.toContain(report.attempts[0]!.attempt_id);
  });

  it("adds a note when there is no timing data (paper exam)", () => {
    const paper = run(named("class-36-paper"));
    const { rows } = read(paper, "attempts");
    expect(rows).toHaveLength(paper.attempts.length + 1);
    expect(rows.at(-1)![0]).toContain(NOTE);
    const online = read(run(named("class-80-online")), "attempts");
    expect(online.rows.flat().join()).not.toContain(NOTE);
  });

  it("an empty report is just the header", () => {
    const empty = { items: [], attempts: [], warnings: [] };
    expect(read(empty, "items").rows).toEqual([]);
    expect(read(empty, "attempts").rows).toEqual([]);
  });

  it("writes empty string instead of NaN or Infinity for non-finite metrics", () => {
    const report: AnalysisReport = {
      items: [
        {
          question_id: "q1",
          n: 1,
          blank_count: 0,
          correct_count: 1,
          option_counts: { A: 1 },
          p: { value: Number.NaN },
          p_low: { value: Number.POSITIVE_INFINITY },
          p_high: { value: Number.NEGATIVE_INFINITY },
          r_pb: { value: Number.NaN, reason_if_null: "ZERO_VARIANCE" },
          stable: false,
          flags: [],
        },
      ],
      attempts: [
        {
          attempt_id: "a1",
          student_code: "HS-01",
          variant_code: "101",
          score: 1,
          answered: 1,
          h_t: { value: Number.NaN },
          rapid_share: { value: Number.POSITIVE_INFINITY },
          needs_review: false,
          reasons: [],
        },
      ],
      warnings: [],
    };
    const items = read(report, "items");
    expect(items.rows[0]![items.column("p")]).toBe("");
    expect(items.rows[0]![items.column("p thấp")]).toBe("");
    expect(items.rows[0]![items.column("p cao")]).toBe("");
    expect(items.rows[0]![items.column("r_pb")]).toBe("không phân biệt được");
    const attempts = read(report, "attempts");
    expect(attempts.rows[0]![attempts.column("H^T")]).toBe("");
    expect(attempts.rows[0]![attempts.column("Tỉ lệ trả lời quá nhanh")]).toBe("");
  });
});
