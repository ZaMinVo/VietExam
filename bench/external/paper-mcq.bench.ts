// Chạy: PAPER_MCQ_DIR=<bản clone>/images/demo1 npm run bench:external
// Đáp án so sánh là đầu ra của hệ thống bên đó (ScoredSheets), không phải nhãn do người ghi.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "vitest";
import { readPaperMcq, type Rgb } from "./paper-mcq";

/** JPEG → BMP bằng `sips` của macOS, để không thêm thư viện giải mã ảnh. */
function load(path: string, work: string): Rgb {
  const bmp = join(work, "page.bmp");
  execFileSync("sips", ["-s", "format", "bmp", path, "--out", bmp], { stdio: "ignore" });
  const file = readFileSync(bmp);
  const offset = file.readUInt32LE(10);
  const width = file.readInt32LE(18);
  const signed = file.readInt32LE(22);
  const height = Math.abs(signed);
  const bytes = file.readUInt16LE(28) / 8;
  const rowSize = Math.ceil((width * bytes) / 4) * 4;
  const data = new Uint8Array(width * height * 3);
  for (let y = 0; y < height; y++) {
    const row = offset + (signed > 0 ? height - 1 - y : y) * rowSize;
    for (let x = 0; x < width; x++) {
      const at = row + x * bytes;
      data.set([file[at + 2]!, file[at + 1]!, file[at]!], (y * width + x) * 3);
    }
  }
  return { width, height, data };
}

const dir = process.env.PAPER_MCQ_DIR;

it.skipIf(!dir)("phiếu ngoài (paperbasedmcqscoring)", { timeout: 600_000 }, () => {
  const work = mkdtempSync(join(tmpdir(), "paper-mcq-"));
  const total = { images: 0, rejected: 0, fields: 0, agree: 0, asked: 0, silent: 0 };
  const differ: string[] = [];
  try {
    for (const name of readdirSync(dir!).filter((f) => f.endsWith(".jpg")).sort()) {
      const key = join(dir!, "ScoredSheets", name.replace(".jpg", "_data.json"));
      if (!existsSync(key)) continue;
      const theirs = JSON.parse(readFileSync(key, "utf8")) as {
        examClassCode: string;
        studentCode: string;
        testSetCode: string;
        answers: { questionNo: number; selectedAnswers: string }[];
      };
      total.images++;
      const read = readPaperMcq(load(join(dir!, name), work));
      if (!read) {
        total.rejected++;
        continue;
      }
      const compare = (label: string, ours: string, uncertain: boolean, want: string) => {
        total.fields++;
        if (ours === want) total.agree++;
        if (uncertain) total.asked++;
        if (ours !== want) {
          if (!uncertain) total.silent++;
          differ.push(`${name} ${label}: ta=${ours || "trống"}${uncertain ? " (hỏi)" : ""} họ=${want || "trống"}`);
        }
      };
      for (const field of ["examClassCode", "studentCode", "testSetCode"] as const) {
        compare(field, read.codes[field].value, read.codes[field].uncertain, theirs[field]);
      }
      for (const answer of theirs.answers) {
        const ours = read.answers[answer.questionNo - 1]!;
        compare(`câu ${answer.questionNo}`, ours.selected, ours.uncertain, answer.selectedAnswers);
      }
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  console.log(JSON.stringify(total));
  if (process.env.PAPER_MCQ_VERBOSE) console.log(differ.join("\n"));
});
