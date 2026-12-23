import { describe, expect, it } from "vitest";
import type { Question } from "../schema";
import { buildIndex, search } from "./bm25";

const block = (text: string) => [{ kind: "text" as const, text }];

function q(id: string, stem: string, topic = "", options = ["một", "hai"], tags: string[] = []): Question {
  return {
    id,
    type: "single",
    stem: block(stem),
    options: options.map((o, i) => ({ id: "ABCD"[i]!, content: block(o) })),
    correct: ["A"],
    keep_option_order: false,
    topic,
    tags,
    source: { file: "t.csv", locator: "row 2" },
    simhash: "0000000000000000",
    low_confidence_hash: true,
    has_media: false,
    has_ole_equation: false,
  };
}

const index = buildIndex([
  q("q3", "Con lắc đơn dao động điều hòa", "Dao động"),
  q("q1", "Con lắc lò xo dao động, chu kỳ con lắc là bao nhiêu", "Dao động"),
  q("q2", "Sóng âm truyền trong không khí", "Sóng"),
  q("q4", "Dòng điện xoay chiều", "Điện", ["tụ điện", "cuộn cảm"], ["mạch RLC"]),
  q("q5", "Con lắc đơn dao động điều hòa", "Dao động"),
]);
const ids = (query: string, options?: { topic?: string }) => search(index, query, options).map((h) => h.question_id);

describe("search", () => {
  it("ranks by relevance and breaks ties by question_id", () => {
    expect(ids("con lắc")).toEqual(["q1", "q3", "q5"]);
    const [first, second, third] = search(index, "con lắc");
    expect(first!.score).toBeGreaterThan(second!.score);
    expect(second!.score).toBe(third!.score);
  });

  it("reports matched query terms, ignoring case, punctuation and NFD input", () => {
    const [hit] = search(index, "  SÓNG, âm? xyz".normalize("NFD"));
    expect(hit).toMatchObject({ question_id: "q2", matched_terms: ["sóng", "âm"] });
  });

  it("keeps Vietnamese accents significant", () => {
    expect(ids("song")).toEqual([]);
  });

  it("searches options and tags", () => {
    expect(ids("cuộn cảm")).toEqual(["q4"]);
    expect(ids("RLC")).toEqual(["q4"]);
  });

  it("filters by topic, ignoring case", () => {
    expect(ids("dao động", { topic: "sóng" })).toEqual([]);
    expect(ids("con lắc", { topic: "DAO ĐỘNG" })).toEqual(["q1", "q3", "q5"]);
  });

  it("lists a whole topic for an empty query, and nothing without a topic", () => {
    expect(search(index, "", { topic: "Dao động" })).toEqual(
      ["q1", "q3", "q5"].map((question_id) => ({ question_id, score: 0, matched_terms: [] })),
    );
    expect(ids("  ?! ")).toEqual([]);
  });

  it("treats prototype names as ordinary words", () => {
    expect(ids("constructor __proto__")).toEqual([]);
  });

  it("searches 5,000 questions in under 100 ms", () => {
    const big = buildIndex(
      Array.from({ length: 5000 }, (_, i) => q(`id${i}`, `Câu số ${i} hỏi về con lắc dao động điều hòa loại ${i % 37}`)),
    );
    const start = Date.now();
    const hits = search(big, "câu hỏi con lắc dao động điều hòa loại 5");
    expect(Date.now() - start).toBeLessThan(100);
    expect(hits).toHaveLength(5000);
  });
});
