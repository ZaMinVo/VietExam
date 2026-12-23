import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { importCsv } from "../import/csv";
import { importDocx } from "../import/docx";
import { mixExam } from "../mix/mix";
import type { ExamVariant, Question } from "../schema";
import { exportAnswerKey } from "./docx";
import { exportExam } from "./exam";

// Every document here is written by this file; no real exam content.
const NS =
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" ' +
  'xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office"';
const run = (text: string, rPr = "") =>
  `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const U = '<w:u w:val="single"/>';
const p = (...runs: string[]) => `<w:p>${runs.map((r) => (r.startsWith("<") ? r : run(r))).join("")}</w:p>`;
const OLE = (image: string, bin: string, progId = "Equation.DSMT4") =>
  `<w:r><w:object><v:shapetype id="_x0000_t75"/><v:shape id="_x0000_i1025" type="#_x0000_t75"><v:imagedata r:id="${image}"/></v:shape>` +
  `<o:OLEObject Type="Embed" ProgID="${progId}" ShapeID="_x0000_i1025" ObjectID="_1" r:id="${bin}"/></w:object></w:r>`;
const rel = (id: string, target: string) => `<Relationship Id="${id}" Type="t" Target="${target}"/>`;

function docx(body: string, rels = "", files: Record<string, Uint8Array> = {}): Uint8Array {
  return zipSync({
    "[Content_Types].xml": strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>'),
    "word/document.xml": strToU8(`<?xml version="1.0" encoding="UTF-8"?><w:document ${NS}><w:body>${body}</w:body></w:document>`),
    "word/_rels/document.xml.rels": strToU8(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels}</Relationships>`),
    ...files,
  });
}

const picture = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const equation = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 9]);

/** Four questions; question 1 has a picture + OLE pair; answers are underlined in different ways. */
function source(image = picture): Uint8Array {
  const body =
    p("Môn: Toán") +
    p("Câu 1 (NB). Giá trị của ", OLE("rId1", "rId2"), run(" là bao nhiêu?")) +
    p(run("A", U), run(". một")) + p("B. hai") + p("C. ba") + p("D. bốn") +
    p("Câu 2. Thủ đô của nước ta là?") + p("A. Huế") + p(run("B. Hà Nội", U)) + p("C. Vinh") + p("D. Đà Lạt") +
    p("Câu 3. Số nào chẵn?") + p("A. 1\t", run("B", U), ". 2") + p("C. 3") + p("D. 5") +
    p("Câu 4. Chọn từ có phần gạch chân đọc khác?") + p("A. h", run("ea", U), "t") + p(run("B", U), ". s", run("ea", U), "t") + p("C. n", run("ea", U), "t") + p("D. gr", run("ea", U), "t") +
    p("Lời giải: bí mật.");
  return docx(body, rel("rId1", "media/image1.png") + rel("rId2", "embeddings/oleObject1.bin"), {
    "word/media/image1.png": image,
    "word/embeddings/oleObject1.bin": equation,
  });
}

const textOf = (blocks: { text: string }[]) => blocks.map((b) => b.text).join(" ").trim();
/** What a student sees, position by position. */
const printed = (variant: ExamVariant, bank: Question[]) =>
  variant.items.map((item) => {
    const q = bank.find((c) => c.id === item.question_id)!;
    return [textOf(q.stem), ...item.option_order.map((id) => textOf(q.options.find((o) => o.id === id)!.content))];
  });
const config = (bank: Question[]) => ({
  variant_count: 3, seed: "s", question_ids: bank.map((q) => q.id), locked_tail: [], shuffle_options: true, balance_topics: false,
});
const documentXml = (bytes: Uint8Array) => strFromU8(unzipSync(bytes)["word/document.xml"]!);
const bodyOf = (bytes: Uint8Array) => /<w:body>([\s\S]*)<\/w:body>/.exec(documentXml(bytes))![1]!.replace(/<w:sectPr[\s\S]*$/, "");
/** The exported exam with the exported answer table appended, so that it can be imported again. */
function withAnswers(exam: Uint8Array, answers: Uint8Array, code: string): Uint8Array {
  const parts = unzipSync(exam);
  const key = bodyOf(answers).split("Mã đề: ").find((s) => s.startsWith(code))!;
  const table = /<w:tbl>[\s\S]*?<\/w:tbl>/.exec(key)![0];
  parts["word/document.xml"] = strToU8(documentXml(exam).replace("</w:body>", `${p("BẢNG ĐÁP ÁN")}${table}</w:body>`));
  return zipSync(parts);
}

describe("importDocx media bytes", () => {
  it("returns the bytes of every referenced part under the names used by the questions", () => {
    const { questions, media } = importDocx(source(), "de.docx");
    const names = questions[0]!.stem.flatMap((b) => b.media ?? []);
    expect(names).toHaveLength(2);
    expect(Object.keys(media).sort()).toEqual([...names].sort());
    expect(names.map((n) => media[n])).toEqual([picture, equation]);
  });

  it("names parts by content, so banks from two files can be merged without swapping pictures", () => {
    const other = new Uint8Array([137, 80, 78, 71, 9, 9]);
    const merged = { ...importDocx(source(), "a.docx").media, ...importDocx(source(other), "b.docx").media };
    expect(Object.values(merged)).toContainEqual(picture);
    expect(Object.values(merged)).toContainEqual(other);
  });
});

describe("exportExam docx", () => {
  const { questions, media } = importDocx(source(), "de.docx");
  const { variants, answerKey } = mixExam(questions, config(questions));
  const answers = exportAnswerKey(answerKey);

  it("round-trips every variant: same questions, content, answers and picture bytes", () => {
    expect(questions).toHaveLength(4);
    for (const variant of variants) {
      const exam = exportExam(variant, questions, "docx", { media });
      const back = importDocx(withAnswers(exam, answers, variant.variant_code), "back.docx");
      expect(back.warnings.filter((w) => w.severity !== "info")).toEqual([]);
      expect(back.questions.map((q) => [textOf(q.stem), ...q.options.map((o) => textOf(o.content))])).toEqual(printed(variant, questions));
      expect(back.questions.map((q) => q.correct[0])).toEqual(answerKey.variants[variant.variant_code]);
      expect(back.media).toEqual(media);
    }
  });

  it("does not leak answers or explanations", () => {
    for (const variant of variants) {
      const exam = exportExam(variant, questions, "docx", { media });
      const back = importDocx(exam, "exam.docx");
      expect(back.questions).toEqual([]);
      expect(back.warnings.filter((w) => w.code === "MISSING_ANSWER")).toHaveLength(4);
      expect(documentXml(exam)).not.toContain("bí mật");
      // Underlining inside a word (pronunciation questions) is content and stays.
      expect(documentXml(exam).match(/<w:u [^>]*\/>/g)).toHaveLength(4);
    }
  });

  it("is byte-for-byte deterministic", () => {
    const once = () => exportExam(variants[0]!, questions, "docx", { media });
    expect(once()).toEqual(once());
    expect(exportAnswerKey(answerKey)).toEqual(answers);
  });

  it("gives drawing objects unique ids when questions come from several files", () => {
    const second = importDocx(docx(p("Câu 1. Tính ", OLE("rId1", "rId2")) + p(run("A", U), ". x") + p("B. y") + p("C. z") + p("D. t"),
      rel("rId1", "media/a.png") + rel("rId2", "embeddings/a.bin"),
      { "word/media/a.png": new Uint8Array([1]), "word/embeddings/a.bin": new Uint8Array([2]) }), "b.docx");
    const bank = [...questions, ...second.questions];
    const xml = documentXml(exportExam(mixExam(bank, config(bank)).variants[0]!, bank, "docx", { media: { ...media, ...second.media } }));
    const shapes = [...xml.matchAll(/<v:shape [^>]*?id="([^"]+)"/g)].map((m) => m[1]);
    const linked = [...xml.matchAll(/ShapeID="([^"]+)"/g)].map((m) => m[1]);
    expect(shapes).toHaveLength(2);
    expect(new Set(shapes).size).toBe(2);
    expect(linked).toEqual(shapes);
    expect(xml.match(/<v:shapetype /g)).toHaveLength(1);
  });

  it("writes text-only (CSV) questions without needing media", () => {
    const csv = importCsv(strToU8('question,A,B,answer\n"Dòng một\ndòng <hai> & ba\u0001",x,y,B\n'), "a.csv").questions;
    const { variants: [variant], answerKey: key } = mixExam(csv, config(csv));
    const back = importDocx(withAnswers(exportExam(variant!, csv, "docx"), exportAnswerKey(key), "101"), "b.docx");
    // Two options only: the fixed MCQ template rejects it, but the file itself is valid and complete.
    expect(back.warnings.map((w) => w.code)).toEqual(["OPTION_COUNT"]);
    expect(documentXml(exportExam(variant!, csv, "docx"))).toContain("&lt;hai");
  });
});

describe("exportExam docx: unsafe or incomplete input", () => {
  const { questions, media } = importDocx(source(), "de.docx");
  const variant = mixExam(questions, config(questions)).variants[0]!;
  const tampered = (ooxml: string): Question[] =>
    questions.map((q, i) => (i ? q : { ...q, stem: [{ kind: "ooxml", text: "x", ooxml }] }));
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

  it("fails clearly when picture bytes are missing instead of writing a broken file", () => {
    expect(() => exportExam(variant, questions, "docx")).toThrow(/para 2/);
    expect(() => exportExam(variant, questions, "docx", { media: {} })).toThrow(/nhập lại/);
  });

  it("removes field codes, external links, section breaks and comment references from stored OOXML", () => {
    const xml = documentXml(exportExam(variant, tampered(
      `<w:p ${W}><w:pPr><w:sectPr/><w:numPr/></w:pPr><w:r><w:instrText>DDEAUTO cmd</w:instrText></w:r>` +
      `<w:fldSimple w:instr="INCLUDEPICTURE http://example.invalid/a"><w:r><w:t>thấy</w:t></w:r></w:fldSimple>` +
      `<w:r><w:commentReference w:id="1"/></w:r><w:altChunk/></w:p>`), "docx", { media }));
    expect(xml).toContain("thấy");
    expect(xml).not.toMatch(/DDEAUTO|INCLUDEPICTURE|example\.invalid|numPr|commentReference|altChunk/);
  });

  it("rejects stored OOXML that is not a paragraph or table, has a DTD, or embeds a packaged file", () => {
    for (const bad of [
      "<x/>",
      `<!DOCTYPE w:p><w:p ${W}/>`,
      `<w:p ${W} xmlns:o="urn:schemas-microsoft-com:office:office"><w:r><w:object><o:OLEObject ProgID="Package"/></w:object></w:r></w:p>`,
    ]) expect(() => exportExam(variant, tampered(bad), "docx", { media })).toThrow();
  });
});
