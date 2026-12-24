import { describe, expect, it } from "vitest";
import { importCsv, MAX_CSV_BYTES } from "./csv";

declare const TextEncoder: new () => { encode: (s: string) => Uint8Array };
const bytes = (s: string) => new TextEncoder().encode(s);
const load = (s: string) => importCsv(bytes(s), "de.csv");
const HEADER = "question,A,B,C,D,answer,topic,tags,keep_order,explanation";

describe("importCsv", () => {
  it("reads a question with all columns", () => {
    const { questions, warnings } = load(`${HEADER}\n"1, 2 cộng lại?",1,2,3,4,c,Số học,dễ;lớp 1,x,"Vì 1+2=3"`);
    expect(warnings).toEqual([]);
    expect(questions).toHaveLength(1);
    expect(questions[0]).toMatchObject({
      type: "single",
      stem: [{ kind: "text", text: "1, 2 cộng lại?" }],
      correct: ["C"],
      keep_option_order: true,
      topic: "Số học",
      tags: ["dễ", "lớp 1"],
      source: { file: "de.csv", locator: "row 2" },
      explanation: [{ kind: "text", text: "Vì 1+2=3" }],
      has_media: false,
      has_ole_equation: false,
      low_confidence_hash: true,
    });
    expect(questions[0]!.options.map((o) => o.id)).toEqual(["A", "B", "C", "D"]);
  });

  it("gives exactly one warning with a locator for each of 3 bad rows", () => {
    const { questions, warnings } = load(
      ["question,A,B,C,D,answer", "tốt,1,2,3,4,A", ",1,2,3,4,A", "thiếu đáp án,1,2,3,4,", "sai,1,2,3,4,E", "tốt 2,1,2,,,B"].join("\r\n"),
    );
    expect(questions.map((x) => x.source.locator)).toEqual(["row 2", "row 6"]);
    expect(warnings.map((w) => [w.code, w.severity, w.locator])).toEqual([
      ["BAD_ROW", "warning", "row 3"],
      ["MISSING_ANSWER", "warning", "row 4"],
      ["BAD_ROW", "warning", "row 5"],
    ]);
  });

  it.each([
    ["only one option", "q,1,,,,A", "BAD_ROW"],
    ["a gap between options", "q,1,,3,4,A", "BAD_ROW"],
    ["several answers", 'q,1,2,3,4,"A,B"', "UNSUPPORTED_TYPE"],
    ["more cells than columns", "q,1,2,3,4,A,thừa", "BAD_ROW"],
    ["an unterminated quote", 'q,1,2,3,4,"A', "BAD_ROW"],
  ])("rejects a row with %s", (_, row, code) => {
    const { questions, warnings } = load(`question,A,B,C,D,answer\n${row}`);
    expect(questions).toEqual([]);
    expect(warnings.map((w) => w.code)).toEqual([code]);
  });

  it("rejects a non-single question type", () => {
    const { warnings } = load("question,A,B,answer,type\nq,1,2,A,true_false");
    expect(warnings.map((w) => w.code)).toEqual(["UNSUPPORTED_TYPE"]);
  });

  it("accepts Vietnamese headers, a BOM, semicolons and skips blank rows", () => {
    const { questions, warnings } = load("\uFEFFCâu hỏi;A;B;Đáp án;Chủ đề\n\n;;;;\n1,5 + 1?;2,5;3;A;Toán\n");
    expect(warnings).toEqual([]);
    expect(questions[0]).toMatchObject({ topic: "Toán", source: { locator: "row 4" } });
    expect(questions[0]!.options[0]!.content[0]!.text).toBe("2,5");
  });

  it("reports an ignored column", () => {
    const { questions, warnings } = load("question,A,B,answer,chu de thi\nq,1,2,A,x");
    expect(questions).toHaveLength(1);
    expect(warnings.map((w) => [w.code, w.severity])).toEqual([["UNKNOWN_FORMAT", "info"]]);
  });

  it("gives stable unique ids that ignore the topic", () => {
    const a = load("question,A,B,answer,topic\nq,1,2,A,x\nq,1,2,A,x").questions.map((x) => x.id);
    const b = load("question,A,B,answer,topic\nq,1,2,A,y\nq,1,2,A,y").questions.map((x) => x.id);
    expect(new Set(a).size).toBe(2);
    expect(b).toEqual(a);
  });

  it("rejects a file over 10 MB", () => {
    expect(MAX_CSV_BYTES).toBe(10 * 1024 * 1024);
    const { questions, warnings } = importCsv(new Uint8Array(11 * 1024 * 1024), "to.csv");
    expect(questions).toEqual([]);
    expect(warnings.map((w) => [w.code, w.severity])).toEqual([["FILE_TOO_LARGE", "error"]]);
  });

  it.each([
    ["empty", bytes("")],
    ["not UTF-8", new Uint8Array([0xff, 0xfe, 0x41, 0x00])],
    ["a zip file", new Uint8Array([0x50, 0x4b, 3, 4, 0, 0])],
    ["without the required columns", bytes("a,b\n1,2")],
    ["with a repeated column", bytes("question,A,A,B,answer\nq,1,1,2,A")],
  ])("rejects a file that is %s", (_, data) => {
    const { questions, warnings } = importCsv(data, "x.csv");
    expect(questions).toEqual([]);
    expect(warnings.map((w) => [w.code, w.severity])).toEqual([["UNKNOWN_FORMAT", "error"]]);
  });
});

describe("importCsv: cột tùy chọn chapter/level", () => {
  const run = (text: string) => importCsv(new TextEncoder().encode(text), "a.csv");

  it("đọc chương và mức độ, cả tên cột tiếng Việt", () => {
    const { questions, warnings } = run(
      "question,A,B,answer,Chương,Mức độ\nq1,x,y,A,Số học,Nhận biết\nq2,x,y,A, Đại số ,TH\nq3,x,y,A,,van_dung\nq4,x,y,A,,VDC",
    );
    expect(questions.map((q) => [q.chapter, q.level])).toEqual([
      ["Số học", "nhan_biet"],
      ["Đại số", "thong_hieu"],
      [undefined, "van_dung"],
      [undefined, "van_dung"],
    ]);
    expect(warnings).toEqual([]);
  });

  it("mức độ lạ: giữ câu, bỏ mức độ và báo lại", () => {
    const { questions, warnings } = run("question,A,B,answer,level\nq1,x,y,A,khó");
    expect(questions).toHaveLength(1);
    expect(questions[0]!.level).toBeUndefined();
    expect(warnings).toMatchObject([{ severity: "info", locator: "row 2" }]);
  });

  it("CSV cũ không có cột thì không thêm trường", () => {
    const [q] = run("question,A,B,answer\nq1,x,y,A").questions;
    expect(q).not.toHaveProperty("chapter");
    expect(q).not.toHaveProperty("level");
  });
});
