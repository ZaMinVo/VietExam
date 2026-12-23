import type { ExamVariant, Question, RichBlock } from "../schema";
import { encodeCsv } from "./csv";

const LABELS = ["A", "B", "C", "D", "E", "F"];
const plain = (blocks: readonly RichBlock[]) => blocks.map((b) => b.text).join("\n");

/** The student-facing exam: options in the variant's order, no answers. */
export function exportExam(variant: ExamVariant, bank: readonly Question[], format: "docx" | "csv"): Uint8Array {
  if (format !== "csv") throw new Error(`export format "${format}" is not supported yet (plan 1.5)`);
  const byId = new Map(bank.map((q) => [q.id, q]));

  const items = [...variant.items]
    .sort((a, b) => a.position - b.position)
    .map((item) => {
      const question = byId.get(item.question_id);
      if (!question) throw new RangeError(`question ${item.question_id} is not in the bank`);
      const options = item.option_order.map((id) => {
        const option = question.options.find((o) => o.id === id);
        if (!option) throw new RangeError(`question ${question.id} has no option ${id}`);
        return plain(option.content);
      });
      return { position: item.position, stem: plain(question.stem), options };
    });

  const width = Math.max(0, ...items.map((i) => i.options.length));
  return encodeCsv([
    ["variant_code", "position", "question", ...LABELS.slice(0, width)],
    ...items.map((i) => [
      variant.variant_code,
      String(i.position),
      i.stem,
      ...Array.from({ length: width }, (_, k) => i.options[k] ?? ""),
    ]),
  ]);
}
