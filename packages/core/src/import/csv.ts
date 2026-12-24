// CSV question bank import (plan 1.1). The input is untrusted.
//
// Row 1 is the header (case and Vietnamese accents are ignored). Required: question, A, B, answer.
// Optional: C–F, topic, tags (split by ";" or ","), keep_order (x/1/true/yes), explanation, type,
// chapter, level (NB/TH/VD, VDC, or written out).
// Delimiter: comma, semicolon or tab, taken from the header. Encoding: UTF-8, with or without BOM.

// The reference keeps the declaration visible to apps that only include their own sources.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="../types/papaparse.d.ts" />
import Papa from "papaparse";
import { isLowConfidence, simhash } from "../dedup/simhash";
import { createRng } from "../rng";
import type { Level, ParseWarning, Question } from "../schema";

declare const TextDecoder: new (label: string, options: { fatal: boolean }) => { decode: (b: Uint8Array) => string };

export const MAX_CSV_BYTES = 10 * 1024 * 1024;

export interface ImportResult {
  questions: Question[];
  warnings: ParseWarning[];
}

const OPTION_IDS = ["A", "B", "C", "D", "E", "F"];

/** Header spellings, after lower-casing and removing accents. */
const COLUMNS: Record<string, string> = {
  question: "question",
  "cau hoi": "question",
  a: "A",
  b: "B",
  c: "C",
  d: "D",
  e: "E",
  f: "F",
  answer: "answer",
  "dap an": "answer",
  topic: "topic",
  "chu de": "topic",
  tags: "tags",
  nhan: "tags",
  keep_order: "keep_order",
  "giu thu tu": "keep_order",
  explanation: "explanation",
  "loi giai": "explanation",
  type: "type",
  loai: "type",
  chapter: "chapter",
  chuong: "chapter",
  level: "level",
  "muc do": "level",
};

/** Keys are folded, "_" read as a space. "Vận dụng cao" counts as "vận dụng", as in the .docx importer. */
const LEVELS: Record<string, Level> = {
  nb: "nhan_biet",
  biet: "nhan_biet",
  "nhan biet": "nhan_biet",
  th: "thong_hieu",
  hieu: "thong_hieu",
  "thong hieu": "thong_hieu",
  vd: "van_dung",
  vdc: "van_dung",
  "van dung": "van_dung",
  "van dung cao": "van_dung",
};

const YES = ["x", "1", "true", "yes", "co"];
const NO = ["", "0", "false", "no", "khong"];

const fold = (s: string) =>
  s.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/\s+/g, " ");

const block = (text: string) => [{ kind: "text" as const, text }];

function contentHash(parts: string[]): string {
  const rng = createRng(JSON.stringify(parts));
  return [rng.nextUint32(), rng.nextUint32()].map((n) => n.toString(16).padStart(8, "0")).join("");
}

export function importCsv(bytes: Uint8Array, name: string): ImportResult {
  const reject = (code: ParseWarning["code"], message: string): ImportResult => ({
    questions: [],
    warnings: [{ code, severity: "error", locator: name, message }],
  });

  if (bytes.byteLength > MAX_CSV_BYTES) return reject("FILE_TOO_LARGE", "File CSV lớn hơn 10 MB.");

  let text: string;
  try {
    // The decoder drops a leading BOM.
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return reject("UNKNOWN_FORMAT", "File không phải UTF-8. Hãy lưu lại dạng “CSV UTF-8”.");
  }
  if (text.includes("\0")) return reject("UNKNOWN_FORMAT", "File không phải văn bản CSV.");

  const firstLine = text.split(/\r?\n/, 1)[0]!;
  const count = (d: string) => firstLine.split(d).length;
  const delimiter = [",", ";", "\t"].reduce((best, d) => (count(d) > count(best) ? d : best));
  const { data, errors } = Papa.parse(text, { delimiter });

  const header = data[0] ?? [];
  const at = new Map<string, number>();
  const warnings: ParseWarning[] = [];
  for (const [index, title] of header.entries()) {
    const key = fold(title);
    const column = Object.hasOwn(COLUMNS, key) ? COLUMNS[key] : undefined;
    if (column === undefined) {
      if (key) {
        warnings.push({
          code: "UNKNOWN_FORMAT",
          severity: "info",
          locator: "row 1",
          message: `Bỏ qua cột không nhận ra: “${title.slice(0, 80)}”.`,
        });
      }
    } else if (at.has(column)) {
      return reject("UNKNOWN_FORMAT", `Cột “${column}” xuất hiện hai lần.`);
    } else at.set(column, index);
  }
  if (!["question", "A", "B", "answer"].every((c) => at.has(c))) {
    return reject("UNKNOWN_FORMAT", "Dòng đầu phải có các cột: question, A, B, answer.");
  }

  const broken = new Set(errors.map((e) => e.row));
  const questions: Question[] = [];
  const seen = new Map<string, number>();

  for (let index = 1; index < data.length; index++) {
    const cells = data[index]!.map((c) => c.trim().normalize("NFC"));
    if (cells.every((c) => c === "") && !broken.has(index)) continue;

    const locator = `row ${index + 1}`;
    const skip = (code: ParseWarning["code"], message: string) =>
      void warnings.push({ code, severity: "warning", locator, message });
    const cell = (column: string) => cells[at.get(column) ?? -1] ?? "";

    if (broken.has(index)) {
      skip("BAD_ROW", "Dấu ngoặc kép trong dòng không hợp lệ.");
      continue;
    }
    if (cells.slice(header.length).some((c) => c !== "")) {
      skip("BAD_ROW", "Dòng có nhiều ô hơn số cột.");
      continue;
    }
    const type = fold(cell("type"));
    if (type !== "" && type !== "single") {
      skip("UNSUPPORTED_TYPE", "Chỉ hỗ trợ câu một đáp án đúng.");
      continue;
    }

    const stem = cell("question");
    const values = OPTION_IDS.map(cell);
    const filled = values.findLastIndex((v) => v !== "") + 1;
    if (stem === "") {
      skip("BAD_ROW", "Thiếu nội dung câu hỏi.");
      continue;
    }
    if (filled < 2 || values.slice(0, filled).includes("")) {
      skip("BAD_ROW", "Cần ít nhất 2 phương án, điền liên tục từ A.");
      continue;
    }
    const options = values.slice(0, filled);

    const answer = cell("answer").toUpperCase();
    if (answer === "") {
      skip("MISSING_ANSWER", "Thiếu đáp án.");
      continue;
    }
    if (/^[A-F](\s*[,;]?\s*[A-F])+$/.test(answer)) {
      skip("UNSUPPORTED_TYPE", "Chỉ hỗ trợ một đáp án đúng.");
      continue;
    }
    if (!OPTION_IDS.slice(0, filled).includes(answer)) {
      skip("BAD_ROW", "Đáp án không khớp phương án nào.");
      continue;
    }
    const keep = fold(cell("keep_order"));
    if (!YES.includes(keep) && !NO.includes(keep)) {
      skip("BAD_ROW", "Cột keep_order chỉ nhận x, 1, true hoặc để trống.");
      continue;
    }

    // The id ignores the topic; the suffix separates identical questions.
    const hash = contentHash([stem, ...options]);
    const nth = (seen.get(hash) ?? 0) + 1;
    seen.set(hash, nth);

    const explanation = cell("explanation");
    const chapter = cell("chapter");
    const levelKey = fold(cell("level").replaceAll("_", " "));
    const level = Object.hasOwn(LEVELS, levelKey) ? LEVELS[levelKey] : undefined;
    if (levelKey !== "" && level === undefined) {
      warnings.push({
        code: "UNKNOWN_FORMAT",
        severity: "info",
        locator,
        message: `Không nhận ra mức độ “${cell("level").slice(0, 40)}”; câu vẫn được nhập, chưa gán mức độ.`,
      });
    }
    const content = {
      stem: block(stem),
      options: options.map((value, i) => ({ id: OPTION_IDS[i]!, content: block(value) })),
    };
    questions.push({
      id: `${hash}-${nth}`,
      type: "single",
      ...content,
      correct: [answer],
      keep_option_order: YES.includes(keep),
      topic: cell("topic"),
      tags: cell("tags")
        .split(/[;,]/)
        .map((t) => t.trim())
        .filter(Boolean),
      source: { file: name, locator },
      simhash: simhash(content),
      low_confidence_hash: isLowConfidence(content),
      has_media: false,
      has_ole_equation: false,
      ...(explanation ? { explanation: block(explanation) } : {}),
      ...(chapter ? { chapter } : {}),
      ...(level ? { level } : {}),
    });
  }

  return { questions, warnings };
}
