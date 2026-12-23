import { describe, expect, it } from "vitest";
import { mixExam } from "../mix/mix";
import type { Level, Question } from "../schema";
import { drawByBlueprint } from "./blueprint";

function question(id: string, chapter?: string, level?: Level): Question {
  return {
    id,
    type: "single",
    stem: [{ kind: "text", text: id }],
    options: ["A", "B", "C", "D"].map((o) => ({ id: o, content: [{ kind: "text", text: o }] })),
    correct: ["A"],
    keep_option_order: false,
    topic: "",
    tags: [],
    source: { file: "t.csv", locator: id },
    simhash: "0".repeat(16),
    low_confidence_hash: false,
    has_media: false,
    has_ole_equation: false,
    ...(chapter ? { chapter } : {}),
    ...(level ? { level } : {}),
  };
}

const many = (prefix: string, n: number, chapter?: string, level?: Level) =>
  Array.from({ length: n }, (_, i) => question(`${prefix}${String(i).padStart(2, "0")}`, chapter, level));

const bank = [
  ...many("a", 10, "Chương 1", "nhan_biet"),
  ...many("b", 10, "Chương 1", "van_dung"),
  ...many("c", 10, "Chương 2", "thong_hieu"),
  ...many("d", 3),
];
const blueprint = [
  { chapter: "Chương 1", level: "nhan_biet" as const, count: 4 },
  { chapter: "Chương 2", level: "thong_hieu" as const, count: 3 },
  { count: 2 },
];
const drawn = (seed: string, source: Question[] = bank) => {
  const result = drawByBlueprint(source, blueprint, seed);
  if (!result.ok) throw new Error("unexpected shortfall");
  return result.question_ids;
};

describe("drawByBlueprint", () => {
  it("takes exactly the requested number from each cell, without repeats", () => {
    const ids = drawn("s1");
    expect(ids.map((id) => id[0]).join("")).toBe("aaaacccdd");
    expect(new Set(ids).size).toBe(9);
  });

  it("gives the same draw for the same seed, whatever the bank order", () => {
    expect(drawn("s1", [...bank].reverse())).toEqual(drawn("s1"));
    expect(drawn("s2")).not.toEqual(drawn("s1"));
  });

  it("reports every short cell and draws nothing", () => {
    const result = drawByBlueprint(bank, [
      { chapter: "Chương 1", level: "nhan_biet", count: 4 },
      { chapter: "Chương 2", level: "van_dung", count: 2 },
      { chapter: "Chương 1", level: "van_dung", count: 12 },
    ], "s");
    expect(result).toEqual({
      ok: false,
      shortfalls: [
        { chapter: "Chương 2", level: "van_dung", requested: 2, available: 0 },
        { chapter: "Chương 1", level: "van_dung", requested: 12, available: 10 },
      ],
    });
  });

  it("ignores question types that cannot be mixed", () => {
    const short: Question = { ...question("z", "Chương 9", "nhan_biet"), type: "short" };
    expect(drawByBlueprint([short], [{ chapter: "Chương 9", level: "nhan_biet", count: 1 }], "s").ok).toBe(false);
  });

  it.each([
    ["a negative count", [{ count: -1 }]],
    ["a fractional count", [{ count: 1.5 }]],
    ["a cell listed twice", [{ count: 1 }, { count: 1 }]],
    ["no question at all", [{ count: 0 }]],
  ])("rejects %s", (_name, cells) => {
    expect(() => drawByBlueprint(bank, cells, "s")).toThrow(RangeError);
  });

  it("feeds the existing mixer", () => {
    const question_ids = drawn("s1");
    const { variants } = mixExam(bank, {
      variant_count: 2,
      seed: "s1",
      question_ids,
      locked_tail: [],
      shuffle_options: true,
      balance_topics: false,
    });
    expect(variants[1]!.items.map((i) => i.question_id).sort()).toEqual([...question_ids].sort());
  });
});
