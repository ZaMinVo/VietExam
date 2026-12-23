/// <reference types="vite/client" />
// Plan 1.2: runs the labelled pairs (fixtures/dedup) through findDuplicates.
import { describe, expect, it } from "vitest";
import { findDuplicates } from "../src/dedup/simhash";
import type { Question } from "../src/schema";

interface Item {
  stem: string;
  options: string[];
  correct: string;
}
interface FixtureFile {
  category: string;
  pairs: { id: string; label: "duplicate" | "not_duplicate"; a: Item; b: Item }[];
}

const files = Object.values(
  import.meta.glob<FixtureFile>("../../../fixtures/dedup/*.json", { eager: true, import: "default" }),
);

const block = (text: string) => [{ kind: "text" as const, text }];
const question = (id: string, item: Item): Question => ({
  id,
  type: "single",
  stem: block(item.stem),
  options: item.options.map((o, i) => ({ id: "ABCD"[i]!, content: block(o) })),
  correct: [item.correct],
  keep_option_order: false,
  topic: "",
  tags: [],
  source: { file: "fixtures", locator: id },
  simhash: "",
  low_confidence_hash: false,
  has_media: false,
  has_ole_equation: false,
});

const results = files.flatMap((file) =>
  file.pairs.map((p) => ({
    id: p.id,
    category: file.category,
    duplicate: p.label === "duplicate",
    // Infinity: never reported, because the numbers or math symbols differ.
    distance: findDuplicates([question("a", p.a), question("b", p.b)], { maxHamming: 64 })[0]?.distance ?? Infinity,
  })),
);

describe("findDuplicates on fixtures/dedup", () => {
  it.each(["exact", "punct-whitespace", "unicode-nfc-nfd", "option-order"])(
    "finds every %s pair at the default threshold",
    (category) => {
      const group = results.filter((r) => r.category === category);
      expect(group.length).toBeGreaterThan(0);
      expect(group.filter((r) => r.distance > 3).map((r) => `${r.id}:${r.distance}`)).toEqual([]);
    },
  );

  it("prints precision and recall (no pass mark; ADR 0003 picks the threshold)", () => {
    const total = results.filter((r) => r.duplicate).length;
    const lines = [3, 4, 5, 6].map((t) => {
      const flagged = results.filter((r) => r.distance <= t);
      const tp = flagged.filter((r) => r.duplicate).length;
      return `threshold ${t}: precision ${(tp / flagged.length).toFixed(3)} (${tp}/${flagged.length}), recall ${(tp / total).toFixed(3)} (${tp}/${total})`;
    });
    for (const category of files.map((f) => f.category)) {
      const group = results.filter((r) => r.category === category);
      const hit = [3, 4, 5, 6].map((t) => group.filter((r) => r.distance <= t).length);
      lines.push(`${category}: flagged at 3/4/5/6 = ${hit.join("/")} of ${group.length}`);
    }
    console.log(lines.join("\n"));
    expect(results.length).toBeGreaterThanOrEqual(200);
  });
});
