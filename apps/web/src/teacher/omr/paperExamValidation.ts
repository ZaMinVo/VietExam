import { normalizeShortAnswer, type ExamKey } from "@vietexam/core/omr/grade";
import { EXAM_TEMPLATES, examSheetLayout } from "@vietexam/core/omr/layout";
import type { AnswerLabel, ExamDoubtReason, ExamTemplate, TrueFalse } from "@vietexam/core/omr/types";

export const STATEMENT_LABELS = ["a", "b", "c", "d"] as const;

export interface ExamKeyDraft {
  part1: (AnswerLabel | null)[];
  part2: (TrueFalse | null)[][];
  part3: string[];
}

export function getExamTemplate(templateId: number): ExamTemplate | undefined {
  return EXAM_TEMPLATES.find((t) => t.id === templateId);
}

export function describeExamTemplate(t: ExamTemplate): string {
  const parts: string[] = [];
  if (t.part1 > 0) parts.push(`Phần I: ${t.part1}`);
  if (t.part2 > 0) parts.push(`Phần II: ${t.part2}`);
  if (t.part3 > 0) parts.push(`Phần III: ${t.part3}`);
  if (t.essay) parts.push("Có ô tự luận (0–3)");
  return parts.join(" · ");
}

export function createEmptyKeyDraft(templateId: number): ExamKeyDraft {
  const t = getExamTemplate(templateId);
  if (!t) return { part1: [], part2: [], part3: [] };
  return {
    part1: Array.from({ length: t.part1 }, () => null),
    part2: Array.from({ length: t.part2 }, () => [null, null, null, null]),
    part3: Array.from({ length: t.part3 }, () => ""),
  };
}

export function keyToDraft(key: ExamKey): ExamKeyDraft {
  return {
    part1: [...key.part1],
    part2: key.part2.map((q) => [...q]),
    part3: [...key.part3],
  };
}

/**
 * Kiểm tra chuỗi đã chuẩn hoá có xếp vừa 4 cột tô của phần III không.
 * Quy tắc khớp đúng bố cục: cột 1 có "-",0–9; cột 2–3 có ",",0–9; cột 4 chỉ có 0–9.
 * Các cột trống ở đầu/cuối được bỏ qua; không cho phép trống ở giữa.
 */
export function fitsInFourColumns(value: string, templateId: number): boolean {
  const normalized = normalizeShortAnswer(value.trim());
  if (normalized === null) return false;
  if (normalized.length === 0 || normalized.length > 4) return false;

  const layout = examSheetLayout(templateId);
  const columns = layout.part3[0]?.columns;
  const colChars: readonly string[][] =
    columns && columns.length === 4
      ? columns.map((c) => c.chars)
      : [
          ["-", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9"],
          [",", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9"],
          [",", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9"],
          ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"],
        ];

  const chars = [...normalized];
  for (let start = 0; start <= 4 - chars.length; start++) {
    let ok = true;
    for (let i = 0; i < chars.length; i++) {
      if (!colChars[start + i]!.includes(chars[i]!)) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  return false;
}

export function validateShortAnswer(raw: string, templateId: number): {
  ok: true;
  normalized: string;
} | {
  ok: false;
  reason: string;
} {
  const trimmed = raw.trim();
  if (!trimmed) return { ok: false, reason: "chưa nhập" };
  const normalized = normalizeShortAnswer(trimmed);
  if (normalized === null) {
    return { ok: false, reason: `"${trimmed}" không phải số hợp lệ (dùng dấu phẩy cho phần thập phân)` };
  }
  if (!fitsInFourColumns(normalized, templateId)) {
    return { ok: false, reason: `"${trimmed}" không vừa 4 cột tô trên phiếu (tối đa 4 ký tự, dấu '-' ở cột 1, dấu ',' ở cột 2–3)` };
  }
  return { ok: true, normalized };
}

export function validateExamKeyDraft(
  templateId: number,
  draft: ExamKeyDraft,
): { ok: true; key: ExamKey } | { ok: false; errors: string[] } {
  const t = getExamTemplate(templateId);
  if (!t) return { ok: false, errors: [`Mã mẫu ${templateId} không hợp lệ`] };

  const errors: string[] = [];
  const part1: AnswerLabel[] = [];
  for (let i = 0; i < t.part1; i++) {
    const val = draft.part1[i];
    if (!val) errors.push(`Phần I câu ${i + 1}`);
    else part1.push(val);
  }

  const part2: TrueFalse[][] = [];
  for (let i = 0; i < t.part2; i++) {
    const row = draft.part2[i] ?? [];
    const filled: TrueFalse[] = [];
    for (let k = 0; k < 4; k++) {
      const val = row[k];
      if (!val) errors.push(`Phần II câu ${i + 1} ý ${STATEMENT_LABELS[k]}`);
      else filled.push(val);
    }
    part2.push(filled);
  }

  const part3: string[] = [];
  for (let i = 0; i < t.part3; i++) {
    const check = validateShortAnswer(draft.part3[i] ?? "", templateId);
    if (!check.ok) errors.push(`Phần III câu ${i + 1} (${check.reason})`);
    else part3.push(check.normalized);
  }

  if (errors.length > 0) return { ok: false, errors };
  return { ok: true, key: { part1, part2, part3 } };
}

export function formatPoints100(points100: number): string {
  return String(points100 / 100);
}

export function examDoubtReasonLabel(reason?: ExamDoubtReason): string {
  switch (reason) {
    case "multiple":
      return "Tô nhiều hơn một ô";
    case "faint":
      return "Tô mờ / chưa tô đủ";
    case "erased":
      return "Tẩy còn vết hoặc có vết lạ quanh ô";
    case "unaligned":
      return "Lệch hoặc dấu tô không đều";
    case "missing":
      return "Bỏ trống";
    case "format":
      return "Định dạng không hợp lệ";
    default:
      return "Cần kiểm tra lại";
  }
}
