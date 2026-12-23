// Shared types from ADR 0002 §1. Changing them needs Ada's approval and matching web changes.

/** Stable: content hash at import + sequence number; unchanged when the topic is edited. */
export type QuestionId = string;
/** "A".."F", following the original order in the question bank. */
export type OptionId = string;

export interface RichBlock {
  kind: "text" | "ooxml";
  text: string;
  ooxml?: string;
  media?: string[];
}

export interface Question {
  id: QuestionId;
  /** MVP accepts "single" only. */
  type: "single" | "true_false" | "short";
  stem: RichBlock[];
  /** 2–6 options. */
  options: { id: OptionId; content: RichBlock[] }[];
  /** MVP: exactly one element. */
  correct: OptionId[];
  /** true: do not shuffle (dates, "all of the above"). */
  keep_option_order: boolean;
  topic: string;
  tags: string[];
  /** locator: "row 12" or "para 87". */
  source: { file: string; locator: string };
  /** 16 hex characters. */
  simhash: string;
  low_confidence_hash: boolean;
  has_media: boolean;
}

export interface ParseWarning {
  code:
    | "BAD_ROW"
    | "MISSING_ANSWER"
    | "UNSUPPORTED_TYPE"
    | "UNREADABLE_MEDIA"
    | "FILE_TOO_LARGE"
    | "ZIP_BOMB"
    | "UNKNOWN_FORMAT";
  locator: string;
  message: string;
}

export interface DuplicatePair {
  a: QuestionId;
  b: QuestionId;
  method: "simhash";
  distance: number;
  low_confidence: boolean;
  decision: "pending" | "keep_both" | "drop_a" | "drop_b";
}

export interface SearchHit {
  question_id: QuestionId;
  score: number;
  matched_terms: string[];
}

export interface MixConfig {
  variant_count: number;
  seed: string;
  question_ids: QuestionId[];
  /** Kept at the end of the exam, in exactly this order. */
  locked_tail: QuestionId[];
  shuffle_options: boolean;
  balance_topics: boolean;
}

export interface ExamVariant {
  variant_code: string;
  seed: string;
  items: { position: number; question_id: QuestionId; option_order: OptionId[] }[];
}

export interface AnswerKey {
  exam_id: string;
  /** Correct answers by position within each variant. */
  variants: Record<string, OptionId[]>;
}

export interface AttemptEvent {
  /** UUID v4 generated on the student's device. */
  attempt_id: string;
  session_id: string;
  student_code: string;
  variant_code: string;
  question_id: QuestionId;
  position: number;
  /** Original option id, not the displayed label. */
  selected: OptionId | null;
  /** null for paper exams. */
  time_spent_ms: number | null;
  /** ISO time from the student's device. */
  answered_at: string;
}

export interface AttemptSnapshot {
  attempt_id: string;
  seq: number;
  submitted: boolean;
  events: AttemptEvent[];
}

export type NullReason = "INSUFFICIENT_N" | "ZERO_VARIANCE" | "NO_TIMING";

/** Every analysis number has this shape; NaN is never returned. */
export interface Metric {
  value: number | null;
  reason_if_null?: NullReason;
}

/** ADR 0002 names these arrays but not their element types (to be defined with `analyze`, plan 3.1). */
export interface AnalysisReport {
  items: unknown[];
  attempts: unknown[];
  warnings: unknown[];
}
