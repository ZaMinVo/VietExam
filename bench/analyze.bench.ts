// Tính năng 3: phân tích đề và lớp. Dữ liệu lớp là giả lập (fixtures/analysis).
import { performance } from "node:perf_hooks";
import { it } from "vitest";
import { analyze } from "../packages/core/src/analyze/analyze";
import { toCsv } from "../packages/core/src/export/csv";
import type { AnswerKey, AttemptEvent, ExamVariant, Question } from "../packages/core/src/schema";
import { pct, record } from "./record";

const F = "3. Phân tích đề và lớp";

interface Fixture {
  name: string;
  questions: Question[];
  variants: ExamVariant[];
  answerKey: AnswerKey;
  events: AttemptEvent[];
  expected: { wrong_key: Record<string, string>; rapid_students: string[]; insufficient_n: boolean };
}

it("Cờ câu sai đáp án và bài bất thường", () => {
  const fixtures = Object.values(import.meta.glob<Fixture>("../fixtures/analysis/*.json", { eager: true, import: "default" }));
  let wrong = 0, found = 0, falseItems = 0, goodItems = 0, rapid = 0, rapidFound = 0, falseReview = 0, smallFlags = 0, nan = 0, ms = 0;
  for (const f of fixtures) {
    const started = performance.now();
    const report = analyze(f.events, f.answerKey, f.questions, { variants: f.variants });
    ms = Math.max(ms, performance.now() - started);
    if (/NaN|Infinity/.test(JSON.stringify(report))) nan++;
    const flagged = report.items.filter((i) => i.flags.length > 0);
    const reviewed = report.attempts.filter((a) => a.needs_review);
    if (f.expected.insufficient_n) {
      smallFlags += flagged.length + reviewed.length;
      continue;
    }
    const bad = Object.keys(f.expected.wrong_key);
    wrong += bad.length;
    found += flagged.filter((i) => bad.includes(i.question_id)).length;
    goodItems += report.items.length - bad.length;
    falseItems += flagged.filter((i) => !bad.includes(i.question_id)).length;
    rapid += f.expected.rapid_students.length;
    rapidFound += reviewed.filter((a) => f.expected.rapid_students.includes(a.student_code)).length;
    falseReview += reviewed.filter((a) => !f.expected.rapid_students.includes(a.student_code)).length;
  }
  record({ feature: F, name: "Bắt được câu sai đáp án", value: `${found}/${wrong}`, target: `${wrong}/${wrong}`, pass: found === wrong });
  record({ feature: F, name: "Câu đúng bị gắn cờ nhầm", value: `${falseItems}/${goodItems} (${pct(falseItems, goodItems)})`, target: "≤ 10%", pass: falseItems / goodItems <= 0.1 });
  record({ feature: F, name: "Bắt được học sinh làm bừa", value: `${rapidFound}/${rapid}`, target: `${rapid}/${rapid}`, pass: rapidFound === rapid });
  record({ feature: F, name: "Lượt làm bình thường bị “cần xem lại”", value: `${falseReview}` });
  record({ feature: F, name: "Cờ ở lớp thiếu dữ liệu (15 em)", value: `${smallFlags}`, target: "0", pass: smallFlags === 0 });
  record({ feature: F, name: "Báo cáo chứa NaN/Infinity", value: `${nan}`, target: "0", pass: nan === 0 });
  record({ feature: F, name: "Thời gian phân tích lớp lớn nhất (80 em)", value: `${ms.toFixed(0)} ms`, target: "≤ 2000 ms", pass: ms <= 2000 });
});

it("Xuất CSV chặn công thức", () => {
  const attacks = ["=1+1", "+1", "-1", "@SUM(A1)", "\t=1", "\r=1", "=HYPERLINK(\"x\")"];
  const open = attacks.filter((a) => /^"[=+\-@\t\r]/.test(toCsv([[a]]))).length;
  record({ feature: F, name: `Ô CSV còn chạy được công thức (${attacks.length} mẫu)`, value: `${open}`, target: "0", pass: open === 0 });
});
