// Item analysis for one exam, per ADR 0002 section 4. Deterministic and pure: the same input gives
// the same report. A student is one attempt; a question the student did not answer scores as wrong.
import type {
  AnalysisReport,
  AnalysisWarning,
  AnswerKey,
  AttemptEvent,
  AttemptReport,
  ExamVariant,
  ItemFlag,
  ItemReport,
  Metric,
  NullReason,
  OptionId,
  Question,
  ReviewReason,
} from "../schema";
import { resolveKey, type VariantKey } from "./key";

export interface AnalyzeOptions {
  /**
   * The mixed variants behind `answerKey`, used to turn its printed labels into option ids.
   * Required when the key has more than one variant code; without it the bank's `correct` is used.
   */
  variants?: readonly ExamVariant[];
  /** Fewer students than this: counts only, no flags. */
  minStudents?: number;
  /** H^T below this marks an attempt for review. */
  htThreshold?: number;
  minItemsForHt?: number;
  /** An answer is rapid when its time is below this share of the question's mean time. */
  rapidTimeRatio?: number;
  /** Share of rapid answers that marks an attempt for review. */
  rapidShare?: number;
  /** An item is hard enough to flag when p < lowPFactor / number of options. */
  lowPFactor?: number;
}

const DEFAULTS: Required<Omit<AnalyzeOptions, "variants">> = {
  minStudents: 20,
  // Only patterns that run against the class. A higher cut-off such as 0.22 marked a third of a
  // simulated class of 36; calibrate on real classes (ADR 0004).
  htThreshold: 0,
  minItemsForHt: 10,
  rapidTimeRatio: 0.1,
  rapidShare: 0.3,
  lowPFactor: 1.25,
};

const Z95 = 1.959964;

interface Answer {
  selected: OptionId | null;
  ms: number | null;
}

interface Attempt {
  attempt_id: string;
  student_code: string;
  variant_code: string;
  answers: Map<string, Answer>;
}

const value = (v: number): Metric => ({ value: v });
const none = (reason_if_null: NullReason): Metric => ({ value: null, reason_if_null });
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);

function wilson(right: number, n: number): [number, number] {
  const p = right / n;
  const z2 = Z95 * Z95;
  const centre = p + z2 / (2 * n);
  const half = Z95 * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n));
  return [(centre - half) / (1 + z2 / n), (centre + half) / (1 + z2 / n)];
}

/** Pearson correlation, or null when either side does not vary. */
function correlation(x: number[], y: number[]): number | null {
  const mx = sum(x) / x.length;
  const my = sum(y) / y.length;
  let xy = 0;
  let xx = 0;
  let yy = 0;
  for (let i = 0; i < x.length; i++) {
    const dx = x[i]! - mx;
    const dy = y[i]! - my;
    xy += dx * dy;
    xx += dx * dx;
    yy += dy * dy;
  }
  return xx === 0 || yy === 0 ? null : xy / Math.sqrt(xx * yy);
}

/** Sijtsma's H^T: each student's answer pattern against every other student's. */
function personFit(scores: number[][]): (number | null)[] {
  const items = scores[0]?.length ?? 0;
  const beta = scores.map((row) => sum(row) / items);
  return scores.map((row, i) => {
    let observed = 0;
    let maximum = 0;
    for (let j = 0; j < scores.length; j++) {
      if (j === i) continue;
      const both = sum(row.map((x, q) => x * scores[j]![q]!)) / items;
      const chance = beta[i]! * beta[j]!;
      observed += both - chance;
      maximum += Math.min(beta[i]!, beta[j]!) - chance;
    }
    // All right, all wrong, or everyone else is: the pattern carries no information.
    return maximum < 1e-12 ? null : observed / maximum;
  });
}

/** Events come from students' devices: keep what is well formed and report the rest. */
function collect(
  events: readonly AttemptEvent[],
  answerKey: AnswerKey,
  questions: ReadonlyMap<string, Question>,
  sheets: ReadonlyMap<string, VariantKey> | undefined,
  warnings: AnalysisWarning[],
): Attempt[] {
  const attempts = new Map<string, Attempt>();
  for (const event of events) {
    const { attempt_id, question_id, variant_code } = event;
    const question = questions.get(question_id);
    const warn = (code: AnalysisWarning["code"], message: string) =>
      warnings.push({ code, attempt_id, question_id, message });

    if (!question) {
      warn("UNKNOWN_QUESTION", "Câu hỏi không có trong ngân hàng đề; bỏ qua câu trả lời.");
      continue;
    }
    if (!Object.hasOwn(answerKey.variants, variant_code)) {
      warn("UNKNOWN_VARIANT", "Mã đề không có trong đáp án; bỏ qua câu trả lời.");
      continue;
    }
    if (sheets && !sheets.get(variant_code)!.items.some((item) => item.question_id === question_id)) {
      warn("UNKNOWN_QUESTION", "Câu hỏi không có trong mã đề này; bỏ qua câu trả lời.");
      continue;
    }
    let attempt = attempts.get(attempt_id);
    if (!attempt) {
      attempt = { attempt_id, student_code: event.student_code, variant_code, answers: new Map() };
      attempts.set(attempt_id, attempt);
    }
    if (attempt.answers.has(question_id)) {
      warn("DUPLICATE_ANSWER", "Một câu được trả lời nhiều lần; lấy lần sau cùng.");
    }
    let selected = event.selected;
    if (selected !== null && !question.options.some((o) => o.id === selected)) {
      warn("INVALID_SELECTION", "Lựa chọn không thuộc câu hỏi; tính là bỏ trống.");
      selected = null;
    }
    const ms = event.time_spent_ms;
    attempt.answers.set(question_id, {
      selected,
      ms: typeof ms === "number" && Number.isFinite(ms) && ms >= 0 ? ms : null,
    });
  }
  return [...attempts.values()].sort((a, b) => compare(a.attempt_id, b.attempt_id));
}

export function analyze(
  events: readonly AttemptEvent[],
  answerKey: AnswerKey,
  bank: readonly Question[],
  opts: AnalyzeOptions = {},
): AnalysisReport {
  const o = { ...DEFAULTS, ...opts };
  const warnings: AnalysisWarning[] = [];
  const questions = new Map(bank.map((q) => [q.id, q]));
  const resolved = o.variants ? resolveKey(answerKey, o.variants) : undefined;
  if (!resolved && Object.keys(answerKey.variants).length > 1) {
    throw new RangeError("analyze needs `variants` when the answer key has more than one variant");
  }
  const attempts = collect(events, answerKey, questions, resolved?.byCode, warnings);
  // Every question collected is on a variant, so it has a resolved key.
  const keyOf = (id: string): OptionId => (resolved ? resolved.correct.get(id)! : questions.get(id)!.correct[0]!);
  const ids = [...new Set(attempts.flatMap((a) => [...a.answers.keys()]))].sort(compare);

  // scores[student][question] is 1 for the recorded key, otherwise 0.
  const scores = attempts.map((a) =>
    ids.map((id) => (a.answers.get(id)?.selected === keyOf(id) ? 1 : 0)),
  );
  const totals = scores.map(sum);

  const items = ids.map((question_id, i): ItemReport => {
    const question = questions.get(question_id)!;
    const key = keyOf(question_id);
    const counts = new Map<OptionId, number>(question.options.map((option) => [option.id, 0]));
    for (const attempt of attempts) {
      const selected = attempt.answers.get(question_id)?.selected;
      if (selected) counts.set(selected, counts.get(selected)! + 1);
    }
    const n = sum([...counts.values()]);
    const correct = counts.get(key) ?? 0;
    const report: ItemReport = {
      question_id,
      n,
      blank_count: attempts.length - n,
      correct_count: correct,
      option_counts: Object.fromEntries(counts),
      p: none("INSUFFICIENT_N"),
      p_low: none("INSUFFICIENT_N"),
      p_high: none("INSUFFICIENT_N"),
      r_pb: none("INSUFFICIENT_N"),
      stable: false,
      flags: [],
    };
    if (n < o.minStudents) return report;

    const column = scores.map((row) => row[i]!);
    const p = correct / attempts.length;
    const [low, high] = wilson(correct, attempts.length);
    const r = correlation(column, totals.map((total, s) => total - column[s]!));
    report.p = value(p);
    report.p_low = value(low);
    report.p_high = value(high);
    report.r_pb = r === null ? none("ZERO_VARIANCE") : value(r);
    report.stable = correct >= 8 && attempts.length - correct >= 8;
    if (correct === 0 || correct === attempts.length) {
      warnings.push({
        code: "ZERO_VARIANCE",
        question_id,
        message: "Mọi học sinh cùng đúng hoặc cùng sai; không tính được độ phân biệt.",
      });
    }

    const flags: ItemFlag[] = report.flags;
    if (p < o.lowPFactor / question.options.length) {
      flags.push({ code: "LOW_P", reason: `Tỉ lệ đúng ${Math.round(p * 100)}%, gần mức chọn ngẫu nhiên.` });
    }
    if (r !== null && r < 0) {
      flags.push({
        code: "NEGATIVE_RPB",
        reason: "Học sinh làm tốt các câu còn lại lại sai câu này nhiều hơn.",
      });
    }
    const over = question.options.filter((option) => option.id !== key && counts.get(option.id)! > correct);
    if (over.length > 0) {
      flags.push({
        code: "DISTRACTOR_OVER_KEY",
        reason: `Phương án ${over.map((option) => option.id).join(", ")} được chọn nhiều hơn đáp án ${key} (ký hiệu theo ngân hàng đề); nên kiểm tra đáp án.`,
      });
    }
    return report;
  });

  const enoughStudents = attempts.length >= o.minStudents;
  const htReady = enoughStudents && ids.length >= o.minItemsForHt;
  const fit = htReady ? personFit(scores) : [];

  const meanMs = ids.map((id) => {
    const times = attempts.flatMap((a) => a.answers.get(id)?.ms ?? []);
    return times.length > 0 ? sum(times) / times.length : null;
  });

  const attemptReports = attempts.map((attempt, s): AttemptReport => {
    let h_t = none("INSUFFICIENT_N");
    if (htReady) h_t = fit[s] === null ? none("ZERO_VARIANCE") : value(fit[s]!);

    let rapid = 0;
    let timed = 0;
    ids.forEach((id, i) => {
      const ms = attempt.answers.get(id)?.ms;
      if (ms === null || ms === undefined) return;
      timed++;
      if (ms < o.rapidTimeRatio * meanMs[i]!) rapid++;
    });
    const rapid_share = timed === 0 ? none("NO_TIMING") : value(rapid / ids.length);

    const reasons: ReviewReason[] = [];
    if (h_t.value !== null && h_t.value < o.htThreshold) {
      reasons.push({
        code: "LOW_HT",
        reason: "Kiểu đúng sai khác nhiều so với cả lớp (đúng câu khó, sai câu dễ).",
      });
    }
    if (enoughStudents && rapid_share.value !== null && rapid_share.value >= o.rapidShare) {
      reasons.push({
        code: "RAPID_ANSWERS",
        reason: `${rapid}/${ids.length} câu được trả lời rất nhanh so với thời gian trung bình.`,
      });
    }
    return {
      attempt_id: attempt.attempt_id,
      student_code: attempt.student_code,
      variant_code: attempt.variant_code,
      score: totals[s]!,
      answered: [...attempt.answers.values()].filter((a) => a.selected !== null).length,
      h_t,
      rapid_share,
      needs_review: reasons.length > 0,
      reasons,
    };
  });

  warnings.sort((a, b) =>
    compare(
      `${a.code} ${a.question_id ?? ""} ${a.attempt_id ?? ""}`,
      `${b.code} ${b.question_id ?? ""} ${b.attempt_id ?? ""}`,
    ),
  );
  return { items, attempts: attemptReports, warnings };
}
