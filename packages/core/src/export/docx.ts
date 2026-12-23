// .docx export (plan 1.5). Question records may come from storage, so their OOXML is checked again here:
// only paragraphs and tables, no field codes, no external targets, and only known kinds of embedded part.
import { DOMParser, XMLSerializer, type Element } from "@xmldom/xmldom";
import { strToU8, zipSync, type Zippable } from "fflate";
import { all, defuse, MAX_DOCX_XML_BYTES, MEDIA_PART } from "../import/docx";
import type { AnswerKey, Question, RichBlock } from "../schema";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const VML = "urn:schemas-microsoft-com:vml";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/** Prefixes that Word content may name in `mc:Choice Requires="…"`, so they must be declared on the root. */
const NAMESPACES = Object.entries({
  w: W,
  r: R,
  m: "http://schemas.openxmlformats.org/officeDocument/2006/math",
  v: VML,
  o: "urn:schemas-microsoft-com:office:office",
  w10: "urn:schemas-microsoft-com:office:word",
  a: "http://schemas.openxmlformats.org/drawingml/2006/main",
  pic: "http://schemas.openxmlformats.org/drawingml/2006/picture",
  wp: "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing",
  mc: "http://schemas.openxmlformats.org/markup-compatibility/2006",
  wp14: "http://schemas.microsoft.com/office/word/2010/wordprocessingDrawing",
  wpc: "http://schemas.microsoft.com/office/word/2010/wordprocessingCanvas",
  wpg: "http://schemas.microsoft.com/office/word/2010/wordprocessingGroup",
  wps: "http://schemas.microsoft.com/office/word/2010/wordprocessingShape",
  w14: "http://schemas.microsoft.com/office/word/2010/wordml",
  w15: "http://schemas.microsoft.com/office/word/2012/wordml",
  a14: "http://schemas.microsoft.com/office/drawing/2010/main",
})
  .map(([prefix, uri]) => `xmlns:${prefix}="${uri}"`)
  .join(" ");

const CONTENT_TYPES: Record<string, string> = {
  rels: "application/vnd.openxmlformats-package.relationships+xml",
  xml: "application/xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  bmp: "image/bmp",
  tif: "image/tiff",
  tiff: "image/tiff",
  emf: "image/x-emf",
  wmf: "image/x-wmf",
  svg: "image/svg+xml",
  bin: "application/vnd.openxmlformats-officedocument.oleObject",
};

/** Elements that need parts which are not exported, or that change the page around them. */
const DROPPED = [
  "sectPr", "numPr", "altChunk", "subDoc", "bookmarkStart", "bookmarkEnd",
  "commentRangeStart", "commentRangeEnd", "commentReference", "footnoteReference", "endnoteReference",
];
/** OLE classes that wrap an arbitrary file or web page. */
const UNSAFE_OLE = /^(package|htmlfile|mhtmlfile|shell)/i;

export interface ExamItem {
  position: number;
  question: Question;
  /** Option contents in printed order. */
  options: RichBlock[][];
}

type Media = Readonly<Record<string, Uint8Array>>;

/** Characters XML 1.0 cannot carry are removed. */
const escape = (text: string) =>
  text
    .replace(/[^\t\n\r\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const textRun = (text: string) =>
  `<w:r>${text
    .split(/(\t|\r?\n)/)
    .map((t) => (t === "\t" ? "<w:tab/>" : /^\r?\n$/.test(t) ? "<w:br/>" : t && `<w:t xml:space="preserve">${escape(t)}</w:t>`))
    .join("")}</w:r>`;
const paragraph = (text = "") => `<w:p>${text && textRun(text)}</w:p>`;

const elements = (node: Element, name: string) => all(node).filter((e) => e.namespaceURI === W && e.localName === name);

/** Whole-option styling is how answers get marked, so it must not reach students. Partial styling is content. */
function unmark(roots: Element[]): void {
  const runs = roots.flatMap((root) => elements(root, "r"));
  const written = runs.filter((r) => elements(r, "t").some((t) => t.textContent?.trim()));
  const properties = (run: Element, name: string) => elements(run, "rPr").flatMap((rPr) => elements(rPr, name));
  const whole = ["u", "b", "color"].filter((name) => written.length && written.every((r) => properties(r, name).length));
  for (const root of roots) {
    for (const element of [...whole, "highlight", "shd"].flatMap((name) => elements(root, name))) {
      element.parentNode!.removeChild(element);
    }
  }
}

class Writer {
  private readonly parts = new Map<string, string>(); // part name → relationship id
  private readonly shapeTypes = new Set<string>();
  private drawings = 0;
  private shapes = 0;

  constructor(private readonly media: Media) {}

  parse(ooxml: string, where: string): Element {
    const invalid = () => new Error(`${where}: nội dung đã lưu không hợp lệ, hãy nhập lại file đề.`);
    if (ooxml.length > MAX_DOCX_XML_BYTES || /<!DOCTYPE/i.test(ooxml)) throw invalid();
    let root: Element | null;
    try {
      const fail = () => {
        throw invalid();
      };
      root = new DOMParser({ onError: (level) => void (level !== "warning" && fail()) }).parseFromString(ooxml, "text/xml")
        .documentElement;
    } catch {
      throw invalid();
    }
    if (!root || root.namespaceURI !== W || !["p", "tbl"].includes(root.localName ?? "")) throw invalid();
    for (const element of all(root)) {
      if (element.namespaceURI === W && DROPPED.includes(element.localName ?? "")) element.parentNode?.removeChild(element);
    }
    defuse(root);
    return root;
  }

  /** Point relationships at this package and keep drawing ids unique across questions from different files. */
  link(root: Element, where: string): string {
    const shapeIds = new Map<string, string>();
    const embedded: Element[] = [];
    for (const element of all(root)) {
      for (const attribute of Array.from(element.attributes)) {
        if (attribute.namespaceURI === R) element.setAttributeNS(R, attribute.name, this.relate(attribute.value, where));
      }
      if (element.localName === "docPr" || element.localName === "cNvPr") element.setAttribute("id", String(++this.drawings));
      else if (element.namespaceURI === VML && element.localName === "shapetype") {
        const id = element.getAttribute("id") ?? "";
        if (this.shapeTypes.has(id)) element.parentNode?.removeChild(element);
        this.shapeTypes.add(id);
      } else if (element.namespaceURI === VML && element.localName === "shape") {
        const id = `_x0000_i${1025 + this.shapes++}`;
        shapeIds.set(element.getAttribute("id") ?? "", id);
        element.setAttribute("id", id);
      } else if (element.localName === "OLEObject") embedded.push(element);
    }
    for (const object of embedded) {
      if (UNSAFE_OLE.test(object.getAttribute("ProgID") ?? "") || object.getAttribute("Type") === "Link") {
        throw new Error(`${where}: đối tượng nhúng kiểu này không được phép xuất.`);
      }
      const shape = shapeIds.get(object.getAttribute("ShapeID") ?? "");
      if (shape) {
        object.setAttribute("ShapeID", shape);
        object.setAttribute("ObjectID", `_${1_000_000_000 + Number(shape.slice("_x0000_i".length))}`);
      }
    }
    return new XMLSerializer().serializeToString(root);
  }

  private relate(part: string, where: string): string {
    if (!MEDIA_PART.test(part) || part.includes("..") || !Object.hasOwn(this.media, part)) {
      throw new Error(`${where}: thiếu hoặc không hỗ trợ hình/công thức đính kèm, hãy nhập lại file đề .docx.`);
    }
    let id = this.parts.get(part);
    if (!id) this.parts.set(part, (id = `rId${this.parts.size + 1}`));
    return id;
  }

  /** The blocks as body XML, with `label` ("Câu 1. ", "A. ") in front of the first paragraph. */
  blocks(label: string, blocks: readonly RichBlock[], where: string, isOption = false): string {
    const nodes = blocks.map((b) => (b.kind === "ooxml" && b.ooxml ? this.parse(b.ooxml, where) : b.text));
    if (isOption) unmark(nodes.filter((n) => typeof n !== "string"));
    const out = nodes.map((node, index) => {
      const prefix = index ? "" : textRun(label);
      if (typeof node === "string") return `<w:p>${prefix}${textRun(node)}</w:p>`;
      // Word merges adjacent tables, hence the empty paragraph after each one.
      if (node.localName === "tbl") return `${index ? "" : paragraph(label)}${this.link(node, where)}<w:p/>`;
      if (prefix) {
        const run = new DOMParser().parseFromString(`<w:p xmlns:w="${W}">${prefix}</w:p>`, "text/xml").documentElement!;
        const first = Array.from(node.childNodes).find((c) => (c as Element).localName !== "pPr");
        node.insertBefore(node.ownerDocument!.importNode(run.firstChild!, true), first ?? null);
      }
      return this.link(node, where);
    });
    return out.length ? out.join("") : paragraph(label);
  }

  zip(body: string): Uint8Array {
    const relationship = (id: string, type: string, target: string) =>
      `<Relationship Id="${id}" Type="${R}/${type}" Target="${escape(target)}"/>`;
    const relationships = (items: string) => `${HEADER}<Relationships xmlns="${PACKAGE}/relationships">${items}</Relationships>`;
    const types = Object.entries(CONTENT_TYPES)
      .map(([extension, type]) => `<Default Extension="${extension}" ContentType="${type}"/>`)
      .join("");
    const files: Record<string, Uint8Array> = {
      "[Content_Types].xml": strToU8(
        `${HEADER}<Types xmlns="${PACKAGE}/content-types">${types}<Override PartName="/word/document.xml" ` +
          'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      ),
      "_rels/.rels": strToU8(relationships(relationship("rId1", "officeDocument", "word/document.xml"))),
      "word/document.xml": strToU8(`${HEADER}<w:document ${NAMESPACES}><w:body>${body}</w:body></w:document>`),
      "word/_rels/document.xml.rels": strToU8(
        relationships(
          [...this.parts]
            .map(([part, id]) => relationship(id, part.endsWith(".bin") ? "oleObject" : "image", part.slice("word/".length)))
            .join(""),
        ),
      ),
    };
    for (const part of this.parts.keys()) files[part] = this.media[part]!;
    // A fixed time: the same exam must give the same bytes.
    const mtime = new Date(1980, 0, 2);
    const zippable: Zippable = {};
    for (const [name, data] of Object.entries(files)) zippable[name] = [data, { mtime }];
    return zipSync(zippable);
  }
}

/** One variant as students see it. Explanations and answers are never written. */
export function writeExamDocx(variantCode: string, items: readonly ExamItem[], media: Media): Uint8Array {
  const writer = new Writer(media);
  const topics = new Set(items.map((i) => i.question.topic));
  const [topic] = topics;
  let body = paragraph(`Mã đề: ${variantCode}`) + (topics.size === 1 && topic ? paragraph(`Môn: ${topic}`) : "");
  for (const { position, question, options } of items) {
    const where = `${question.source.file}, ${question.source.locator}`;
    const level = question.tags.find((t) => /^(NB|TH|VD|VDC)$/i.test(t));
    body += writer.blocks(`Câu ${position}${level ? ` (${level})` : ""}. `, question.stem, where);
    options.forEach((content, i) => (body += writer.blocks(`${"ABCDEF"[i]}. `, content, where, true)));
  }
  return writer.zip(body + paragraph("----- HẾT -----"));
}

/** The answer sheet, kept apart from the exams: one table per variant. */
export function exportAnswerKey(answerKey: AnswerKey): Uint8Array {
  const cell = (text: string) => `<w:tc><w:tcPr><w:tcW w:w="1500" w:type="dxa"/></w:tcPr>${paragraph(text)}</w:tc>`;
  const border = ["top", "left", "bottom", "right", "insideH", "insideV"]
    .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="auto"/>`)
    .join("");
  const body = Object.entries(answerKey.variants)
    .map(([code, answers]) => {
      const rows = [["Câu", "Đáp án"], ...answers.map((answer, i) => [String(i + 1), answer])];
      return (
        paragraph(`Mã đề: ${code}`) +
        `<w:tbl><w:tblPr><w:tblBorders>${border}</w:tblBorders></w:tblPr><w:tblGrid><w:gridCol w:w="1500"/><w:gridCol w:w="1500"/></w:tblGrid>` +
        `${rows.map((row) => `<w:tr>${row.map(cell).join("")}</w:tr>`).join("")}</w:tbl>${paragraph()}`
      );
    })
    .join("");
  return new Writer({}).zip(body);
}
