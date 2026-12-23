import type { ExamVariant, Question, RichBlock } from "../schema";
import { encodeCsv } from "./csv";
import { writeExamDocx } from "./docx";

const LABELS = ["A", "B", "C", "D", "E", "F"];
const plain = (blocks: readonly RichBlock[]) => blocks.map((b) => b.text).join("\n");

/**
 * The student-facing exam: options in the variant's order, no answers.
 * `media` is what `importDocx` returned; it is needed for "docx" when questions hold pictures or formulas.
 */
export function exportExam(
  variant: ExamVariant,
  bank: readonly Question[],
  format: "docx" | "csv",
  { media = {} }: { media?: Readonly<Record<string, Uint8Array>> } = {},
): Uint8Array {
  if (format !== "csv" && format !== "docx") throw new Error(`export format "${String(format)}" is not supported`);
  const byId = new Map(bank.map((q) => [q.id, q]));

  const items = [...variant.items]
    .sort((a, b) => a.position - b.position)
    .map((item) => {
      const question = byId.get(item.question_id);
      if (!question) throw new RangeError(`question ${item.question_id} is not in the bank`);
      const options = item.option_order.map((id) => {
        const option = question.options.find((o) => o.id === id);
        if (!option) throw new RangeError(`question ${question.id} has no option ${id}`);
        return option.content;
      });
      return { position: item.position, question, options };
    });
  if (format === "docx") return writeExamDocx(variant.variant_code, items, media);

  const width = Math.max(0, ...items.map((i) => i.options.length));
  return encodeCsv([
    ["variant_code", "position", "question", ...LABELS.slice(0, width)],
    ...items.map((i) => [
      variant.variant_code,
      String(i.position),
      plain(i.question.stem),
      ...Array.from({ length: width }, (_, k) => plain(i.options[k] ?? [])),
    ]),
  ]);
}
