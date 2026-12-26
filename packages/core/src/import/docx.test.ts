import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { findDuplicates } from "../dedup/simhash";
import { importCsv } from "./csv";
import { importDocx, MAX_DOCX_BYTES } from "./docx";

// Every document here is written by this file; no real exam content.
// The core tsconfig has no DOM or Node types.
declare const performance: { now: () => number };

const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" ' +
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" ' +
  'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math" ' +
  'xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"';

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const run = (text: string, rPr = "") =>
  `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}${text
    .split("\t")
    .map((t) => `<w:t xml:space="preserve">${esc(t)}</w:t>`)
    .join("<w:tab/>")}</w:r>`;
const U = '<w:u w:val="single"/>';
const p = (...runs: string[]) => `<w:p>${runs.map((r) => (r.startsWith("<") ? r : run(r))).join("")}</w:p>`;
/** Four options on one tab-separated paragraph; the `correct` letter is underlined. */
const opts = (values: string[], correct?: string) =>
  p(...values.flatMap((v, i) => {
    const letter = "ABCD"[i] ?? "E";
    return [run(i ? `\t${letter}` : letter, letter === correct ? U : ""), run(`. ${v}`)];
  }));
const question = (n: number, stem: string, correct?: string, values = ["một", "hai", "ba", "bốn"]) =>
  p(`Câu ${n}. ${stem}`) + opts(values, correct);
const table = (rows: string[][]) =>
  `<w:tbl>${rows.map((r) => `<w:tr>${r.map((c) => `<w:tc>${p(c)}</w:tc>`).join("")}</w:tr>`).join("")}</w:tbl>`;

const OLE = (rIdImage: string, rIdBin: string, progId = "Equation.DSMT4") =>
  `<w:r><w:object><v:shape><v:imagedata r:id="${rIdImage}"/></v:shape><o:OLEObject ProgID="${progId}" r:id="${rIdBin}"/></w:object></w:r>`;
const rel = (id: string, target: string, mode = "") =>
  `<Relationship Id="${id}" Type="t" Target="${target}"${mode ? ` TargetMode="${mode}"` : ""}/>`;

function docx(body: string, { rels = "", files = {} as Record<string, Uint8Array>, types = "" } = {}): Uint8Array {
  return zipSync({
    "[Content_Types].xml": strToU8(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">${types}</Types>`),
    "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><w:document ${NS}><w:body>${body}</w:body></w:document>`),
    "word/_rels/document.xml.rels": strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`),
    ...files,
  });
}
const codes = (r: ReturnType<typeof importDocx>) => r.warnings.map((w) => w.code);
const textOf = (blocks: { text: string }[]) => blocks.map((b) => b.text).join(" ");

describe("importDocx: ordinary exam", () => {
  const body =
    p("ĐỀ KIỂM TRA THỬ") + p("Môn: Tin học") +
    question(1, "Số nào sau đây là số chẵn nhỏ nhất lớn hơn không?", "B", ["1", "2", "3", "4"]) +
    // split runs, one option per paragraph, explanation
    p("Câ", "u ", "2", ": Thủ đô của nước ta là thành phố nào?") +
    p(run("A", U), run(". Hà Nội")) + p("B. Huế") + p("C. Đà Nẵng") + p("D. Cần Thơ") +
    p("Lời giải: xem bản đồ.");

  it("reads stem, options, answer, explanation and metadata", () => {
    const { questions, warnings } = importDocx(docx(body), "de.docx");
    expect(warnings).toEqual([]);
    expect(questions.map((q) => q.correct)).toEqual([["B"], ["A"]]);
    const [first, second] = questions;
    expect(textOf(first!.stem)).toBe("Số nào sau đây là số chẵn nhỏ nhất lớn hơn không?");
    expect(first!.options.map((o) => textOf(o.content))).toEqual(["1", "2", "3", "4"]);
    expect(first!.topic).toBe("Tin học");
    expect(textOf(second!.stem)).toBe("Thủ đô của nước ta là thành phố nào?");
    expect(textOf(second!.options[3]!.content)).toBe("Cần Thơ");
    expect(textOf(second!.explanation!)).toBe("Lời giải: xem bản đồ.");
    expect(second!.source).toEqual({ file: "de.docx", locator: "para 5" });
    expect(first!.has_media || first!.has_ole_equation).toBe(false);
    // Each block keeps only its own runs.
    expect(first!.options[1]!.content[0]!.ooxml).toContain(">2<");
    expect(first!.options[1]!.content[0]!.ooxml).not.toContain(">3<");
  });

  it("computes the same id and simhash as CSV import", () => {
    const csv = importCsv(strToU8("question,A,B,C,D,answer\nSố nào sau đây là số chẵn nhỏ nhất lớn hơn không?,1,2,3,4,B\n"), "a.csv");
    const [q] = importDocx(docx(body), "de.docx").questions;
    expect(q!.simhash).toBe(csv.questions[0]!.simhash);
    expect(q!.id).toBe(csv.questions[0]!.id);
    expect(findDuplicates([q!, { ...csv.questions[0]!, id: "other" }])).toHaveLength(1);
  });

  it("uses the answer table and reports conflicts", () => {
    const r = importDocx(docx(
      question(1, "Câu thử một?") + question(2, "Câu thử hai?", "B") + p("BẢNG ĐÁP ÁN") +
      table([["Câu", "1", "2", "9"], ["Đáp án", "C", "D", "A"]]),
    ), "a.docx");
    expect(r.questions.map((q) => q.correct)).toEqual([["C"]]);
    expect(codes(r)).toEqual(["ANSWER_TABLE_MISMATCH", "ANSWER_TABLE_MISMATCH"]);
  });

  it("keeps option order when an option refers to the others", () => {
    const [q] = importDocx(docx(question(1, "Chọn ý đúng?", "D", ["x", "y", "z", "Cả A và B"])), "a.docx").questions;
    expect(q!.keep_option_order).toBe(true);
  });

  it("uses the underlined copy when the exam is repeated, and ignores part II", () => {
    const r = importDocx(docx(
      question(1, "Câu gốc?") + p("PHẦN II. Đúng sai") + p("Câu 1. Xét các ý sau") + p("-------- HẾT --------") +
      p("HƯỚNG DẪN GIẢI") + question(1, "Câu gốc?", "C"),
    ), "a.docx");
    expect(r.questions.map((q) => q.correct)).toEqual([["C"]]);
    expect(codes(r)).toEqual(expect.arrayContaining(["UNSUPPORTED_SECTION", "DUPLICATE_EXAM_COPY"]));
  });
});

describe("importDocx: OLE equations and media", () => {
  const rels = rel("rId1", "media/image1.wmf") + rel("rId2", "embeddings/oleObject1.bin") +
    rel("rId3", "media/image2.wmf") + rel("rId4", "embeddings/oleObject2.bin");
  const files = {
    "word/media/image1.wmf": new Uint8Array([1, 2, 3]),
    "word/embeddings/oleObject1.bin": new Uint8Array([4, 5]),
    "word/media/image2.wmf": new Uint8Array([9, 9, 9]),
    "word/embeddings/oleObject2.bin": new Uint8Array([8]),
  };
  const withOle = (a: string, b: string) =>
    p("Câu 1. Tính giá trị của ", OLE(a, b)) +
    p("A. ", OLE(a, b), "\tB. hai", run("\tC", U), ". ba\tD. bốn");

  it("flags the question, warns OLE_OBJECT and keeps the parts by name", () => {
    const r = importDocx(docx(withOle("rId1", "rId2"), { rels, files }), "a.docx");
    const [q] = r.questions;
    expect(q!.has_ole_equation).toBe(true);
    expect(q!.has_media).toBe(true);
    expect(r.warnings).toMatchObject([{ code: "OLE_OBJECT", severity: "info", locator: "para 1" }]);
    const block = q!.options[0]!.content[0]!;
    // Parts are named after their content, so banks from several files can be merged.
    const [image, bin] = block.media!;
    expect(image).toMatch(/^word\/media\/3-[0-9a-f]{16}\.wmf$/);
    expect(bin).toMatch(/^word\/embeddings\/2-[0-9a-f]{16}\.bin$/);
    expect(block.ooxml).toContain(`r:id="${bin}"`);
    expect(q!.options[1]!.content[0]!.media).toBeUndefined();
  });

  it("gives different ids to questions that differ only in their formulas", () => {
    const one = importDocx(docx(withOle("rId1", "rId2"), { rels, files }), "a.docx").questions[0]!;
    const two = importDocx(docx(withOle("rId3", "rId4"), { rels, files }), "b.docx").questions[0]!;
    expect(one.id).not.toBe(two.id);
  });

  it("never follows external targets and reports unreadable media", () => {
    const external = rel("rId1", "https://example.invalid/x.png", "External") + rel("rId2", "embeddings/missing.bin");
    const r = importDocx(docx(withOle("rId1", "rId2"), { rels: external }), "a.docx");
    expect(codes(r)).toContain("UNREADABLE_MEDIA");
    expect(JSON.stringify(r.questions)).not.toContain("example.invalid");
  });

  it("warns on floating pictures", () => {
    const anchor = `<w:r><w:drawing><wp:anchor><a:blip r:embed="rId1"/></wp:anchor></w:drawing></w:r>`;
    const r = importDocx(docx(p("Câu 1. Xem hình ", anchor) + opts(["a", "b", "c", "d"], "A"), { rels, files }), "a.docx");
    expect(codes(r)).toEqual(["FLOATING_MEDIA"]);
  });
});

describe("importDocx: missing answers and malformed questions", () => {
  it("does not lose later questions after a per-question 'Đáp án: B' line", () => {
    const r = importDocx(docx(question(1, "Một?") + p("Đáp án: B") + question(2, "Hai?", "C") + p("Chọn đáp án C")), "a.docx");
    expect(r.questions.map((q) => q.correct)).toEqual([["C"]]);
    expect(codes(r)).toEqual(["UNSUPPORTED_ANSWER_MARK"]);
    expect(textOf(r.questions[0]!.options[3]!.content)).toBe("bốn");
  });

  it("skips only the question without an answer", () => {
    const r = importDocx(docx(question(1, "Không có đáp án?") + question(2, "Có đáp án?", "D")), "a.docx");
    expect(r.questions).toHaveLength(1);
    expect(r.warnings).toMatchObject([{ code: "MISSING_ANSWER", severity: "warning", locator: "para 1" }]);
  });

  it("does not treat underline in the content as an answer", () => {
    const r = importDocx(docx(p("Câu 1. Tìm lỗi") + p("A. ", run("sai", U), "\tB. b\tC. c\tD. d")), "a.docx");
    expect(codes(r)).toEqual(["MISSING_ANSWER"]);
  });

  it("reports highlight, option count, gaps and automatic numbering", () => {
    const hl = p("Câu 1. Đánh dấu khác") + p(run("A", '<w:highlight w:val="yellow"/>'), run(". a\tB. b\tC. c\tD. d"));
    expect(codes(importDocx(docx(hl), "a.docx"))).toEqual(["UNSUPPORTED_ANSWER_MARK"]);
    expect(codes(importDocx(docx(question(1, "Ba ý?", "A", ["a", "b", "c"])), "a.docx"))).toEqual(["OPTION_COUNT"]);
    expect(codes(importDocx(docx(question(1, "a?", "A") + question(3, "b?", "A")), "a.docx"))).toEqual(["NUMBERING_GAP"]);
    const auto = `<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr>${run("Câu hỏi đánh số tự động")}</w:p>`;
    const r = importDocx(docx(question(1, "a?", "A") + auto), "a.docx");
    expect(codes(r)).toEqual(["AUTO_NUMBERING"]);
    expect(textOf(r.questions[0]!.options[3]!.content)).toBe("bốn");
  });
});

/** Overwrite the uncompressed size recorded for `name` in both zip headers. */
function lie(zip: Uint8Array, name: string, size: number): Uint8Array {
  const out = zip.slice();
  const view = new DataView(out.buffer);
  const is = (at: number) => [...name].every((c, i) => out[at + i] === c.charCodeAt(0));
  for (let i = 0; i + 46 < out.length; i++) {
    const sig = view.getUint32(i, true);
    if (sig === 0x04034b50 && is(i + 30)) view.setUint32(i + 22, size, true);
    if (sig === 0x02014b50 && is(i + 46)) view.setUint32(i + 24, size, true);
  }
  return out;
}

function rejected(bytes: Uint8Array, code: string) {
  const r = importDocx(bytes, "a.docx");
  expect(r.questions).toEqual([]);
  expect(r.warnings).toMatchObject([{ code, severity: "error", locator: "a.docx" }]);
}
const good = question(1, "Câu hỏi an toàn?", "A");

describe("importDocx: hostile files", () => {
  it("rejects a small zip bomb", () => {
    const bomb = docx(good, { files: { "word/media/big.bin": new Uint8Array(101 * 1024 * 1024) } });
    expect(bomb.byteLength).toBeLessThan(1024 * 1024);
    rejected(bomb, "ZIP_BOMB");
    // Building the 101 MB bomb is CPU work: about 1 s, 6 s seen on a loaded CI runner.
  }, 30_000);

  it("rejects a bomb that understates its size", () => {
    const zip = docx(p("x".repeat(21 * 1024 * 1024)));
    rejected(zip, "ZIP_BOMB"); // one XML part above the parser limit
    rejected(lie(zip, "word/document.xml", 100), "ZIP_BOMB");
  });

  it("rejects too many entries", () => {
    const files = Object.fromEntries(Array.from({ length: 2001 }, (_, i) => [`x/${i}`, new Uint8Array()]));
    rejected(docx(good, { files }), "ZIP_BOMB");
  });

  it.each(["../evil.txt", "word/../../evil", "/abs", "word\\..\\evil", "C:/evil"])("rejects the path %s", (path) => {
    rejected(docx(good, { files: { [path]: strToU8("x") } }), "UNKNOWN_FORMAT");
  });

  it("rejects a relationship that climbs out of the package", () => {
    rejected(docx(good, { rels: rel("rId1", "../../etc/passwd") }), "UNKNOWN_FORMAT");
  });

  it("rejects macros, legacy .doc, DTDs, oversize and non-zip input", () => {
    rejected(docx(good, { files: { "word/vbaProject.bin": strToU8("x") } }), "UNKNOWN_FORMAT");
    rejected(docx(good, { types: '<Override PartName="/word/document.xml" ContentType="application/vnd.ms-word.document.macroEnabled.main+xml"/>' }), "UNKNOWN_FORMAT");
    rejected(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0]), "UNKNOWN_FORMAT");
    rejected(strToU8("not a zip"), "UNKNOWN_FORMAT");
    rejected(zipSync({ "word/document.xml": strToU8('<!DOCTYPE a [<!ENTITY x "y">]><a>&x;</a>') }), "UNKNOWN_FORMAT");
    rejected(docx("<w:sdt><w:sdtContent>".repeat(300) + "</w:sdtContent></w:sdt>".repeat(300)), "UNKNOWN_FORMAT");
    rejected(docx("<w:p>"), "UNKNOWN_FORMAT");
    rejected(new Uint8Array(MAX_DOCX_BYTES + 1), "FILE_TOO_LARGE");
    expect(codes(importDocx(docx(good), "a.docm"))).toEqual(["UNKNOWN_FORMAT"]);
  });
});

/** A few kilobytes must not freeze or crash the browser tab. */
describe("importDocx: hostile XML that is small on disk", () => {
  const timed = (bytes: Uint8Array) => {
    const start = performance.now();
    const result = importDocx(bytes, "a.docx");
    return { result, ms: performance.now() - start };
  };
  /**
   * Times the input at size n/4 and n, instead of against a fixed limit that depends on the machine.
   * Linear code takes about 4x as long, quadratic code about 16x. The best of three runs drops GC pauses;
   * the floor keeps timer noise on very fast inputs from deciding the result.
   */
  const expectLinear = (body: (n: number) => string, n: number) => {
    const [small, large] = [docx(body(n / 4)), docx(body(n))];
    let [fastSmall, fastLarge] = [Infinity, Infinity];
    let result!: ReturnType<typeof importDocx>;
    for (let run = 0; run < 3; run++) {
      fastSmall = Math.min(fastSmall, timed(small).ms);
      const big = timed(large);
      fastLarge = Math.min(fastLarge, big.ms);
      result = big.result;
    }
    expect(fastLarge / Math.max(fastSmall, 40)).toBeLessThan(10);
    return result;
  };
  const spaces = (n: number) => " ".repeat(n);

  it.each<[string, (n: number) => string, number]>([
    ["answer heading", (n) => p(`đáp án${spaces(n)}x`), 60_000],
    ["answer line", (n) => good + p(`đáp án${spaces(n)}x`), 60_000],
    ["subject line", (n) => p(`môn${spaces(n)}x`), 60_000],
    ["exam code", (n) => p(`mã đề${spaces(n)}x`), 60_000],
    ["line breaks in a table", (n) => p("Câu 1. a") + `<w:tbl><w:tr><w:tc><w:p><w:r>${"<w:br/>".repeat(n)}</w:r></w:p></w:tc></w:tr></w:tbl>` + opts(["a", "b", "c", "d"], "A"), 100_000],
  ])("stays linear on long whitespace: %s", (_, body, n) => {
    expectLinear(body, n);
  }, 60_000);

  it("stays linear on thousands of option markers in one paragraph", () => {
    const result = expectLinear((n) => p("Câu 1. a") + `<w:p>${"<w:r><w:t>A.</w:t><w:tab/></w:r>".repeat(n)}</w:p>`, 20_000);
    expect(codes(result)).toEqual(["OPTION_COUNT"]);
  }, 60_000);

  it("reads a paragraph with very many runs", () => {
    const result = expectLinear((n) => `<w:p>${run("Câu 1. a")}${"<w:r><w:t> </w:t></w:r>".repeat(n)}</w:p>` + opts(["a", "b", "c", "d"], "A"), 150_000);
    expect(result.questions).toHaveLength(1);
  }, 60_000);

  it("rejects XML with too many elements or attributes", () => {
    rejected(docx("<w:p/>".repeat(600_001)), "ZIP_BOMB");
    rejected(docx(`<w:p a="" b="" c="" d="" e=""/>`.repeat(100_001)), "ZIP_BOMB");
  }, 30_000);

  it("rejects a flood of namespace prefixes", () => {
    const flood = Array.from({ length: 300 }, (_, i) => `<w:p xmlns:n${i}="u"/>`).join("");
    rejected(docx(good + flood), "UNKNOWN_FORMAT");
  });

  it("rejects piles of combining marks, also when split over runs or written as references", () => {
    rejected(docx(p("a" + "\u0301\u0316".repeat(20_000))), "UNKNOWN_FORMAT");
    rejected(docx(`<w:p>${run("a")}${run("\u0301".repeat(20)).repeat(2)}</w:p>`), "UNKNOWN_FORMAT");
    rejected(docx(`<w:p><w:r><w:t>a${"&#x301;".repeat(40)}</w:t></w:r></w:p>`), "UNKNOWN_FORMAT");
    rejected(docx(good + table([["a" + "\u0301".repeat(40)]]) + p("ĐÁP ÁN") + table([["1", "a" + "\u0301".repeat(40)]])), "UNKNOWN_FORMAT");
  });

  it("does not carry field codes or remote addresses into the kept OOXML", () => {
    const active =
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>DDEAUTO cmd</w:instrText></w:r>' +
      '<w:fldSimple w:instr="INCLUDEPICTURE http://example.invalid/f.png"><w:r><w:t>x</w:t></w:r></w:fldSimple>' +
      '<w:r><w:pict><v:imagedata src="http://example.invalid/a.png" o:href="http://example.invalid/b.png"/></w:pict></w:r>';
    const r = importDocx(docx(p("Câu 1. a") + `<w:tbl><w:tr><w:tc><w:p>${active}</w:p></w:tc></w:tr></w:tbl>` + opts(["a", "b", "c", "d"], "A")), "a.docx");
    expect(r.questions).toHaveLength(1);
    const kept = JSON.stringify(r.questions);
    expect(kept).not.toMatch(/DDEAUTO|INCLUDEPICTURE|example\.invalid|fldChar/);
  });
});

describe("importDocx: chapter headings and level labels", () => {
  const body =
    p("Chương 1: Mệnh đề") +
    p("Câu 1. [NB] Câu thứ nhất") + opts(["1", "2", "3", "4"], "A") +
    p("Câu 2 (TH). Câu thứ hai") + opts(["1", "2", "3", "4"], "B") +
    p("Chủ đề: Tập hợp") +
    p("Câu 3 [VD]. Câu thứ ba") + opts(["1", "2", "3", "4"], "C") +
    p("CHƯƠNG II. Hàm số") +
    p("Câu 4. (VDC) Câu thứ tư") + opts(["1", "2", "3", "4"], "D") +
    p("Câu 5. Câu thứ năm") + opts(["1", "2", "3", "4"], "A");

  it("assigns chapter and level, keeping headings and labels out of the text", () => {
    const { questions, warnings } = importDocx(docx(body), "de.docx");
    expect(warnings).toEqual([]);
    expect(questions.map((q) => q.chapter)).toEqual([
      "Chương 1: Mệnh đề",
      "Chương 1: Mệnh đề",
      "Chủ đề: Tập hợp",
      "CHƯƠNG II. Hàm số",
      "CHƯƠNG II. Hàm số",
    ]);
    expect(questions.map((q) => q.level)).toEqual(["nhan_biet", "thong_hieu", "van_dung", "van_dung", undefined]);
    expect(questions.map((q) => textOf(q.stem))).toEqual(
      ["nhất", "hai", "ba", "tư", "năm"].map((n) => `Câu thứ ${n}`),
    );
    expect(questions.map((q) => textOf(q.options[3]!.content))).toEqual(["4", "4", "4", "4", "4"]);
  });

  it("leaves chapter and level empty when the file has neither", () => {
    const [q] = importDocx(docx(question(1, "Chương trình nào chạy trước?", "A")), "de.docx").questions;
    expect(q).not.toHaveProperty("chapter");
    expect(q).not.toHaveProperty("level");
  });
});

describe("importDocx: Word formulas (OMML)", () => {
  const r = (text: string) => `<m:r><w:rPr><w:rFonts w:ascii="Cambria Math"/></w:rPr><m:t>${esc(text)}</m:t></m:r>`;
  const part = (name: string, inner: string) => `<m:${name}>${inner}</m:${name}>`;
  const math = (...xml: string[]) => part("oMath", xml.join(""));
  const frac = (num: string, den: string, pr = "") => part("f", pr + part("num", num) + part("den", den));
  const sup = (base: string, exp: string) => part("sSup", part("sSupPr", "") + part("e", base) + part("sup", exp));
  const sub = (base: string, index: string) => part("sSub", part("e", base) + part("sub", index));
  const rad = (body: string, degree?: string) =>
    part("rad", degree === undefined
      ? part("radPr", '<m:degHide m:val="1"/>') + part("deg", "") + part("e", body)
      : part("deg", degree) + part("e", body));
  const chr = (name: string, value: string) => `<m:${name} m:val="${value}"/>`;
  const brackets = (body: string, pr = "") => part("d", pr + part("e", body));

  /** The text the app shows for a stem that holds these formulas, and the import warnings. */
  const stemOf = (...xml: string[]) => {
    const body = p("Câu 1. Tính ", ...xml, run(" ?")) + opts(["1", "2", "3", "4"], "A");
    const result = importDocx(docx(body), "a.docx");
    return { text: textOf(result.questions[0]!.stem), result };
  };
  const linear = (...xml: string[]) => {
    const { text, result } = stemOf(math(...xml));
    expect(result.warnings).toEqual([]);
    return text.replace(/^Tính /, "").replace(/ \?$/, "");
  };

  it("writes fractions, roots, powers and indexes of the options as linear text", () => {
    const values = [frac(r("1"), r("2")), frac(r("12"), r("1")), rad(r("16")), sup(r("x"), r("2"))];
    const body =
      p("Câu 1. Chỉ số ", math(sub(r("x"), r("2"))), run(" là gì?")) +
      p(...values.flatMap((v, i) => [run(`${i ? "\t" : ""}${"ABCD"[i]}`, i ? "" : U), run(". "), math(v)]));
    const { questions, warnings } = importDocx(docx(body), "a.docx");
    expect(warnings).toEqual([]);
    const [q] = questions;
    expect(textOf(q!.stem)).toBe("Chỉ số x_2 là gì?");
    expect(q!.options.map((o) => textOf(o.content))).toEqual(["(1)/(2)", "(12)/(1)", "√(16)", "x^2"]);
    // The formula itself is kept for the .docx export.
    expect(q!.options[0]!.content[0]!.ooxml).toContain("m:f");
    expect(q!.has_media).toBe(true);
  });

  it("gives formulas that used to flatten to the same text different questions", () => {
    const half = stemOf(math(frac(r("1"), r("2")))).result.questions[0]!;
    const twelve = stemOf(r("12")).result.questions[0]!;
    expect(half.simhash).not.toBe(twelve.simhash);
  });

  it("handles nesting and keeps the grouping", () => {
    expect(linear(frac(sup(r("x"), r("2")) + r("+1"), rad(r("x"))))).toBe("(x^2+1)/(√(x))");
    expect(linear(rad(r("8"), r("3")))).toBe("³√(8)");
    expect(linear(rad(r("a"), r("n")))).toBe("ⁿ√(a)");
    expect(linear(sup(r("2"), r("x+1")))).toBe("2^(x+1)");
    expect(linear(sup(r("10"), r("-3")))).toBe("10^(-3)");
    expect(linear(sup(r("2x"), r("2")))).toBe("(2x)^2");
    expect(linear(sup(frac(r("1"), r("2")), r("10")))).toBe("((1)/(2))^10");
    expect(linear(sup(brackets(r("x+1")), r("2")))).toBe("(x+1)^2");
    expect(linear(part("sSubSup", part("e", r("x")) + part("sub", r("1")) + part("sup", r("2"))))).toBe("x_1^2");
    expect(linear(brackets(r("0;1"), part("dPr", chr("begChr", "[") + chr("endChr", ")"))))).toBe("[0;1)");
    expect(linear(part("func", part("fName", r("sin")) + part("e", r("x"))))).toBe("sin x");
    expect(linear(part("func", part("fName", r("cos")) + part("e", brackets(r("2x")))))).toBe("cos(2x)");
    const func = (name: string) => part("func", part("fName", name) + part("e", r("x")));
    expect(linear(func(sup(r("sin"), r("2"))))).toBe("sin^2 x");
    expect(linear(func(sub(r("log"), r("2"))))).toBe("log_2 x");
    expect(stemOf(part("oMathPara", math(frac(r("a"), r("b"))))).text).toBe("Tính (a)/(b) ?");
  });

  it.each([
    ["a sum sign", part("nary", part("naryPr", chr("chr", "∑")) + part("sub", r("1")) + part("sup", r("n")) + part("e", r("i"))), "1ni"],
    ["a fraction without a bar", frac(r("n"), r("k"), part("fPr", chr("type", "noBar"))), "nk"],
    ["a vector arrow beside a fraction", frac(r("1"), r("2")) + part("acc", part("e", r("u"))), "12u"],
    ["a root degree with no small form", rad(r("x"), r("q")), "qx"],
  ])("keeps the old text and warns about %s", (_, xml, flat) => {
    const { text, result } = stemOf(math(xml));
    expect(text).toBe(`Tính ${flat} ?`);
    expect(result.warnings).toEqual([
      { code: "OLE_OBJECT", severity: "warning", locator: "para 1", message: "Câu 1 có công thức chưa hiển thị đúng" },
    ]);
  });

  it("warns once for a formula in an option, a table or the explanation", () => {
    const unknown = math(part("limLow", part("e", r("lim")) + part("lim", r("x→0"))));
    const cell = `<w:tbl><w:tr><w:tc>${p(unknown)}</w:tc></w:tr></w:tbl>`;
    const body =
      p("Câu 1. Xem bảng.") + cell + opts(["1", "2", "3", "4"], "A") +
      p("Câu 2. Chọn.") + p(run("A", U), run(". "), unknown) + p("B. 2") + p("C. 3") + p("D. 4") +
      p("Câu 3. Chọn.") + opts(["1", "2", "3", "4"], "A") + p("Lời giải: ", unknown);
    const { questions, warnings } = importDocx(docx(body), "a.docx");
    expect(questions).toHaveLength(3);
    expect(warnings.map((w) => w.message)).toEqual([1, 2, 3].map((n) => `Câu ${n} có công thức chưa hiển thị đúng`));
  });
});
