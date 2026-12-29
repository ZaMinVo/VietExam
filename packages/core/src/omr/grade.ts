// Grading of templates 51–57 (openspec change add-thpt-answer-sheets). Every score is a whole number
// of hundredths of a point: 1000 is 10 points.

import { EXAM_TEMPLATES } from "./layout";
import type { AnswerLabel, ExamTemplate, TrueFalse } from "./types";

export interface ExamKey {
  part1: AnswerLabel[];
  /** Four statements per question. */
  part2: TrueFalse[][];
  part3: string[];
}

export interface ConfirmedExamSheet {
  studentCode: string;
  variantCode: string;
  part1: (AnswerLabel | null)[];
  part2: (TrueFalse | null)[][];
  part3: (string | null)[];
  essayPoints100: number | null;
}

export interface ExamScore {
  part1: number;
  part2: number;
  part3: number;
  essay: number;
  total: number;
}

const PART1_POINTS = 25;
/** By the number of statements right in one question. */
const PART2_LADDER = [0, 10, 25, 50, 100] as const;
const PART3_POINTS: Record<number, number> = { 51: 50, 52: 25, 54: 50, 57: 100 };
/** Template 56 has no other part, so its raw score out of 8 × 100 is put on the 10-point scale. */
const PART2_ONLY = 56;
const MAX_ESSAY = 300;

/** A decimal with a comma, without superfluous zeros; null when the text is not a number. */
export function normalizeShortAnswer(text: string): string | null {
  const found = /^(-?)(\d+)(?:,(\d+))?$/.exec(text);
  if (!found) return null;
  const whole = found[2]!.replace(/^0+(?=\d)/, "");
  const fraction = (found[3] ?? "").replace(/0+$/, "");
  const digits = fraction ? `${whole},${fraction}` : whole;
  return found[1] && digits !== "0" ? `-${digits}` : digits;
}

const listOf = (value: unknown, length: number, check: (item: unknown) => boolean): boolean =>
  Array.isArray(value) && value.length === length && value.every(check);
const isLabel = (v: unknown) => v === "A" || v === "B" || v === "C" || v === "D";
const isTrueFalse = (v: unknown) => v === "D" || v === "S";
const orBlank = (check: (v: unknown) => boolean) => (v: unknown) => v === null || check(v);
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

const templateOf = (templateId: number): ExamTemplate | undefined => EXAM_TEMPLATES.find((t) => t.id === templateId);

/** Whether this is a complete answer key for the template. Safe on untrusted input. */
export function isExamKey(templateId: number, value: unknown): value is ExamKey {
  const t = templateOf(templateId);
  if (!t || !isRecord(value)) return false;
  return (
    listOf(value.part1, t.part1, isLabel) &&
    listOf(value.part2, t.part2, (q) => listOf(q, 4, isTrueFalse)) &&
    listOf(value.part3, t.part3, (a) => typeof a === "string" && normalizeShortAnswer(a) !== null)
  );
}

/** Whether this has the template's shape; the codes are not checked here. Safe on untrusted input. */
export function isConfirmedExamSheet(templateId: number, value: unknown): value is ConfirmedExamSheet {
  const t = templateOf(templateId);
  if (!t || !isRecord(value)) return false;
  const essay = value.essayPoints100;
  return (
    typeof value.studentCode === "string" &&
    typeof value.variantCode === "string" &&
    listOf(value.part1, t.part1, orBlank(isLabel)) &&
    listOf(value.part2, t.part2, (q) => listOf(q, 4, orBlank(isTrueFalse))) &&
    listOf(value.part3, t.part3, orBlank((a) => typeof a === "string")) &&
    (essay === null ||
      (t.essay && typeof essay === "number" && essay >= 0 && essay <= MAX_ESSAY && essay % 25 === 0))
  );
}

export function gradeExamSheet(templateId: number, key: ExamKey, sheet: ConfirmedExamSheet): ExamScore {
  if (!isExamKey(templateId, key)) throw new RangeError(`answer key does not fit template ${templateId}`);
  if (!isConfirmedExamSheet(templateId, sheet)) throw new RangeError(`answers do not fit template ${templateId}`);

  const part1 = sheet.part1.filter((answer, i) => answer === key.part1[i]).length * PART1_POINTS;
  const raw2 = sheet.part2.reduce((sum, q, i) => sum + PART2_LADDER[q.filter((a, k) => a === key.part2[i]![k]).length]!, 0);
  // Half up, in whole numbers.
  const part2 = templateId === PART2_ONLY ? Math.floor((raw2 * 1000 + 400) / 800) : raw2;
  const right = sheet.part3.filter((a, i) => a !== null && normalizeShortAnswer(a) === normalizeShortAnswer(key.part3[i]!));
  const part3 = right.length * (PART3_POINTS[templateId] ?? 0);
  const essay = sheet.essayPoints100 ?? 0;
  return { part1, part2, part3, essay, total: part1 + part2 + part3 + essay };
}
