// Paper answer sheets typed into CSV (plan 3.2). The file is untrusted.
//
// Row 1: student_code, variant_code ("mã đề"), then one column per position: 1, 2, 3… (or "q1",
// "câu 1"). Cells hold the label printed on that variant (A–F); empty or "-" means blank.
// Delimiter: comma, semicolon or tab. Encoding: UTF-8, with or without BOM.
// Values are kept as typed: whoever writes them to a spreadsheet must use export/csv.

// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="../types/papaparse.d.ts" />
import Papa from "papaparse";
import { resolveKey } from "../analyze/key";
import { createRng } from "../rng";
import type { AnswerKey, AttemptEvent, ExamVariant, ParseWarning } from "../schema";
import { MAX_CSV_BYTES } from "./csv";

declare const TextDecoder: new (label: string, options: { fatal: boolean }) => { decode: (b: Uint8Array) => string };

const LABELS = "ABCDEF";
const MAX_STUDENT_CODE = 64;
const STUDENT = ["student_code", "ma hoc sinh", "ma hs", "sbd", "so bao danh"];
const VARIANT = ["variant_code", "ma de"];
const POSITION = /^(?:q|cau ?)?([1-9]\d{0,3})$/;

export interface PaperImportOptions {
  /** ISO time to stamp on the events; a paper sheet has none of its own. */
  answered_at?: string;
}

export interface PaperImportResult {
  events: AttemptEvent[];
  warnings: ParseWarning[];
}

const fold = (s: string) =>
  s.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/\s+/g, " ");

/** A UUID-shaped id that stays the same when the same sheet is imported again. */
function attemptId(examId: string, studentCode: string): string {
  const rng = createRng(JSON.stringify(["paper", examId, studentCode]));
  const hex = [0, 1, 2, 3].map(() => rng.nextUint32().toString(16).padStart(8, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20)}`;
}

export function importPaperAnswers(
  bytes: Uint8Array,
  answerKey: AnswerKey,
  variants: readonly ExamVariant[],
  options: PaperImportOptions = {},
): PaperImportResult {
  const { byCode } = resolveKey(answerKey, variants);
  const reject = (code: ParseWarning["code"], message: string): PaperImportResult => ({
    events: [],
    warnings: [{ code, severity: "error", locator: "file", message }],
  });

  if (bytes.byteLength > MAX_CSV_BYTES) return reject("FILE_TOO_LARGE", "File CSV lớn hơn 10 MB.");
  let text: string;
  try {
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
    const name = fold(title);
    const position = POSITION.exec(name)?.[1];
    const column = STUDENT.includes(name) ? "student" : VARIANT.includes(name) ? "variant" : position;
    if (column === undefined) {
      if (name) {
        warnings.push({
          code: "UNKNOWN_FORMAT",
          severity: "info",
          locator: "row 1",
          message: `Bỏ qua cột không nhận ra: “${title.slice(0, 80)}”.`,
        });
      }
    } else if (at.has(column)) return reject("UNKNOWN_FORMAT", `Cột “${column}” xuất hiện hai lần.`);
    else at.set(column, index);
  }
  const longest = Math.max(0, ...[...byCode.values()].map((v) => v.items.length));
  const needed = ["student", "variant", ...Array.from({ length: longest }, (_, i) => String(i + 1))];
  if (!needed.every((c) => at.has(c))) {
    return reject("UNKNOWN_FORMAT", `Dòng đầu phải có các cột: student_code, variant_code, 1 đến ${longest}.`);
  }
  const answerColumns = [...at].filter(([c]) => c !== "student" && c !== "variant");

  const broken = new Set(errors.map((e) => e.row));
  const events: AttemptEvent[] = [];
  const seen = new Set<string>();
  const answered_at = options.answered_at ?? "1970-01-01T00:00:00.000Z";

  for (let index = 1; index < data.length; index++) {
    const cells = data[index]!.map((c) => c.trim().normalize("NFC"));
    if (cells.every((c) => c === "") && !broken.has(index)) continue;

    const warn = (message: string) =>
      void warnings.push({ code: "BAD_ROW", severity: "warning", locator: `row ${index + 1}`, message });
    const cell = (column: string) => cells[at.get(column) ?? -1] ?? "";

    if (broken.has(index)) {
      warn("Dấu ngoặc kép trong dòng không hợp lệ; bỏ qua dòng.");
      continue;
    }
    if (cells.slice(header.length).some((c) => c !== "")) {
      warn("Dòng có nhiều ô hơn số cột; bỏ qua dòng.");
      continue;
    }
    const student_code = cell("student");
    if (student_code === "" || student_code.length > MAX_STUDENT_CODE) {
      warn(`Mã học sinh trống hoặc dài quá ${MAX_STUDENT_CODE} ký tự; bỏ qua dòng.`);
      continue;
    }
    const sheet = byCode.get(cell("variant"));
    if (!sheet) {
      warn("Mã đề không có trong đáp án; bỏ qua dòng.");
      continue;
    }
    const { variant, items } = sheet;
    if (answerColumns.some(([c]) => Number(c) > items.length && !["", "-"].includes(cell(c)))) {
      warn("Có câu trả lời vượt quá số câu của mã đề; kiểm tra lại mã đề. Bỏ qua dòng.");
      continue;
    }
    if (seen.has(student_code)) {
      warn("Mã học sinh đã có ở dòng trước; bỏ qua dòng này.");
      continue;
    }
    seen.add(student_code);

    const attempt_id = attemptId(answerKey.exam_id, student_code);
    for (const item of items) {
      const label = cell(String(item.position)).toUpperCase();
      let selected: string | null = null;
      if (label !== "" && label !== "-") {
        selected = (label.length === 1 ? item.option_order[LABELS.indexOf(label)] : undefined) ?? null;
        if (selected === null) warn(`Câu ${item.position}: đáp án không hợp lệ; tính là bỏ trống.`);
      }
      events.push({
        attempt_id,
        session_id: `paper-${answerKey.exam_id}`,
        student_code,
        variant_code: variant.variant_code,
        question_id: item.question_id,
        position: item.position,
        selected,
        time_spent_ms: null,
        answered_at,
      });
    }
  }

  if (events.length > 0) {
    warnings.push({
      code: "UNKNOWN_FORMAT",
      severity: "info",
      locator: "file",
      message: "Bài giấy: không có dữ liệu thời gian.",
    });
  }
  return { events, warnings };
}
