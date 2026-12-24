// Scanned sheets go through the same door as the typed CSV (importPaperAnswers), so both give
// identical attempt ids and events.

import { importPaperAnswers, type PaperImportOptions, type PaperImportResult } from "../import/paper";
import type { AnswerKey, ExamVariant, ParseWarning } from "../schema";
import { ANSWER_LABELS } from "./layout";
import type { ConfirmedSheet, ScannedSheet } from "./types";

/** Undefined while anything on the sheet still needs the teacher. */
export function confirmedFromScan(sheet: ScannedSheet): ConfirmedSheet | undefined {
  const { studentCode, variantCode, answers, blocked } = sheet;
  if (blocked || studentCode.value === null || variantCode.value === null) return undefined;
  if (answers.some((a) => a.uncertain)) return undefined;
  return { studentCode: studentCode.value, variantCode: variantCode.value, answers: answers.map((a) => a.selected) };
}

const DIGITS = /^\d{1,64}$/;

/**
 * Sheets in scan order; a later scan of the same student replaces the earlier one.
 * Warning locators are "sheet N", counting from 1 in `sheets`.
 */
export function toAttemptEvents(
  sheets: readonly ConfirmedSheet[],
  answerKey: AnswerKey,
  variants: readonly ExamVariant[],
  options: PaperImportOptions = {},
): PaperImportResult {
  const lengths = new Map(variants.map((v) => [v.variant_code, v.items.length]));
  const longest = Math.max(0, ...lengths.values());
  const warnings: ParseWarning[] = [];
  const warn = (index: number, message: string) =>
    void warnings.push({ code: "BAD_ROW", severity: "warning", locator: `sheet ${index + 1}`, message });

  const latest = new Map<string, { index: number; row: string }>();
  sheets.forEach((sheet, index) => {
    const { studentCode, variantCode, answers } = sheet;
    const known = (a: unknown) => a === null || (ANSWER_LABELS as readonly unknown[]).includes(a);
    if (!DIGITS.test(studentCode) || !DIGITS.test(variantCode) || !answers.every(known)) {
      return warn(index, "Số báo danh, mã đề hoặc đáp án không hợp lệ; bỏ qua phiếu.");
    }
    if (answers.length < (lengths.get(variantCode) ?? 0)) {
      return warn(index, "Phiếu in ít câu hơn mã đề; kiểm tra lại mã đề. Bỏ qua phiếu.");
    }
    if (answers.slice(longest).some((a) => a !== null)) {
      return warn(index, "Có câu trả lời vượt quá số câu của mã đề; kiểm tra lại mã đề. Bỏ qua phiếu.");
    }
    if (latest.has(studentCode)) {
      warn(index, `Số báo danh ${studentCode} được chấm lại; dùng phiếu quét sau cùng.`);
      latest.delete(studentCode);
    }
    const cells = Array.from({ length: longest }, (_, i) => answers[i] ?? "");
    latest.set(studentCode, { index, row: [studentCode, variantCode, ...cells].join(",") });
  });

  const rows = [...latest.values()];
  const header = ["student_code", "variant_code", ...Array.from({ length: longest }, (_, i) => String(i + 1))];
  const csv = [header.join(","), ...rows.map((r) => r.row)].join("\n");
  // Everything in it was checked to be ASCII above.
  const parsed = importPaperAnswers(Uint8Array.from(csv, (c) => c.charCodeAt(0)), answerKey, variants, options);
  const relabelled = parsed.warnings.map((w) => {
    const row = /^row (\d+)$/.exec(w.locator)?.[1];
    return row ? { ...w, locator: `sheet ${rows[Number(row) - 2]!.index + 1}` } : w;
  });
  return { events: parsed.events, warnings: [...warnings, ...relabelled] };
}
