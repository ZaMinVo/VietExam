// A paper-only exam: answer keys and confirmed results, without questions in a bank.
import { isConfirmedExamSheet, isExamKey, type ConfirmedExamSheet, type ExamKey } from "@vietexam/core/omr/grade";
import { EXAM_TEMPLATE_IDS } from "@vietexam/core/omr/layout";

export interface PaperExam {
  id: string;
  title: string;
  templateId: number;
  /** ISO 8601, as is `scannedAt`. */
  createdAt: string;
  keys: { variantCode: string; key: ExamKey }[];
  results: (ConfirmedExamSheet & { scannedAt: string })[];
}

/** Meta row `<bankId>/paperExams`. */
export const PAPER_EXAMS = "paperExams";
export const paperExamsKey = (bankId: string) => `${bankId}/${PAPER_EXAMS}`;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const code = (v: unknown, length: number) => typeof v === "string" && v.length === length && /^\d+$/.test(v);

/**
 * The one check for what is stored and what a backup file may hold, so that nothing can be saved
 * which would later make the teacher's own backup unreadable.
 */
export function isPaperExam(value: unknown): value is PaperExam {
  if (!isRecord(value) || !Array.isArray(value.keys) || !Array.isArray(value.results)) return false;
  const { id, title, templateId, createdAt } = value;
  if (typeof id !== "string" || !id || typeof title !== "string" || typeof createdAt !== "string") return false;
  if (typeof templateId !== "number") return false;
  const keys = value.keys as unknown[];
  const keysFit = keys.every((k) => isRecord(k) && code(k.variantCode, 3) && isExamKey(templateId, k.key));
  if (!keysFit || new Set(keys.map((k) => (k as { variantCode: string }).variantCode)).size !== keys.length) return false;
  // An exam without keys or results must still name a real template.
  if (!EXAM_TEMPLATE_IDS.includes(templateId)) return false;
  return (value.results as unknown[]).every(
    (r) =>
      isRecord(r) &&
      typeof r.scannedAt === "string" &&
      code(r.studentCode, 6) &&
      code(r.variantCode, 3) &&
      isConfirmedExamSheet(templateId, r),
  );
}
