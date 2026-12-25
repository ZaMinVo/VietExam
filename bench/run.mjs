// Chạy: node bench/run.mjs [--e2e] [--desktop]
/* global process, console */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "bench", "results");
mkdirSync(out, { recursive: true });
const ndjson = join(out, "measures.ndjson");
rmSync(ndjson, { force: true });

const flags = new Set(process.argv.slice(2));
const run = (cmd, args, env = {}) =>
  spawnSync(cmd, args, { cwd: root, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], encoding: "utf8", maxBuffer: 1 << 28 });
/** Cổng trống, để không đụng server đang chạy sẵn trên máy. */
const freePort = () =>
  new Promise((resolve) => {
    const server = createServer().listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(String(port)));
    });
  });
const json = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null);

/** Nhóm tính năng của một file test, theo đường dẫn. Thứ tự quan trọng. */
const AREAS = [
  [/phone-?scan|scanner|usePhoneScan/i, "5. Quét bằng điện thoại"],
  [/omr|sheetSvg|paper/i, "4. Chấm phiếu bằng camera"],
  [/analy|report/i, "3. Phân tích đề và lớp"],
  [/quiz|relay|live|student|qr|teacher-live|adr-0005|^e2e\/browser/i, "2. Quiz trực tiếp qua QR"],
  [/bank|import|dedup|mix|search|blueprint|matrix|docx|csv|schema|rng|full-flow|teacher-flow|mergeImport|coreAdapter|labels|fileLimit/i, "1. Kho đề và trộn đề"],
  [/./, "6. Nền tảng: offline, riêng tư, desktop"],
];
const area = (file) => AREAS.find(([re]) => re.test(file))[1];
const tests = {};
const failures = [];
function tally(kind, file, status, title) {
  const row = ((tests[area(file)] ??= {})[kind] ??= { pass: 0, fail: 0, skip: 0 });
  row[status]++;
  if (status === "fail") failures.push(`${kind} · ${file} · ${title}`);
}

console.log("1/3 test đơn vị…");
const unitFile = join(out, "unit.json");
rmSync(unitFile, { force: true });
run("npx", ["vitest", "run", "--reporter=json", `--outputFile=${unitFile}`]);
const unit = json(unitFile);
if (!unit) throw new Error("vitest không ghi kết quả");
for (const file of unit.testResults) {
  for (const t of file.assertionResults) {
    tally("đơn vị", relative(root, file.name), t.status === "passed" ? "pass" : t.status === "failed" ? "fail" : "skip", t.fullName);
  }
}

console.log("2/3 phép đo chất lượng…");
const bench = run("npx", ["vitest", "run", "-c", "bench/vitest.config.ts", "--no-file-parallelism"], { BENCH_OUT: ndjson });
if (bench.status !== 0) console.error(bench.stdout, bench.stderr);

const suites = [];
if (flags.has("--e2e")) suites.push(["web", "apps/web/playwright.config.ts", "apps/web"], ["quiz", "tests/e2e/quiz/playwright.config.ts", "."]);
if (flags.has("--desktop")) suites.push(["desktop", "apps/desktop/playwright.config.ts", "apps/desktop"]);
console.log(suites.length ? "3/3 test giao diện…" : "3/3 bỏ qua test giao diện (thêm --e2e, --desktop)");
const skippedSuites = ["web", "quiz", "desktop"].filter((n) => !suites.some((s) => s[0] === n));
for (const [name, config] of suites) {
  const file = join(out, `e2e-${name}.json`);
  rmSync(file, { force: true });
  if (name === "desktop") run("npm", ["--workspace=apps/web", "run", "build"]);
  const res = run("npx", ["playwright", "test", "-c", config, "--reporter=json"], { PLAYWRIGHT_JSON_OUTPUT_NAME: file, E2E_PORT: await freePort(), E2E_QUIZ_PORT: await freePort() });
  const report = json(file);
  if (!report || report.stats.expected + report.stats.unexpected + report.stats.skipped + report.stats.flaky === 0) {
    failures.push(`giao diện ${name}: không chạy được — ${(report?.errors?.[0]?.message ?? res.stderr).split("\n")[0]}`);
    continue;
  }
  const walk = (suite) => {
    for (const s of suite.suites ?? []) walk(s);
    for (const spec of suite.specs ?? []) {
      for (const t of spec.tests) {
        const status = t.status === "skipped" ? "skip" : t.status === "unexpected" ? "fail" : "pass";
        tally("giao diện", name === "quiz" ? `quiz/${spec.file}` : `e2e/${spec.file}`, status, spec.title);
      }
    }
  };
  for (const s of report.suites) walk(s);
}

const measures = existsSync(ndjson) ? readFileSync(ndjson, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
const commit = run("git", ["rev-parse", "--short", "HEAD"]).stdout.trim();
const graded = measures.filter((m) => m.pass !== undefined);
const cell = (r) => (r ? `${r.pass}/${r.pass + r.fail}${r.skip ? ` (bỏ qua ${r.skip})` : ""}` : "–");

let md = `# Benchmark VietExam\n\nCommit \`${commit}\` · ${new Date().toISOString().slice(0, 10)} · ${process.platform}-${process.arch}, Node ${process.version}\n\n`;
md += `**Phép đo đạt ngưỡng: ${graded.filter((m) => m.pass).length}/${graded.length}** · Test hỏng: ${failures.length}`;
if (skippedSuites.length) md += ` · Chưa chạy giao diện: ${skippedSuites.join(", ")}`;
if (bench.status !== 0) md += ` · **Phần đo bị lỗi, bảng điểm thiếu**`;
md += `\n\n## Chức năng (test)\n\n| Tính năng | Đơn vị | Giao diện |\n|---|---|---|\n`;
for (const name of Object.keys(tests).sort()) md += `| ${name} | ${cell(tests[name]["đơn vị"])} | ${cell(tests[name]["giao diện"])} |\n`;
md += `\n## Chất lượng (phép đo)\n`;
for (const feature of [...new Set(measures.map((m) => m.feature))].sort()) {
  md += `\n### ${feature}\n\n| Phép đo | Kết quả | Ngưỡng | |\n|---|---|---|---|\n`;
  for (const m of measures.filter((x) => x.feature === feature)) {
    md += `| ${m.name} | ${m.value} | ${m.target ?? "theo dõi"} | ${m.pass === undefined ? "" : m.pass ? "✅" : "❌"} |\n`;
  }
}
if (failures.length) md += `\n## Test hỏng\n\n${failures.map((f) => `- ${f}`).join("\n")}\n`;
md += `\n## Chưa đo được bằng máy\n
- Phiếu in thật, tô bút chì, chụp bằng điện thoại (ảnh ở trên là giả lập).
- Camera iPhone/iPad và Wi-Fi trường thật khi làm quiz và quét.
- Lưu, mở tệp và in trong app macOS; bản ký và notarize.
- Cờ phân tích trên lớp thật ẩn danh.
- Giáo viên dùng thử.

Ngưỡng trong bảng là đề xuất, chưa được duyệt.\n`;
writeFileSync(join(out, "report.md"), md);
console.log(md);
process.exit(failures.length || bench.status !== 0 || graded.some((m) => !m.pass) ? 1 : 0);
