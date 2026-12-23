// These assertions are checked by `tsc --noEmit` (npm run typecheck); Vitest alone ignores types.
import { describe, expectTypeOf, it } from "vitest";
import type * as S from "./schema";

describe("schema types follow ADR 0002", () => {
  it("pins ids and literal unions", () => {
    expectTypeOf<S.QuestionId>().toEqualTypeOf<string>();
    expectTypeOf<S.OptionId>().toEqualTypeOf<string>();
    expectTypeOf<S.RichBlock["kind"]>().toEqualTypeOf<"text" | "ooxml">();
    expectTypeOf<S.Question["type"]>().toEqualTypeOf<"single" | "true_false" | "short">();
    expectTypeOf<S.ParseWarning["code"]>().toEqualTypeOf<
      | "BAD_ROW" | "MISSING_ANSWER" | "UNSUPPORTED_TYPE" | "UNREADABLE_MEDIA"
      | "FILE_TOO_LARGE" | "ZIP_BOMB" | "UNKNOWN_FORMAT"
    >();
    expectTypeOf<S.DuplicatePair["method"]>().toEqualTypeOf<"simhash">();
    expectTypeOf<S.DuplicatePair["decision"]>().toEqualTypeOf<"pending" | "keep_both" | "drop_a" | "drop_b">();
    expectTypeOf<S.NullReason>().toEqualTypeOf<"INSUFFICIENT_N" | "ZERO_VARIANCE" | "NO_TIMING">();
  });

  it("pins the field names of every record", () => {
    expectTypeOf<keyof S.RichBlock>().toEqualTypeOf<"kind" | "text" | "ooxml" | "media">();
    expectTypeOf<keyof S.Question>().toEqualTypeOf<
      | "id" | "type" | "stem" | "options" | "correct" | "keep_option_order" | "topic" | "tags"
      | "source" | "simhash" | "low_confidence_hash" | "has_media"
    >();
    expectTypeOf<keyof S.ParseWarning>().toEqualTypeOf<"code" | "locator" | "message">();
    expectTypeOf<keyof S.DuplicatePair>().toEqualTypeOf<
      "a" | "b" | "method" | "distance" | "low_confidence" | "decision"
    >();
    expectTypeOf<keyof S.SearchHit>().toEqualTypeOf<"question_id" | "score" | "matched_terms">();
    expectTypeOf<keyof S.MixConfig>().toEqualTypeOf<
      "variant_count" | "seed" | "question_ids" | "locked_tail" | "shuffle_options" | "balance_topics"
    >();
    expectTypeOf<keyof S.ExamVariant>().toEqualTypeOf<"variant_code" | "seed" | "items">();
    expectTypeOf<keyof S.ExamVariant["items"][number]>().toEqualTypeOf<"position" | "question_id" | "option_order">();
    expectTypeOf<keyof S.AnswerKey>().toEqualTypeOf<"exam_id" | "variants">();
    expectTypeOf<keyof S.AttemptEvent>().toEqualTypeOf<
      | "attempt_id" | "session_id" | "student_code" | "variant_code" | "question_id" | "position"
      | "selected" | "time_spent_ms" | "answered_at"
    >();
    expectTypeOf<keyof S.AttemptSnapshot>().toEqualTypeOf<"attempt_id" | "seq" | "submitted" | "events">();
    expectTypeOf<keyof S.AnalysisReport>().toEqualTypeOf<"items" | "attempts" | "warnings">();
  });

  it("pins nullable and nested fields", () => {
    expectTypeOf<S.AttemptEvent["selected"]>().toEqualTypeOf<string | null>();
    expectTypeOf<S.AttemptEvent["time_spent_ms"]>().toEqualTypeOf<number | null>();
    expectTypeOf<S.AnswerKey["variants"]>().toEqualTypeOf<Record<string, string[]>>();
    expectTypeOf<S.Question["source"]>().toEqualTypeOf<{ file: string; locator: string }>();
    expectTypeOf<S.Metric["value"]>().toEqualTypeOf<number | null>();
    expectTypeOf<S.Metric["reason_if_null"]>().toEqualTypeOf<S.NullReason | undefined>();
  });
});
