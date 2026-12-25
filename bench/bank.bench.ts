// Tính năng 1: kho đề và trộn mã đề.
import { performance } from "node:perf_hooks";
import { strToU8, zipSync } from "fflate";
import { expect, it } from "vitest";
import { findDuplicates } from "../packages/core/src/dedup/simhash";
import { importCsv } from "../packages/core/src/import/csv";
import { importDocx } from "../packages/core/src/import/docx";
import { mixExam } from "../packages/core/src/mix/mix";
import { createRng } from "../packages/core/src/rng";
import type { Question } from "../packages/core/src/schema";
import { buildIndex, search } from "../packages/core/src/search/bm25";
import { pct, record } from "./record";

const F = "1. Kho đề và trộn đề";
const utf8 = (s: string) => new TextEncoder().encode(s);

const rng = createRng("bench-bank");
const WORDS = (
  "tam giác vuông cạnh huyền hàm số đạo hàm nguyên tử phân tử electron lực gia tốc vận tốc khối lượng " +
  "nhiệt độ áp suất tế bào quang hợp hô hấp di truyền chiến dịch hiệp định triều đại khí hậu dân số " +
  "sông ngòi địa hình thuật toán biến mảng vòng lặp mạng máy tính dữ liệu axit bazơ muối kim loại"
).split(" ");
const pick = () => WORDS[rng.nextInt(WORDS.length)]!;
const sentence = (n: number) => Array.from({ length: n }, pick).join(" ");
const header = "question,A,B,C,D,answer,topic";
const row = (i: number) => `Câu ${i} ${sentence(12)},${sentence(2)},${sentence(2)},${sentence(2)},${sentence(2)},${"ABCD"[i % 4]},Chủ đề ${i % 8}`;

function bank(n: number): Question[] {
  return importCsv(utf8([header, ...Array.from({ length: n }, (_, i) => row(i))].join("\n")), "bench.csv").questions;
}

it("CSV: dòng lỗi nào cũng phải có cảnh báo", () => {
  const bad = [",a,b,c,d,A,x", "Thiếu đáp án,a,b,c,d,,x", "Đáp án lạ,a,b,c,d,Z,x", "Một phương án,a,,,,A,x", "Hai đáp án,a,b,c,d,\"A,B\",x"];
  const rows = Array.from({ length: 500 }, (_, i) => (i % 10 === 9 ? bad[((i / 10) | 0) % bad.length]! : row(i)));
  const result = importCsv(utf8([header, ...rows].join("\n")), "bench.csv");
  const warned = new Set(result.warnings.filter((w) => w.severity !== "info").map((w) => w.locator));
  const silent = rows.length - result.questions.length - warned.size;
  record({ feature: F, name: "CSV: dòng mất không cảnh báo (500 dòng, 50 lỗi)", value: `${silent}`, target: "0", pass: silent === 0 });
  expect(result.questions.length).toBeGreaterThan(0);
});

it("DOCX: câu lỗi không bị bỏ âm thầm", () => {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const run = (t: string, u = false) =>
    `<w:r>${u ? '<w:rPr><w:u w:val="single"/></w:rPr>' : ""}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`;
  const p = (...r: string[]) => `<w:p>${r.join("")}</w:p>`;
  const total = 200;
  let body = "";
  let broken = 0;
  for (let n = 1; n <= total; n++) {
    const noAnswer = n % 20 === 7;
    const three = n % 20 === 13;
    if (noAnswer || three) broken++;
    body += p(run(`Câu ${n}. ${sentence(10)}`));
    for (const [i, letter] of [..."ABCD"].entries()) {
      if (three && i === 3) continue;
      body += p(run(letter, !noAnswer && i === n % 3), run(`. ${sentence(2)}`));
    }
  }
  const ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const bytes = zipSync({
    "[Content_Types].xml": strToU8('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"></Types>'),
    "word/document.xml": strToU8(`<w:document ${ns}><w:body>${body}</w:body></w:document>`),
  });
  const started = performance.now();
  const result = importDocx(bytes, "bench.docx");
  const ms = performance.now() - started;
  const good = total - broken;
  const warned = new Set(result.warnings.filter((w) => w.severity !== "info").map((w) => w.locator));
  record({ feature: F, name: `DOCX: câu đúng định dạng nhập được (${good} câu)`, value: pct(result.questions.length, good), target: "100%", pass: result.questions.length === good });
  record({ feature: F, name: `DOCX: câu lỗi có cảnh báo (${broken} câu)`, value: `${Math.min(warned.size, broken)}/${broken}`, target: `${broken}/${broken}`, pass: warned.size >= broken });
  record({ feature: F, name: "DOCX: thời gian nhập 200 câu", value: `${ms.toFixed(0)} ms` });
});

interface Item { stem: string; options: string[]; correct: string }
interface Pairs { category: string; pairs: { label: string; a: Item; b: Item }[] }

it("Câu gần trùng: precision/recall trên bộ có nhãn", () => {
  const files = Object.values(import.meta.glob<Pairs>("../fixtures/dedup/*.json", { eager: true, import: "default" }));
  const block = (text: string) => [{ kind: "text" as const, text }];
  const q = (id: string, item: Item) =>
    ({ id, stem: block(item.stem), options: item.options.map((o, i) => ({ id: "ABCD"[i]!, content: block(o) })) }) as unknown as Question;
  const all = files.flatMap((f) => f.pairs.map((p) => ({ dup: p.label === "duplicate", hit: findDuplicates([q("a", p.a), q("b", p.b)]).length > 0 })));
  const flagged = all.filter((r) => r.hit);
  const tp = flagged.filter((r) => r.dup).length;
  const dups = all.filter((r) => r.dup).length;
  record({ feature: F, name: `Câu trùng: precision (${all.length} cặp, ngưỡng mặc định)`, value: pct(tp, flagged.length), target: "≥ 75%", pass: tp / flagged.length >= 0.75 });
  record({ feature: F, name: "Câu trùng: recall", value: pct(tp, dups), target: "≥ 75%", pass: tp / dups >= 0.75 });
});

it("Tìm kiếm offline: trúng câu và tốc độ trên 5.000 câu", () => {
  const questions = bank(5000);
  const index = buildIndex(questions);
  let hit = 0;
  const probes = 200;
  const started = performance.now();
  for (let i = 0; i < probes; i++) {
    const target = questions[rng.nextInt(questions.length)]!;
    const words = target.stem[0]!.text.split(" ");
    // Số câu + 3 từ trong đề, như giáo viên nhớ lại một phần câu.
    const query = words.slice(1, 5).join(" ");
    if (search(index, query).slice(0, 5).some((h) => h.question_id === target.id)) hit++;
  }
  const ms = (performance.now() - started) / probes;
  record({ feature: F, name: "Tìm kiếm: câu cần tìm nằm trong 5 kết quả đầu", value: pct(hit, probes), target: "≥ 90%", pass: hit / probes >= 0.9 });
  record({ feature: F, name: "Tìm kiếm: thời gian mỗi truy vấn (5.000 câu)", value: `${ms.toFixed(1)} ms`, target: "≤ 200 ms", pass: ms <= 200 });
});

it("Trộn đề: tất định, đúng đáp án, giữ khóa", () => {
  const questions = bank(48).map((q, i) => (i % 7 === 0 ? { ...q, keep_option_order: true } : q));
  const ids = questions.map((q) => q.id);
  const tail = ids.slice(-5);
  let notSame = 0;
  let wrongKey = 0;
  let broken = 0;
  let cells = 0;
  const seeds = 100;
  const started = performance.now();
  for (let s = 0; s < seeds; s++) {
    const config = { variant_count: 4, seed: `s${s}`, question_ids: ids, locked_tail: tail, shuffle_options: true, balance_topics: true };
    const mixed = mixExam(questions, config);
    if (JSON.stringify(mixed) !== JSON.stringify(mixExam(questions, config))) notSame++;
    for (const v of mixed.variants) {
      if (v.items.slice(-5).map((i) => i.question_id).join() !== tail.join()) broken++;
      if (new Set(v.items.map((i) => i.question_id)).size !== ids.length) broken++;
      for (const item of v.items) {
        const q = questions.find((x) => x.id === item.question_id)!;
        cells++;
        const label = mixed.answerKey.variants[v.variant_code]![item.position - 1]!;
        if (item.option_order["ABCDEF".indexOf(label)] !== q.correct[0]) wrongKey++;
        if (q.keep_option_order && item.option_order.join() !== q.options.map((o) => o.id).join()) broken++;
      }
    }
  }
  const ms = (performance.now() - started) / seeds / 2;
  record({ feature: F, name: `Trộn: seed cho ra đề khác nhau giữa hai lần (${seeds} seed)`, value: `${notSame}`, target: "0", pass: notSame === 0 });
  record({ feature: F, name: `Trộn: đáp án sai (${cells} ô)`, value: `${wrongKey}`, target: "0", pass: wrongKey === 0 });
  record({ feature: F, name: "Trộn: phá nhóm khóa cuối / giữ thứ tự / trùng câu", value: `${broken}`, target: "0", pass: broken === 0 });
  record({ feature: F, name: "Trộn: 48 câu × 4 mã", value: `${ms.toFixed(1)} ms` });
});
