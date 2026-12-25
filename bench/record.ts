// Mỗi phép đo ghi một dòng NDJSON; bench/run.mjs gộp thành bảng điểm.
import { appendFileSync } from "node:fs";

declare const process: { env: Record<string, string | undefined> };

export interface Measure {
  feature: string;
  name: string;
  value: string;
  /** Ngưỡng đạt; bỏ trống nếu chỉ đo để theo dõi. */
  target?: string;
  pass?: boolean;
}

export function record(m: Measure): void {
  appendFileSync(process.env.BENCH_OUT ?? "bench-results.ndjson", `${JSON.stringify(m)}\n`);
}

export const pct = (n: number, of: number) => (of ? `${((100 * n) / of).toFixed(1)}%` : "–");
