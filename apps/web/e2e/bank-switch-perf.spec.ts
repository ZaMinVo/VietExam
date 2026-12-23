// Plan "kho theo môn" §6: 1,000 questions in 5 banks, switching subject within 300 ms.
// Times the real teacher storage.ts on Chromium's IndexedDB, bundled into a blank page of the app's origin.
import { expect, test } from "@playwright/test";
import { build } from "vite";

const LIMIT_MS = 300;

test("switching between banks of a 1,000-question library stays within 300 ms", async ({ page }) => {
  const bundle = await build({
    configFile: false,
    logLevel: "silent",
    build: {
      write: false,
      lib: { entry: new URL("../src/teacher/storage.ts", import.meta.url).pathname, formats: ["iife"], name: "store" },
    },
  });
  const outputs = Array.isArray(bundle) ? bundle : [bundle];
  const code = outputs.flatMap((o) => ("output" in o ? o.output : [])).find((chunk) => chunk.type === "chunk")!.code;

  await page.route("**/perf-blank", (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await page.goto("/perf-blank");
  await page.addScriptTag({ content: code });

  const result = await page.evaluate(async () => {
    const store = (window as unknown as { store: typeof import("../src/teacher/storage") }).store;
    const text = "Một con lắc lò xo dao động điều hòa với tần số góc ω. Chu kỳ dao động là? ".repeat(3);
    const banks: string[] = [];
    for (let b = 0; b < 5; b++) {
      const bank = await store.createBank({ subject: `Môn ${b}`, grade: "12", school_year: "2026-2027" });
      banks.push(bank.id);
      await store.saveQuestions(
        Array.from({ length: 200 }, (_, i) => ({
          id: `q${b}-${i}`,
          type: "single" as const,
          stem: [{ kind: "text" as const, text: `${i}. ${text}` }],
          options: ["a", "b", "c", "d"].map((id) => ({ id, content: [{ kind: "text" as const, text: `Phương án ${id}` }] })),
          correct: ["a"],
          topic: "Dao động",
          chapter: `Chương ${i % 7}`,
          level: "nhan_biet" as const,
          tags: [],
          keep_option_order: false,
        })) as unknown as Parameters<typeof store.saveQuestions>[0],
        bank.id,
      );
    }
    // 100 images of 50 kB: the screen reads all media on load.
    await store.mergeMedia(Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`m${i}.png`, new Uint8Array(50_000)])));

    const times: number[] = [];
    const counts: number[] = [];
    for (let round = 0; round < 4; round++) {
      for (const id of banks) {
        const start = performance.now();
        const [questions] = await Promise.all([
          store.loadAllQuestions(id),
          store.loadAllMedia(),
          store.loadWarnings(id),
          store.loadDuplicateDecisions(id),
          store.loadLastImportMeta(id),
          store.loadMixConfig(id),
          store.loadExams(id),
        ]);
        times.push(performance.now() - start);
        counts.push(questions.length);
      }
    }
    times.sort((a, b) => a - b);
    return { median: times[times.length >> 1]!, max: times.at(-1)!, counts };
  });

  console.log(`bank switch: median ${result.median.toFixed(1)} ms, max ${result.max.toFixed(1)} ms (20 switches)`);
  expect(result.counts.every((n) => n === 200)).toBe(true);
  expect(result.max).toBeLessThan(LIMIT_MS);
});
