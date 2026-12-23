import type { AnswerKey, ExamVariant, OptionId, QuestionId } from "../schema";

const LABELS = "ABCDEF";

export interface VariantKey {
  variant: ExamVariant;
  /** Items in position order. */
  items: ExamVariant["items"];
}

/**
 * Turns the printed labels of `answerKey` into one correct option id per question. The key and the
 * variants are the teacher's own data, so a mismatch is an error rather than a warning.
 */
export function resolveKey(answerKey: AnswerKey, variants: readonly ExamVariant[]) {
  const correct = new Map<QuestionId, OptionId>();
  const byCode = new Map<string, VariantKey>();
  for (const [code, labels] of Object.entries(answerKey.variants)) {
    const variant = variants.find((v) => v.variant_code === code);
    if (!variant) throw new RangeError(`variant ${code} is in the answer key but not in variants`);
    const items = [...variant.items].sort((a, b) => a.position - b.position);
    if (items.length !== labels.length || items.some((item, i) => item.position !== i + 1)) {
      throw new RangeError(`variant ${code}: the answer key does not fit its questions`);
    }
    items.forEach((item, i) => {
      const label = labels[i]!;
      const id = label.length === 1 ? item.option_order[LABELS.indexOf(label)] : undefined;
      if (id === undefined) throw new RangeError(`variant ${code}, position ${i + 1}: unknown answer label`);
      if ((correct.get(item.question_id) ?? id) !== id) {
        throw new RangeError(`question ${item.question_id}: variants disagree on the correct option`);
      }
      correct.set(item.question_id, id);
    });
    byCode.set(code, { variant, items });
  }
  return { correct, byCode };
}
