import { describe, expect, it } from "vitest";
import type { ExamVariant, Question } from "../schema";
import { importCsv } from "../import/csv";
import { escapeCsvCell, toCsv } from "./csv";
import { exportExam } from "./exam";

declare const TextDecoder: new (l: string, o?: { ignoreBOM: boolean }) => { decode: (b: Uint8Array) => string };
const text = (b: Uint8Array) => new TextDecoder("utf-8", { ignoreBOM: true }).decode(b);

describe("CSV export", () => {
  it.each(["=1+1", "+1", "-5", "@SUM(A1)"])("neutralises a cell starting %j", (value) => {
    expect(escapeCsvCell(value)).toBe(`"'${value}"`);
  });

  // A tab or line break can end the field for some readers, so the "=" behind it is prefixed too.
  it.each(["\t", "\r", "\n"])("neutralises a cell starting %j before a formula", (start) => {
    expect(escapeCsvCell(`${start}=1`)).toBe(`"'${start}'=1"`);
  });

  it("quotes every cell and doubles quotes", () => {
    expect(toCsv([["a,b", 'x "y"', "1=1", ""]])).toBe('"a,b","x ""y""","1=1",""\r\n');
  });

  const q: Question = {
    id: "q1",
    type: "single",
    stem: [{ kind: "text", text: "=HYPERLINK(\"x\")" }],
    options: [
      { id: "A", content: [{ kind: "text", text: "-1" }] },
      { id: "B", content: [{ kind: "text", text: "hai" }] },
    ],
    correct: ["A"],
    keep_option_order: false,
    topic: "",
    tags: [],
    source: { file: "f", locator: "row 2" },
    simhash: "0000000000000000",
    low_confidence_hash: true,
    has_media: false,
    has_ole_equation: false,
  };
  const variant: ExamVariant = {
    variant_code: "101",
    seed: "s",
    items: [{ position: 1, question_id: "q1", option_order: ["B", "A"] }],
  };

  it("writes a variant in display order, escaped, with a BOM and no answers", () => {
    expect(text(exportExam(variant, [q], "csv"))).toBe(
      '\uFEFF"variant_code","position","question","A","B"\r\n"101","1","\'=HYPERLINK(""x"")","hai","\'-1"\r\n',
    );
  });

  it("produces a file the importer reads once an answer column is added", () => {
    const csv = toCsv([["question", "A", "B", "answer"], ["x, y", "1", "2", "B"]]);
    const bytes = Uint8Array.from([...csv].map((c) => c.charCodeAt(0)));
    expect(importCsv(bytes, "r.csv").questions).toHaveLength(1);
  });

  it("rejects what it cannot export", () => {
    expect(() => exportExam(variant, [], "csv")).toThrow(RangeError);
    expect(() => exportExam(variant, [q], "docx")).toThrow(/docx/);
    const bad = { ...variant, items: [{ position: 1, question_id: "q1", option_order: ["Z"] }] };
    expect(() => exportExam(bad, [q], "csv")).toThrow(RangeError);
  });
});
