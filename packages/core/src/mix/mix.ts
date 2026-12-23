// Deterministic exam mixing (ADR 0002 §2). Changing the algorithm changes every previously mixed exam.
import { createRng, type Rng } from "../rng";
import type { AnswerKey, ExamVariant, MixConfig, OptionId, Question, QuestionId } from "../schema";

const LABELS = "ABCDEF";
const FIRST_VARIANT_CODE = 101;
/** Keeps variant codes three digits long. */
const MAX_VARIANTS = 899;

export interface MixResult {
  variants: ExamVariant[];
  /**
   * For each position, the label *as printed in that variant* ("A" = first displayed option),
   * not the option id in the question bank; use `option_order` to map between the two.
   */
  answerKey: AnswerKey;
}

function shuffle<T>(items: readonly T[], rng: Rng): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = rng.nextInt(i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Item k of a topic with n items lands in [k/n, (k+1)/n) of the exam. */
function spreadByTopic(questions: readonly Question[], rng: Rng): Question[] {
  const topics = new Map<string, Question[]>();
  for (const question of questions) {
    const group = topics.get(question.topic);
    if (group) group.push(question);
    else topics.set(question.topic, [question]);
  }
  const placed: { at: number; question: Question }[] = [];
  for (const group of topics.values()) {
    const offset = rng.nextUint32() / 2 ** 32;
    shuffle(group, rng).forEach((question, k) => placed.push({ at: (k + offset) / group.length, question }));
  }
  placed.sort((a, b) => a.at - b.at || (a.question.id < b.question.id ? -1 : 1));
  return placed.map((p) => p.question);
}

function resolve(bank: readonly Question[], config: MixConfig): { free: Question[]; tail: Question[] } {
  const byId = new Map<QuestionId, Question>();
  const repeated = new Set<QuestionId>();
  for (const question of bank) {
    if (byId.has(question.id)) repeated.add(question.id);
    byId.set(question.id, question);
  }

  const lookup = (ids: readonly QuestionId[], field: string) => {
    if (new Set(ids).size !== ids.length) throw new RangeError(`${field} lists a question twice`);
    return ids.map((id) => {
      const question = byId.get(id);
      if (!question) throw new RangeError(`${field}: question ${id} is not in the bank`);
      if (repeated.has(id)) throw new RangeError(`the bank has more than one question with id ${id}`);
      if (question.type !== "single") throw new RangeError(`question ${id}: only "single" is supported`);
      const count = question.options.length;
      if (count < 2 || count > LABELS.length) throw new RangeError(`question ${id}: needs 2–6 options`);
      const [correct] = question.correct;
      if (question.correct.length !== 1 || !question.options.some((o) => o.id === correct)) {
        throw new RangeError(`question ${id}: needs exactly one correct option`);
      }
      return question;
    });
  };

  const tail = lookup(config.locked_tail, "locked_tail");
  const locked = new Set(config.locked_tail);
  const free = lookup(config.question_ids, "question_ids").filter((q) => !locked.has(q.id));
  if (free.length + tail.length === 0) throw new RangeError("the exam has no questions");
  return { free, tail };
}

export function mixExam(bank: readonly Question[], config: MixConfig): MixResult {
  const { variant_count, seed } = config;
  if (!Number.isInteger(variant_count) || variant_count < 1 || variant_count > MAX_VARIANTS) {
    throw new RangeError(`variant_count must be an integer from 1 to ${MAX_VARIANTS}`);
  }
  const { free, tail } = resolve(bank, config);

  const variants: ExamVariant[] = [];
  const answers: Record<string, OptionId[]> = {};
  for (let v = 0; v < variant_count; v++) {
    const code = String(FIRST_VARIANT_CODE + v);
    // One stream per variant: asking for more variants leaves the earlier ones unchanged.
    const rng = createRng(JSON.stringify([seed, code]));
    const body = config.balance_topics ? spreadByTopic(free, rng) : shuffle(free, rng);
    const key: OptionId[] = [];
    const items = [...body, ...tail].map((question, index) => {
      const original = question.options.map((o) => o.id);
      const option_order =
        config.shuffle_options && !question.keep_option_order ? shuffle(original, rng) : original;
      key.push(LABELS[option_order.indexOf(question.correct[0]!)]!);
      return { position: index + 1, question_id: question.id, option_order };
    });
    variants.push({ variant_code: code, seed, items });
    answers[code] = key;
  }

  const digest = createRng(JSON.stringify([variants, answers]));
  const exam_id = [digest.nextUint32(), digest.nextUint32()].map((n) => n.toString(16).padStart(8, "0")).join("");
  return { variants, answerKey: { exam_id, variants: answers } };
}
