import { describe, expect, it } from "vitest";
import type { MixConfig, Question } from "../schema";
import { mixExam } from "./mix";

function q(id: string, over: Partial<Question> = {}): Question {
  return {
    id,
    type: "single",
    stem: [{ kind: "text", text: `Câu ${id}` }],
    options: ["A", "B", "C", "D"].map((o) => ({ id: o, content: [{ kind: "text", text: `${id}-${o}` }] })),
    correct: ["B"],
    keep_option_order: false,
    topic: "t",
    tags: [],
    source: { file: "f.csv", locator: "row 2" },
    simhash: "0000000000000000",
    low_confidence_hash: true,
    has_media: false,
    has_ole_equation: false,
    ...over,
  };
}

const ids = Array.from({ length: 12 }, (_, i) => `q${String(i).padStart(2, "0")}`);
const bank = ids.map((id) => q(id));
const config: MixConfig = {
  variant_count: 4,
  seed: "đề giữa kỳ",
  question_ids: ids,
  locked_tail: [],
  shuffle_options: true,
  balance_topics: false,
};
const order = (r: ReturnType<typeof mixExam>, v = 0) => r.variants[v]!.items.map((i) => i.question_id);

describe("mixExam", () => {
  it("returns byte-identical output for the same input", () => {
    expect(JSON.stringify(mixExam(bank, config))).toBe(JSON.stringify(mixExam(bank, config)));
  });

  it("does not depend on the order of the bank", () => {
    expect(mixExam([...bank].reverse(), config)).toEqual(mixExam(bank, config));
  });

  it("changes with the seed and between variants, keeping every question once", () => {
    const a = mixExam(bank, config);
    expect(order(mixExam(bank, { ...config, seed: "khác" }))).not.toEqual(order(a));
    expect(order(a, 1)).not.toEqual(order(a, 0));
    expect([...order(a)].sort()).toEqual(ids);
    expect(a.variants.map((v) => v.variant_code)).toEqual(["101", "102", "103", "104"]);
    expect(a.variants[0]!.items.map((i) => i.position)).toEqual(ids.map((_, i) => i + 1));
  });

  it("keeps a variant unchanged when more variants are requested", () => {
    expect(mixExam(bank, { ...config, variant_count: 2 }).variants[1]).toEqual(mixExam(bank, config).variants[1]);
  });

  it("puts the locked group last, in the given order", () => {
    const locked_tail = ["q07", "q02", "q05"];
    const r = mixExam(bank, { ...config, locked_tail });
    r.variants.forEach((_, v) => {
      expect(order(r, v).slice(-3)).toEqual(locked_tail);
      expect(order(r, v)).toHaveLength(12);
    });
  });

  it("also places locked questions that are not listed in question_ids", () => {
    const r = mixExam(bank, { ...config, question_ids: ["q00", "q01"], locked_tail: ["q09"] });
    expect(order(r)).toHaveLength(3);
    expect(order(r)[2]).toBe("q09");
  });

  it("does not shuffle options of keep_option_order questions or when shuffling is off", () => {
    const fixed = bank.map((x) => ({ ...x, keep_option_order: x.id === "q03" }));
    for (const v of mixExam(fixed, config).variants) {
      expect(v.items.find((i) => i.question_id === "q03")!.option_order).toEqual(["A", "B", "C", "D"]);
    }
    for (const v of mixExam(bank, { ...config, shuffle_options: false }).variants) {
      for (const i of v.items) expect(i.option_order).toEqual(["A", "B", "C", "D"]);
    }
  });

  it("answer key holds the displayed label that follows the correct option", () => {
    const r = mixExam(bank, config);
    let moved = 0;
    for (const v of r.variants) {
      v.items.forEach((item, i) => {
        const label = r.answerKey.variants[v.variant_code]![i]!;
        expect(item.option_order["ABCD".indexOf(label)]).toBe("B");
        if (label !== "B") moved++;
      });
    }
    expect(moved).toBeGreaterThan(0);
  });

  it("derives exam_id from the result", () => {
    const id = mixExam(bank, config).answerKey.exam_id;
    expect(id).toMatch(/^[0-9a-f]{16}$/);
    expect(mixExam(bank, { ...config, seed: "khác" }).answerKey.exam_id).not.toBe(id);
  });

  it("spreads topics evenly when balance_topics is on", () => {
    const mixed = ids.map((id, i) => q(id, { topic: ["Đại số", "Hình học", "Xác suất"][Math.floor(i / 4)]! }));
    const r = mixExam(mixed, { ...config, balance_topics: true });
    for (const v of r.variants) {
      const topics = v.items.map((i) => mixed.find((x) => x.id === i.question_id)!.topic);
      for (let i = 0; i < 12; i += 3) expect(new Set(topics.slice(i, i + 3)).size).toBe(3);
    }
  });

  it.each([
    ["variant_count 0", { variant_count: 0 }, bank],
    ["variant_count too large", { variant_count: 1000 }, bank],
    ["unknown question", { question_ids: ["nope"] }, bank],
    ["repeated question", { question_ids: ["q00", "q00"] }, bank],
    ["repeated locked question", { locked_tail: ["q00", "q00"] }, bank],
    ["empty exam", { question_ids: [] }, bank],
    ["duplicate id in bank", {}, [...bank, q("q00")]],
    ["non-single question", {}, [q("q00", { type: "short" }), ...bank.slice(1)]],
    ["correct option missing", {}, [q("q00", { correct: ["E"] }), ...bank.slice(1)]],
    ["two correct options", {}, [q("q00", { correct: ["A", "B"] }), ...bank.slice(1)]],
  ])("rejects %s", (_, over, from) => {
    expect(() => mixExam(from, { ...config, ...over })).toThrow(RangeError);
  });
});
