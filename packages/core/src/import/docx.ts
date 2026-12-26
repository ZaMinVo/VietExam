// .docx exam import (plan 1.5, format "VietExam-MCQ v1" in docs/research/docx-mau-de.md). The input is untrusted.
//
// `Câu n.` starts a question, `A.`–`D.` (start of line or after a tab) start its options, and the answer is the
// underlined option letter or an answer table. Each RichBlock keeps the OOXML of its own slice; relationship ids
// inside it are replaced by a part name (also listed in `media`), so an exporter can assign new ids. Pictures and
// OLE parts are renamed after their content, so records from several files can be merged; their bytes are returned.
import { DOMParser, XMLSerializer, type Document, type Element } from "@xmldom/xmldom";
import { isLowConfidence, simhash } from "../dedup/simhash";
import { createRng } from "../rng";
import type { Level, ParseWarning, Question, RichBlock } from "../schema";
import type { ImportResult } from "./csv";
import { DocxError, openPackage, type Package } from "./docx-zip";

export { MAX_DOCX_BYTES, MAX_DOCX_ENTRIES, MAX_DOCX_UNZIPPED_BYTES } from "./docx-zip";

declare const TextDecoder: new (label: string, options: { fatal: boolean }) => { decode: (b: Uint8Array) => string };

/** Limits for the XML parts that are parsed in memory. */
export const MAX_DOCX_XML_BYTES = 20 * 1024 * 1024;
const MAX_XML_DEPTH = 200;
// A few kilobytes of zip can expand into XML that freezes or crashes the parser, so these are checked before parsing.
const MAX_XML_NODES = 600_000; // tags plus attributes
const MAX_XML_PREFIXES = 200; // xmldom copies the whole prefix map for every element that declares one
/** More combining marks in a row than any real text; Unicode normalisation is quadratic on long piles. */
const MARK_PILE = /\p{M}{31}/u;

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const MATH = "http://schemas.openxmlformats.org/officeDocument/2006/math";

export interface DocxImportResult extends ImportResult {
  /** Part name (as in `RichBlock.media`) → bytes, for every picture or OLE part the questions use. */
  media: Record<string, Uint8Array>;
}

/** The only parts that are kept with their bytes and can be written into an exported .docx. */
export const MEDIA_PART = /^word\/(media\/[^/]+\.(png|jpe?g|gif|bmp|tiff?|emf|wmf|svg)|embeddings\/[^/]+\.bin)$/i;

const unreadable = () => new DocxError("UNKNOWN_FORMAT", "File .docx bị hỏng hoặc không đúng định dạng.");

const children = (node: Element): Element[] => {
  const out: Element[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) if (c.nodeType === 1) out.push(c as Element);
  return out;
};
const child = (node: Element, name: string) => children(node).find((c) => c.localName === name && c.namespaceURI === W);
/** The element and all its descendants in document order, without recursion. */
export function all(node: Element): Element[] {
  const out: Element[] = [];
  const stack = [node];
  for (let next = stack.pop(); next; next = stack.pop()) {
    out.push(next);
    // One by one: spreading a very long child list overflows the call stack.
    for (const c of children(next).reverse()) stack.push(c);
  }
  return out;
}

function parseXml(pack: Package, name: string): Document {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(pack.read(name, MAX_DOCX_XML_BYTES));
  } catch (error) {
    throw error instanceof DocxError ? error : unreadable();
  }
  // No DTD means no entity definitions.
  if (/<!DOCTYPE/i.test(text)) throw new DocxError("UNKNOWN_FORMAT", "File chứa khai báo DTD không được phép.");
  checkXmlSize(text);
  let document: Document;
  try {
    const fail = () => {
      throw unreadable();
    };
    document = new DOMParser({ onError: (level) => void (level !== "warning" && fail()) }).parseFromString(text, "text/xml");
  } catch {
    throw unreadable();
  }
  const root = document.documentElement;
  if (!root) throw unreadable();
  const stack: [Element, number][] = [[root, 1]];
  for (let item = stack.pop(); item; item = stack.pop()) {
    if (item[1] > MAX_XML_DEPTH) throw new DocxError("UNKNOWN_FORMAT", "Cấu trúc XML lồng quá sâu.");
    for (const c of children(item[0])) stack.push([c, item[1] + 1]);
  }
  return document;
}

function checkXmlSize(text: string): void {
  const nodes = /<(?!\/)|=\s*["']/g;
  for (let count = 0; nodes.exec(text); ) {
    if (++count > MAX_XML_NODES) throw new DocxError("ZIP_BOMB", "File có cấu trúc XML quá lớn.");
  }
  const prefixes = new Set<string>();
  for (const [, prefix] of text.matchAll(/xmlns:([^\s=:/<>"']+)/g)) {
    if (prefixes.add(prefix!).size > MAX_XML_PREFIXES) throw unreadable();
  }
}

/** Wrappers inside a formula whose content counts, and marks that carry none. */
const MATH_WRAPPERS = ["ins", "moveTo", "smartTag", "sdt", "sdtContent", "hyperlink"];
const MATH_IGNORED = ["del", "moveFrom", "proofErr", "bookmarkStart", "bookmarkEnd", "commentRangeStart", "commentRangeEnd"];
const SUPERSCRIPT: Record<string, string> = Object.fromEntries([..."0123456789n+-−()"].map((c, i) => [c, "⁰¹²³⁴⁵⁶⁷⁸⁹ⁿ⁺⁻⁻⁽⁾"[i]!]));

const mathChild = (node: Element, name: string) => children(node).find((c) => c.localName === name && c.namespaceURI === MATH);
/** `m:val` of a property such as `m:fPr/m:type`; undefined when the property is not there. */
function mathProperty(node: Element, properties: string, name: string): string | undefined {
  const holder = mathChild(node, properties);
  const property = holder && mathChild(holder, name);
  return property ? (property.getAttributeNS(MATH, "val") ?? "") : undefined;
}

/** One number, one letter or a function name (as in sin², log₂). */
const SIMPLE_TERM = /^(\d+([.,]\d+)?|\p{L}\p{M}*|sin|cos|tan|cot|log|ln)$/u;

/** Parentheses around a base or an exponent, unless it is a simple term or already bracketed. */
function group(node: Element | undefined, text: string): string {
  const only = node && children(node).filter((c) => c.localName !== "ctrlPr");
  if (only?.length === 1 && only[0]!.localName === "d") return text;
  return text.length <= 20 && SIMPLE_TERM.test(text) ? text : `(${text})`;
}

/** An OMML formula as readable linear text, or undefined when it holds something with no such form. */
function linearMath(node: Element): string | undefined {
  const name = node.localName ?? "";
  if (node.namespaceURI === W) {
    if (name === "t") return node.textContent ?? "";
    if (name === "rPr" || MATH_IGNORED.includes(name)) return "";
    return MATH_WRAPPERS.includes(name) ? linearChildren(node) : undefined;
  }
  if (node.namespaceURI !== MATH) return undefined;
  if (name === "t") return node.textContent ?? "";
  if (name.endsWith("Pr")) return "";
  if (["oMath", "oMathPara", "r", "e", "num", "den", "sup", "sub", "deg", "fName"].includes(name)) return linearChildren(node);

  const part = (child: string) => {
    const element = mathChild(node, child);
    return element ? linearChildren(element) : undefined;
  };
  const grouped = (child: string) => {
    const text = part(child);
    return text ? group(mathChild(node, child), text) : undefined;
  };
  switch (name) {
    case "f": {
      const [num, den] = [part("num"), part("den")];
      // Without a bar it is a binomial or a stack, not a division.
      return num && den && mathProperty(node, "fPr", "type") !== "noBar" ? `(${num})/(${den})` : undefined;
    }
    case "sSup":
    case "sSub":
    case "sSubSup": {
      const base = grouped("e");
      const index = name === "sSup" ? "" : grouped("sub");
      const power = name === "sSub" ? "" : grouped("sup");
      if (!base || index === undefined || power === undefined) return undefined;
      return base + (index && `_${index}`) + (power && `^${power}`);
    }
    case "rad": {
      const body = part("e");
      const hidden = mathProperty(node, "radPr", "degHide");
      const degree = hidden !== undefined && !["0", "off", "false"].includes(hidden) ? "" : (part("deg") ?? "");
      const small = [...degree].map((c) => SUPERSCRIPT[c]);
      return body && small.every(Boolean) ? `${small.join("")}√(${body})` : undefined;
    }
    case "d": {
      const inside = children(node).filter((c) => c.localName === "e" && c.namespaceURI === MATH).map(linearChildren);
      if (inside.includes(undefined)) return undefined;
      const open = mathProperty(node, "dPr", "begChr") ?? "(";
      const close = mathProperty(node, "dPr", "endChr") ?? ")";
      return open + inside.join(mathProperty(node, "dPr", "sepChr") ?? "|") + close;
    }
    case "func": {
      const [fn, argument] = [part("fName"), part("e")];
      if (!fn || !argument) return undefined;
      return argument.startsWith("(") ? fn + argument : `${fn} ${argument}`;
    }
    default:
      return undefined;
  }
}

function linearChildren(node: Element): string | undefined {
  let out = "";
  for (const c of children(node)) {
    const text = linearMath(c);
    if (text === undefined) return undefined;
    out += text;
  }
  return out;
}

/** A piece of a paragraph: text from one run, or an object (picture, formula) with no text. */
interface Atom {
  start: number;
  text: string;
  node?: Element;
  rPr?: Element;
  /** A formula kept as flat text because it has no linear form. */
  unreadMath?: boolean;
}

interface Block {
  index: number;
  node: Element;
  text: string;
  atoms: Atom[];
  /** A table that holds such a formula; a paragraph says so on its atoms. */
  unreadMath?: boolean;
}

const SPACES = /[\u00a0\u2000-\u200b\u202f]/g;
function checkMarks(value: string): string {
  if (MARK_PILE.test(value)) throw new DocxError("UNKNOWN_FORMAT", "File chứa chuỗi dấu bất thường.");
  return value;
}
const clean = (value: string) => checkMarks(value).normalize("NFC").replace(SPACES, " ");
/** Collapses whitespace runs (keeping line breaks) so the `\s*…\s*` patterns below stay linear. */
const squeeze = (value: string) => value.replace(/\s+/g, (ws) => (ws.includes("\n") ? "\n" : " "));

function readParagraph(node: Element, index: number): Block {
  const atoms: Atom[] = [];
  let text = "";
  const add = (value: string, rPr?: Element, object?: Element) => {
    atoms.push({ start: text.length, text: value, rPr, node: object });
    text += value;
  };
  const walk = (element: Element) => {
    for (const c of children(element)) {
      if (c.namespaceURI === MATH) {
        const linear = linearMath(c);
        const math = linear ?? all(c).filter((e) => e.localName === "t").map((e) => e.textContent ?? "").join("");
        add(clean(math), undefined, c);
        if (linear === undefined) atoms.at(-1)!.unreadMath = true;
      } else if (c.localName === "r") {
        const rPr = child(c, "rPr");
        for (const part of children(c)) {
          if (part.localName === "t") add(clean(part.textContent ?? ""), rPr);
          else if (part.localName === "tab") add("\t", rPr);
          else if (part.localName === "br" || part.localName === "cr") add("\n", rPr);
          else if (part.localName === "sym") add("", rPr, part);
          else if (["drawing", "object", "pict", "AlternateContent"].includes(part.localName ?? "")) add("", rPr, part);
        }
      } else if (["hyperlink", "ins", "moveTo", "smartTag", "sdt", "sdtContent", "fldSimple"].includes(c.localName ?? "")) {
        walk(c);
      }
    }
  };
  walk(node);
  // Again on the whole paragraph: a pile can be split over runs.
  checkMarks(text);
  return { index, node, text, atoms };
}

/** Body paragraphs and tables in reading order; content controls are unwrapped. */
function bodyBlocks(body: Element): Block[] {
  const out: Block[] = [];
  const walk = (element: Element) => {
    for (const c of children(element)) {
      if (c.localName === "p") out.push(readParagraph(c, out.length + 1));
      else if (c.localName === "tbl") {
        const paragraphs = all(c).filter((e) => e.localName === "p" && e.namespaceURI === W);
        const read = paragraphs.map((e) => readParagraph(e, 0));
        const text = read.map((b) => b.text).join("\n");
        const unreadMath = read.some((b) => b.atoms.some((a) => a.unreadMath));
        out.push({ index: out.length + 1, node: c, text, atoms: [], unreadMath });
      } else if (c.localName === "sdt" || c.localName === "sdtContent") walk(c);
    }
  };
  walk(body);
  return out;
}

/** A slice of one block. `end` is exclusive for text; objects at `end` belong to the slice. */
interface Slice {
  block: Block;
  start: number;
  end: number;
}

const isTable = (block: Block) => block.node.localName === "tbl";

function sliceAtoms({ block, start, end }: Slice): Atom[] {
  const out: Atom[] = [];
  for (const atom of block.atoms) {
    if (atom.node && !atom.text) {
      if (atom.start >= start && atom.start <= end) out.push(atom);
      continue;
    }
    const from = Math.max(start, atom.start);
    const to = Math.min(end, atom.start + atom.text.length);
    if (from < to) out.push({ ...atom, start: from, text: atom.text.slice(from - atom.start, to - atom.start) });
  }
  // Trim whitespace at both ends.
  // Cut once: repeated shift() is quadratic on a long run of blank atoms.
  const solid = (a: Atom) => !!a.node || a.text.trim() !== "";
  const head = out.findIndex(solid);
  if (head < 0) return [];
  out.splice(0, head);
  while (!solid(out.at(-1)!)) out.pop();
  const first = out[0];
  if (first && !first.node) out[0] = { ...first, text: first.text.trimStart() };
  const last = out.at(-1);
  if (last && !last.node) out[out.length - 1] = { ...last, text: last.text.trimEnd() };
  return out;
}

interface Media {
  media: string[];
  /** Bytes digest of each referenced part, so that questions differing only in pictures get different ids. */
  digests: string[];
}

interface Context {
  pack: Package;
  rels: Map<string, string | null>;
  parts: Map<string, { digest: string; name: string }>;
  /** Bytes by new name. */
  bytes: Map<string, Uint8Array>;
  warn: (code: ParseWarning["code"], block: Block, message: string, severity?: "info" | "warning") => void;
}

const fnv = (bytes: Uint8Array, seed: number) => {
  let h = seed;
  for (const byte of bytes) h = Math.imul(h ^ byte, 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
};

function keep(context: Context, part: string): { digest: string; name: string } {
  let value = context.parts.get(part);
  if (!value) {
    const bytes = context.pack.read(part);
    const hash = fnv(bytes, 0x811c9dc5);
    value = { digest: `${bytes.length}:${hash.replace(/^0+(?=.)/, "")}`, name: part };
    if (MEDIA_PART.test(part)) {
      const [, folder] = part.split("/");
      const extension = part.slice(part.lastIndexOf(".") + 1).toLowerCase();
      value.name = `word/${folder!.toLowerCase()}/${bytes.length}-${hash}${fnv(bytes, 0x2b992ddf)}.${extension}`;
      context.bytes.set(value.name, bytes);
    }
    context.parts.set(part, value);
  }
  return value;
}

const FIELD_CODE = ["instrText", "delInstrText", "fldChar", "fldData"];

/** Drop what Word would execute or fetch (DDE and INCLUDEPICTURE fields, VML addresses) from kept OOXML. */
export function defuse(clone: Element): void {
  for (const element of all(clone)) {
    if (element.namespaceURI === W && FIELD_CODE.includes(element.localName ?? "")) {
      element.parentNode?.removeChild(element);
      continue;
    }
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.namespaceURI !== R && ["href", "src", "instr"].includes(attribute.localName ?? "")) {
        element.removeAttributeNode(attribute);
      }
    }
    // A simple field without its instruction is invalid, so keep only its visible content.
    if (element !== clone && element.namespaceURI === W && element.localName === "fldSimple") {
      while (element.firstChild) element.parentNode!.insertBefore(element.firstChild, element);
      element.parentNode!.removeChild(element);
    }
  }
}

/** Replace relationship ids in a cloned subtree with part names; external and missing targets are removed. */
function relink(context: Context, clone: Element, block: Block, found: Media): void {
  defuse(clone);
  for (const element of all(clone)) {
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.namespaceURI !== R) continue;
      const part = context.rels.get(attribute.value);
      if (part && context.pack.has(part)) {
        const { name, digest } = keep(context, part);
        element.setAttributeNS(R, attribute.name, name);
        if (!found.media.includes(name)) {
          found.media.push(name);
          found.digests.push(digest);
          if (!MEDIA_PART.test(part)) {
            context.warn("UNREADABLE_MEDIA", block, "Có biểu đồ hoặc đối tượng chưa hỗ trợ, câu này sẽ không xuất được ra .docx.");
          }
        }
      } else {
        element.removeAttributeNode(attribute);
        context.warn("UNREADABLE_MEDIA", block, "Có hình hoặc đối tượng trỏ tới nội dung bên ngoài hoặc bị thiếu.");
      }
    }
  }
}

function toRich(context: Context, slice: Slice): { block: RichBlock; digests: string[] } | undefined {
  const { block } = slice;
  const document = block.node.ownerDocument!;
  const found: Media = { media: [], digests: [] };
  let node: Element;
  let text: string;

  if (isTable(block)) {
    node = block.node.cloneNode(true) as Element;
    text = block.text;
    relink(context, node, block, found);
  } else {
    const atoms = sliceAtoms(slice);
    if (atoms.length === 0) return undefined;
    node = document.createElementNS(W, "w:p");
    const pPr = child(block.node, "pPr");
    if (pPr) {
      const properties = pPr.cloneNode(true) as Element;
      // A section break would drag headers and footers along.
      const section = child(properties, "sectPr");
      if (section) properties.removeChild(section);
      node.appendChild(properties);
    }
    text = atoms.map((a) => a.text).join("").trim();
    for (const atom of atoms) {
      if (atom.node?.namespaceURI === MATH) {
        const math = atom.node.cloneNode(true) as Element;
        found.digests.push(new XMLSerializer().serializeToString(math));
        node.appendChild(math);
        continue;
      }
      const run = document.createElementNS(W, "w:r");
      if (atom.rPr) run.appendChild(atom.rPr.cloneNode(true));
      if (atom.node) run.appendChild(atom.node.cloneNode(true));
      else if (atom.text === "\t") run.appendChild(document.createElementNS(W, "w:tab"));
      else if (atom.text === "\n") run.appendChild(document.createElementNS(W, "w:br"));
      else {
        const t = document.createElementNS(W, "w:t");
        t.setAttribute("xml:space", "preserve");
        t.appendChild(document.createTextNode(atom.text));
        run.appendChild(t);
      }
      node.appendChild(run);
    }
    relink(context, node, block, found);
  }

  return {
    block: {
      kind: "ooxml",
      text,
      ooxml: new XMLSerializer().serializeToString(node),
      ...(found.media.length ? { media: found.media } : {}),
    },
    digests: found.digests,
  };
}

const QUESTION = /^\s*câu\s*(\d{1,3})\s*(?:[([]([^)\]]{1,20})[)\]]\s*)?[.:]/i;
const LEVEL = /^\s*[([](NB|TH|VD|VDC|biết|hiểu|vận dụng(?: cao)?)[)\]]/i;
/** "Vận dụng cao" counts as "vận dụng": the matrix has three levels. */
const LEVELS: Record<string, Level> = {
  nb: "nhan_biet",
  biết: "nhan_biet",
  th: "thong_hieu",
  hiểu: "thong_hieu",
  vd: "van_dung",
  vdc: "van_dung",
  "vận dụng": "van_dung",
  "vận dụng cao": "van_dung",
};
/** "Chương 2: Hàm số", "Chủ đề: Tập hợp": a number or a colon, so that ordinary sentences do not match. */
const CHAPTER = /^\s*(?:chương|chủ đề)(?:\s+(?:\d{1,2}|[ivx]{1,5})(?:\s*[.:\-–][^\n]{0,80})?|\s*:[^\n]{1,80})\s*$/iu;
const OPTION = /(?<=^|[\t\n]) *([A-F]) *[.)]/g;
/** A section heading on its own line, not a per-question "Đáp án: B". */
const ANSWER_HEADING = /^\s*(bảng\s+)?đáp án(\s+(và|chi tiết|đề|phần)(?![\p{L}])[^:]{0,60})?\s*[:.]?\s*$/iu;
const ANSWER_LINE = /^\s*(chọn\s+)?đáp án(\s+đúng)?(\s+là)?\s*:?\s*[A-D]\s*\.?\s*$/iu;
const REOPEN = /^\s*(phần\s+(i|1)(?![\p{L}\p{N}])|(bảng\s+)?đáp án(?![^\n]*:\s*[a-d]\s*\.?\s*$)|hướng dẫn|lời giải)/iu;
const UNSUPPORTED = /^\s*(phần\s+(ii|iii|iv|2|3|4)(?![\p{L}\p{N}])|([ivx]+\s*[.)]\s*)?(phần\s+)?tự luận)/iu;
const END = /^[\s\-–—*_.=]*hết[\s\-–—*_.=]*$/i;
const EXPLANATION = /^\s*(lời giải|hướng dẫn giải|giải chi tiết|phương pháp giải)/i;
/** Options that name other options or their position must not be shuffled. */
const FIXED_ORDER = /(tất cả|cả (hai|ba|[a-d](?![\p{L}]))|(đáp án|phương án|ý) (trên|khác)|(?<![\p{L}])[a-d] (và|hoặc) [a-d](?![\p{L}]))/iu;

interface Draft {
  number: number;
  block: Block;
  stem: Slice[];
  options: { letter: string; slices: Slice[]; underlined: boolean; marked: string }[];
  explanation: Slice[];
  tags: string[];
  topic: string;
  chapter?: string;
  problems: [ParseWarning["code"], string][];
  /** The document marks this answer with a "Đáp án: B" line. */
  answerLine?: boolean;
}

const underlined = (rPr?: Element) => {
  const u = rPr && child(rPr, "u");
  const value = u?.getAttributeNS(W, "val");
  return !!value && value !== "none";
};

/** Formatting that teachers sometimes use instead of underline; compared across the four letters. */
function emphasis(rPr?: Element): string {
  if (!rPr) return "";
  const get = (name: string) => child(rPr, name);
  return [get("highlight") || get("shd") ? "h" : "", get("b") ? "b" : "", get("color")?.getAttributeNS(W, "val") ?? ""].join("|");
}

function addContent(draft: Draft, slice: Slice) {
  const option = draft.options.at(-1);
  const text = slice.block.text.slice(slice.start, slice.end);
  if (draft.explanation.length || (draft.options.length >= 4 && EXPLANATION.test(text))) draft.explanation.push(slice);
  else if (option) option.slices.push(slice);
  else draft.stem.push(slice);
}

/** Split one paragraph at its option markers. */
function addParagraph(draft: Draft, block: Block, from: number) {
  const markers = [...block.text.matchAll(OPTION)].filter((m) => m.index >= from);
  // A marker right after "Câu 1." is not preceded by a tab or line break, so it stays in the stem.
  let start = from;
  const push = (end: number) => {
    if (end > start || block.atoms.some((a) => a.node && a.start >= start && a.start <= end)) {
      addContent(draft, { block, start, end });
    }
  };
  for (const marker of draft.explanation.length ? [] : markers) {
    // Anything above four is rejected anyway; stopping here avoids scanning all atoms per marker.
    if (draft.options.length >= 8) break;
    if (marker.index > start || start > from) push(marker.index);
    const letterAt = marker.index + marker[0].indexOf(marker[1]!);
    const label = block.atoms.filter((a) => a.text && a.start < marker.index + marker[0].length && a.start + a.text.length > letterAt);
    draft.options.push({
      letter: marker[1]!,
      slices: [],
      underlined: label.some((a) => underlined(a.rPr)),
      marked: emphasis(label[0]?.rPr),
    });
    start = marker.index + marker[0].length;
  }
  push(block.text.length);
}

interface Copy {
  drafts: Draft[];
  stopped: boolean;
}

function readQuestions(context: Context, blocks: Block[]) {
  const copies: Copy[] = [{ drafts: [], stopped: false }];
  const table = new Map<number, string>();
  const tableProblems: [Block, string][] = [];
  const examCodes = new Set<string>();
  let current: Draft | undefined;
  let answers = false;
  let topic = "";
  let chapter: string | undefined;
  let autoNumbered: Block | undefined;

  for (const block of blocks) {
    const copy = copies.at(-1)!;
    const text = block.text;
    const flat = squeeze(text);
    const code = /mã đề\s*:?\s*(\d{2,6})/i.exec(flat)?.[1];
    if (code) examCodes.add(code);
    if (all(block.node).some((e) => e.localName === "anchor" || e.localName === "txbxContent")) {
      context.warn("FLOATING_MEDIA", block, "Có hình nổi hoặc hộp chữ, không chắc thuộc câu nào. Hãy đặt “In line with text”.");
    }

    if (isTable(block)) {
      if (answers) {
        readAnswerTable(block, table, tableProblems);
      } else if (current && !copy.stopped) {
        if (current.options.length < 4 && /(^|\n)\s*[A-D]\s*[.)]/.test(flat)) {
          current.problems.push(["OPTION_COUNT", "Phương án nằm trong bảng chưa được hỗ trợ."]);
        }
        addContent(current, { block, start: 0, end: text.length });
      }
      continue;
    }

    if (current && ANSWER_LINE.test(flat)) {
      current.answerLine = true;
      continue;
    }

    // Only between questions: the same words inside a stem or an option are content.
    if (CHAPTER.test(flat) && (!current || current.options.length >= 4)) {
      chapter = flat.trim();
      current = undefined;
      continue;
    }

    const match = QUESTION.exec(text);
    if (ANSWER_HEADING.test(flat) || END.test(flat) || UNSUPPORTED.test(flat) || (copy.stopped && REOPEN.test(flat))) {
      current = undefined;
      if (UNSUPPORTED.test(flat)) {
        context.warn("UNSUPPORTED_SECTION", block, "Bỏ qua phần Đúng/Sai, trả lời ngắn hoặc tự luận.");
        copy.stopped = true;
        answers = false;
      } else {
        answers = ANSWER_HEADING.test(flat);
        if (END.test(flat) || answers) copy.stopped = true;
        // The heading of a repeated exam: questions may start again from 1.
        else copy.stopped = false;
      }
      if (REOPEN.test(flat) && copy.drafts.length) copies.push({ drafts: [], stopped: false });
      continue;
    }

    if (match) {
      const number = Number(match[1]);
      let target = copies.at(-1)!;
      if (number === 1 && target.drafts.length) copies.push((target = { drafts: [], stopped: false }));
      if (target.stopped) continue;
      answers = false;
      const previous = target.drafts.at(-1)?.number;
      current = { number, block, stem: [], options: [], explanation: [], tags: [], topic, chapter, problems: [] };
      if (previous === undefined ? number !== 1 : number !== previous + 1) {
        context.warn("NUMBERING_GAP", block, `Số câu ${number} không liên tục.`);
      }
      target.drafts.push(current);

      let from = match[0].length;
      const level = LEVEL.exec(text.slice(from));
      if (level) from += level[0].length;
      const tag = match[2] ?? level?.[1];
      if (tag) current.tags.push(tag);
      addParagraph(current, block, from);
      continue;
    }

    const numbered = !!child(block.node, "pPr") && !!child(child(block.node, "pPr")!, "numPr");
    if (numbered && text.trim() && ![...text.matchAll(OPTION)].length) {
      autoNumbered ??= block;
      if (current) {
        context.warn("AUTO_NUMBERING", block, "Đoạn dùng đánh số tự động của Word. Hãy chuyển thành văn bản thường.");
        // After the last option this is most likely the next question, not part of option D.
        if (current.options.length >= 4) current = undefined;
        else addParagraph(current, block, 0);
      }
      continue;
    }

    if (current && !copy.stopped) addParagraph(current, block, 0);
    else if (!copy.drafts.length) topic = /^\s*môn\s*(?:học)?\s*:\s*(.{1,80}?)\s*$/i.exec(flat)?.[1] ?? topic;
  }

  if (autoNumbered && !copies.some((c) => c.drafts.length)) {
    context.warn("AUTO_NUMBERING", autoNumbered, "Đề dùng đánh số tự động của Word. Hãy chuyển thành văn bản thường.");
  }
  return { copies: copies.filter((c) => c.drafts.length), table, tableProblems, examCodes };
}

/** Accepts rows "Câu | 1 | 2 …" + "Đáp án | B | D …", or two columns "number | letter". */
function readAnswerTable(block: Block, table: Map<number, string>, problems: [Block, string][]) {
  const rows = children(block.node)
    .filter((c) => c.localName === "tr")
    .map((tr) =>
      children(tr)
        .filter((c) => c.localName === "tc")
        .map((tc) => clean(all(tc).filter((e) => e.localName === "t").map((e) => e.textContent ?? "").join("")).trim()),
    );
  const set = (question: string, answer: string) => {
    const number = Number(/^(?:câu\s*)?(\d{1,3})\.?$/i.exec(question)?.[1]);
    const letter = answer.toUpperCase();
    if (!number || !/^[A-D]$/.test(letter)) return;
    const existing = table.get(number);
    if (existing && existing !== letter) {
      problems.push([block, `Bảng đáp án ghi hai đáp án khác nhau cho câu ${number}.`]);
      table.set(number, "?");
    } else table.set(number, letter);
  };
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (/^câu$/i.test(row[0] ?? "") && /^đáp án$/i.test(rows[i + 1]?.[0] ?? "")) {
      row.slice(1).forEach((question, j) => set(question, rows[i + 1]![j + 1] ?? ""));
      i++;
    } else if (row.length === 2) set(row[0]!, row[1]!);
  }
}

function contentHash(parts: string[]): string {
  const rng = createRng(JSON.stringify(parts));
  return [rng.nextUint32(), rng.nextUint32()].map((n) => n.toString(16).padStart(8, "0")).join("");
}

function levelOf(tags: string[]): { level?: Level } {
  const level = tags.map((tag) => LEVELS[tag.normalize("NFC").toLowerCase()]).find(Boolean);
  return level ? { level } : {};
}

function build(context: Context, draft: Draft, answer: string | undefined, name: string, seen: Map<string, number>): Question | undefined {
  const skip = (code: ParseWarning["code"], message: string) => void context.warn(code, draft.block, `Câu ${draft.number}: ${message}`);
  const [problem] = draft.problems;
  if (problem) return void skip(...problem);
  if (draft.options.map((o) => o.letter).join("") !== "ABCD") {
    return void skip("OPTION_COUNT", "cần đúng 4 phương án A, B, C, D, ngăn bằng phím Tab hoặc xuống dòng.");
  }

  const digests: string[] = [];
  const rich = (slices: Slice[]) =>
    slices.flatMap((slice) => {
      const result = toRich(context, slice);
      if (!result) return [];
      digests.push(...result.digests);
      return [result.block];
    });
  const stem = rich(draft.stem);
  const options = draft.options.map((o) => ({ id: o.letter, content: rich(o.slices) }));
  if (!stem.length) return void skip("BAD_ROW", "thiếu nội dung câu hỏi.");
  if (options.some((o) => !o.content.length)) return void skip("BAD_ROW", "có phương án để trống.");

  const marked = draft.options.filter((o) => o.underlined).map((o) => o.letter);
  if (marked.length > 1) return void skip("UNSUPPORTED_TYPE", "nhiều hơn một phương án được gạch chân.");
  if (answer === "?" || (answer && marked[0] && answer !== marked[0])) {
    return void skip("ANSWER_TABLE_MISMATCH", `đáp án gạch chân (${marked[0] ?? "không có"}) không khớp bảng đáp án.`);
  }
  const correct = marked[0] ?? answer;
  if (!correct) {
    const other = draft.answerLine || draft.options.some((o) => o.marked.startsWith("h")) || new Set(draft.options.map((o) => o.marked)).size > 1;
    return void (other
      ? skip("UNSUPPORTED_ANSWER_MARK", "hãy gạch chân chữ cái đáp án (không dùng dòng “Đáp án: B”, tô màu, in đậm hay đổi màu chữ).")
      : skip("MISSING_ANSWER", "không xác định được đáp án đúng."));
  }

  const text = (blocks: RichBlock[]) => blocks.map((b) => b.text).join(" ").trim();
  // Same input as CSV import for text-only questions, so both give the same id.
  const hash = contentHash([text(stem), ...options.map((o) => text(o.content)), ...digests]);
  const nth = (seen.get(hash) ?? 0) + 1;
  seen.set(hash, nth);

  const nodes = [...draft.stem, ...draft.options.flatMap((o) => o.slices)].flatMap((slice) =>
    isTable(slice.block) ? all(slice.block.node) : sliceAtoms(slice).flatMap((a) => (a.node ? all(a.node) : [])),
  );
  const ole = nodes.filter((e) => e.localName === "OLEObject");
  const equation = ole.some((e) => /^Equation\./i.test(e.getAttribute("ProgID") ?? ""));
  if (ole.length) {
    context.warn(
      "OLE_OBJECT",
      draft.block,
      `Câu ${draft.number}: có ${equation ? "công thức MathType" : "đối tượng nhúng (OLE)"}, được giữ nguyên khối.`,
      "info",
    );
  }

  const explanation = rich(draft.explanation);
  const slices = [...draft.stem, ...draft.options.flatMap((o) => o.slices), ...draft.explanation];
  if (slices.some((s) => (isTable(s.block) ? s.block.unreadMath : sliceAtoms(s).some((a) => a.unreadMath)))) {
    // OLE_OBJECT is the code labelled "Công thức hoặc đối tượng nhúng".
    context.warn("OLE_OBJECT", draft.block, `Câu ${draft.number} có công thức chưa hiển thị đúng`);
  }
  const content = { stem, options };
  return {
    id: `${hash}-${nth}`,
    type: "single",
    ...content,
    correct: [correct],
    keep_option_order: options.some((o) => FIXED_ORDER.test(text(o.content))),
    topic: draft.topic,
    tags: draft.tags,
    ...(draft.chapter ? { chapter: draft.chapter } : {}),
    ...levelOf(draft.tags),
    source: { file: name, locator: `para ${draft.block.index}` },
    simhash: simhash(content),
    low_confidence_hash: isLowConfidence(content),
    has_media: nodes.some((e) => ["drawing", "pict", "object", "imagedata"].includes(e.localName ?? "") || e.namespaceURI === MATH),
    has_ole_equation: equation,
    ...(explanation.length ? { explanation } : {}),
  };
}

/** Relationship id → part name; null for external targets, which are never opened. */
function readRels(pack: Package): Map<string, string | null> {
  const rels = new Map<string, string | null>();
  const path = "word/_rels/document.xml.rels";
  if (!pack.has(path)) return rels;
  for (const element of children(parseXml(pack, path).documentElement!)) {
    const id = element.getAttribute("Id");
    if (!id) continue;
    if (element.getAttribute("TargetMode") === "External") {
      rels.set(id, null);
      continue;
    }
    const target = element.getAttribute("Target") ?? "";
    const parts = target.startsWith("/") ? [] : ["word"];
    for (const part of target.split("/")) {
      if (part === "..") {
        if (!parts.pop()) throw new DocxError("UNKNOWN_FORMAT", "File chứa đường dẫn bất thường bên trong.");
      } else if (part && part !== ".") parts.push(part);
    }
    if (target.includes("\\")) throw new DocxError("UNKNOWN_FORMAT", "File chứa đường dẫn bất thường bên trong.");
    rels.set(id, parts.join("/"));
  }
  return rels;
}

function parse(bytes: Uint8Array, name: string): DocxImportResult {
  if (/\.(doc|docm|dotm)$/i.test(name)) throw new DocxError("UNKNOWN_FORMAT", "Chỉ nhận file .docx không có macro.");
  const pack = openPackage(bytes);
  const macro = () => new DocxError("UNKNOWN_FORMAT", "File có macro bị từ chối.");
  if (pack.names.some((n) => /vbaProject|vbaData/i.test(n))) throw macro();
  if (!pack.has("word/document.xml")) throw unreadable();
  if (pack.has("[Content_Types].xml")) {
    const types = all(parseXml(pack, "[Content_Types].xml").documentElement!);
    if (types.some((e) => /macroEnabled|vbaProject/i.test(e.getAttribute("ContentType") ?? ""))) throw macro();
  }

  const warnings: ParseWarning[] = [];
  const reported = new Set<string>();
  const context: Context = {
    pack,
    rels: readRels(pack),
    parts: new Map(),
    bytes: new Map(),
    warn: (code, block, message, severity = "warning") => {
      const key = `${code} ${block.index} ${message}`;
      if (reported.has(key)) return;
      reported.add(key);
      warnings.push({ code, severity, locator: `para ${block.index}`, message });
    },
  };
  const fileWarn = (code: ParseWarning["code"], message: string) =>
    void warnings.push({ code, severity: "warning", locator: name, message });

  const body = child(parseXml(pack, "word/document.xml").documentElement!, "body");
  if (!body) throw unreadable();
  const { copies, table, tableProblems, examCodes } = readQuestions(context, bodyBlocks(body));

  // Ada's decision: keep the copy with the most underlined answers. Several exam codes are not supported.
  const score = (c: Copy) => c.drafts.filter((d) => d.options.some((o) => o.underlined)).length;
  let chosen = copies[0];
  if (examCodes.size > 1) fileWarn("MULTIPLE_VARIANTS", "File có nhiều mã đề; chỉ nhập mã đề đầu tiên.");
  else if (copies.length > 1) {
    chosen = copies.reduce((best, c) => (score(c) > score(best) ? c : best));
    fileWarn("DUPLICATE_EXAM_COPY", `File có ${copies.length} bản lặp của đề, đã dùng bản có đáp án.`);
  }
  if (!chosen) {
    if (!warnings.length) fileWarn("UNKNOWN_FORMAT", "Không tìm thấy câu hỏi nào dạng “Câu 1.”.");
    return { questions: [], warnings, media: {} };
  }

  for (const [block, message] of tableProblems) context.warn("ANSWER_TABLE_MISMATCH", block, message);
  const numbers = new Set(chosen.drafts.map((d) => d.number));
  const extra = [...table.keys()].filter((n) => !numbers.has(n));
  if (extra.length) fileWarn("ANSWER_TABLE_MISMATCH", `Bảng đáp án có câu không có trong đề: ${extra.join(", ")}.`);

  const seen = new Map<string, number>();
  const questions = chosen.drafts.flatMap((d) => build(context, d, table.get(d.number), name, seen) ?? []);
  const media: Record<string, Uint8Array> = {};
  for (const q of questions) {
    for (const rich of [...q.stem, ...q.options.flatMap((o) => o.content), ...(q.explanation ?? [])]) {
      for (const part of rich.media ?? []) {
        const data = context.bytes.get(part);
        if (data) media[part] = data;
      }
    }
  }
  return { questions, warnings, media };
}

export function importDocx(bytes: Uint8Array, name: string): DocxImportResult {
  try {
    return parse(bytes, name);
  } catch (error) {
    // Unexpected errors from a hostile file must not escape or leak details.
    const known = error instanceof DocxError ? error : unreadable();
    return { questions: [], warnings: [{ code: known.code, severity: "error", locator: name, message: known.message }], media: {} };
  }
}
