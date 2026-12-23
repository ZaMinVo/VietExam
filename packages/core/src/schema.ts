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

/** Cognitive level of the 2018 curriculum: recognise, understand, apply. */
export type Level = "nhan_biet" | "thong_hieu" | "van_dung";

export interface Question {
  id: QuestionId;
  /** MVP accepts "single" only. */
  type: "single" | "true_false" | "short";
  stem: RichBlock[];
  /** 2–6 options. The MVP .docx importer accepts exactly 4 (otherwise OPTION_COUNT). */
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
  /** MathType / Equation OLE objects kept as opaque blocks. */
  has_ole_equation: boolean;
  /** Worked solution; does not affect scoring. */
  explanation?: RichBlock[];
  /** Question bank (subject) holding this copy; set by storage, absent right after import. */
  bank_id?: string;
  chapter?: string;
  level?: Level;
}

export interface ParseWarning {
  code:
    | "BAD_ROW"
    | "MISSING_ANSWER"
    | "UNSUPPORTED_TYPE"
    | "UNREADABLE_MEDIA"
    | "FILE_TOO_LARGE"
    | "ZIP_BOMB"
    | "UNKNOWN_FORMAT"
    // .docx codes (docs/research/docx-mau-de.md on branch docs/mvp-plan)
    /** Not exactly 4 options A–D. */
    | "OPTION_COUNT"
    /** Question number repeated or skipped. */
    | "NUMBERING_GAP"
    /** Word automatic numbering (w:numPr). */
    | "AUTO_NUMBERING"
    /** Part II/III, essay section, etc.: no more questions are accepted. */
    | "UNSUPPORTED_SECTION"
    /** Answer marked by something other than underline or the answer table. */
    | "UNSUPPORTED_ANSWER_MARK"
    /** Answer table names a missing question or contradicts the underline. */
    | "ANSWER_TABLE_MISMATCH"
    /** Floating image or textbox that cannot be tied to a question. */
    | "FLOATING_MEDIA"
    /** OLE object that is not an equation; informational. */
    | "OLE_OBJECT"
    /** Exam repeated in the answer section; the underlined copy was used. */
    | "DUPLICATE_EXAM_COPY"
    /** Several exam variants in one file; not supported yet. */
    | "MULTIPLE_VARIANTS";
  /** "error" rejects the whole file. */
  severity: "info" | "warning" | "error";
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

/** One cell of an exam matrix. An absent chapter or level matches only questions without one. */
export interface BlueprintCell {
  chapter?: string;
  level?: Level;
  count: number;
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

export interface ItemFlag {
  code: "LOW_P" | "NEGATIVE_RPB" | "DISTRACTOR_OVER_KEY";
  /** Vietnamese sentence shown to the teacher. Element types of AnalysisReport: ADR 0002, plan 3.1. */
  reason: string;
}

export interface ItemReport {
  question_id: string;
  /** Students who answered; blanks are in blank_count. */
  n: number;
  blank_count: number;
  correct_count: number;
  option_counts: Record<OptionId, number>;
  p: Metric;
  p_low: Metric;
  p_high: Metric;
  /** Item-rest point-biserial correlation. */
  r_pb: Metric;
  /** At least 8 right and 8 wrong. */
  stable: boolean;
  flags: ItemFlag[];
}

export interface ReviewReason {
  code: "LOW_HT" | "RAPID_ANSWERS";
  reason: string;
}

export interface AttemptReport {
  attempt_id: string;
  student_code: string;
  variant_code: string;
  score: number;
  answered: number;
  h_t: Metric;
  rapid_share: Metric;
  needs_review: boolean;
  reasons: ReviewReason[];
}

export interface AnalysisWarning {
  code: "ZERO_VARIANCE" | "UNKNOWN_QUESTION" | "UNKNOWN_VARIANT" | "DUPLICATE_ANSWER" | "INVALID_SELECTION";
  question_id?: string;
  attempt_id?: string;
  message: string;
}

export interface AnalysisReport {
  items: ItemReport[];
  attempts: AttemptReport[];
  warnings: AnalysisWarning[];
}
