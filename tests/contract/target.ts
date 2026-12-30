// Đích của bộ test hợp đồng /v1. Kịch bản chỉ nói chuyện qua HTTP và giao diện này (design.md D9).
// Chọn đích bằng RELAY_TARGET (mặc định `relay`). Cách chạy từng đích: README.md.
import { it } from "vitest";
import { dockerTarget } from "./docker-target.ts";
import { relayTarget } from "./relay-target.ts";
import { supabaseTarget } from "./supabase-target.ts";

export interface Limits {
  perIpPerMinute: number;
  perSessionPerMinute: number;
  scanAttemptsTotal: number;
  sessions: number;
  storedBytes: number;
}

/** Việc ngoài HTTP mà không phải đích nào cũng làm được. */
export type Capability =
  /** Khởi động với hạn mức khác mặc định. */
  | "limits"
  /** Tua đồng hồ của máy chủ và chạy lượt dọn. */
  | "clock"
  /** Đọc mọi thứ máy chủ đang lưu. */
  | "inspect";

export interface Target {
  /** Gốc của máy chủ, không có `/v1` và không có `/` cuối. */
  baseUrl: string;
  /** PUBLIC_WEB_URL mà máy chủ được cấu hình. */
  webUrl: string;
  /** Danh sách origin được phép mà máy chủ được cấu hình; phải có `app://vietexam`. */
  allowedOrigins: readonly string[];
  /** Giờ của máy chủ, epoch ms. */
  now(): Promise<number>;
  /** Cần `clock`. */
  advance(ms: number): Promise<void>;
  /** Cần `clock`: xoá phiên hết hạn ngay. */
  sweep(): Promise<void>;
  /** Cần `inspect`: toàn bộ dòng đang lưu, dạng chuỗi. */
  dump(): Promise<string>;
  close(): Promise<void>;
}

export interface TargetDriver {
  name: string;
  capabilities: ReadonlySet<Capability>;
  /** Một máy chủ sạch dữ liệu và bộ đếm, cho đúng một kịch bản. */
  start(limits: Partial<Limits>): Promise<Target>;
}

const DRIVERS: Record<string, TargetDriver> = { relay: relayTarget, supabase: supabaseTarget, docker: dockerTarget };

const selected = process.env.RELAY_TARGET || "relay";
const found = DRIVERS[selected];
// Đích chưa có thì thất bại, không lặng lẽ bỏ qua hay chạy nhầm sang relay.
if (!found) throw new Error(`RELAY_TARGET=${selected} chưa có. Đích hiện có: ${Object.keys(DRIVERS).join(", ")}.`);
export const driver: TargetDriver = found;

export interface ScenarioOptions {
  needs?: readonly Capability[];
  limits?: Partial<Limits>;
  timeout?: number;
}

export function scenario(name: string, run: (target: Target) => Promise<void>, options: ScenarioOptions = {}): void {
  const needs = new Set<Capability>(options.needs ?? []);
  if (options.limits) needs.add("limits");
  const missing = [...needs].filter((capability) => !driver.capabilities.has(capability));
  if (missing.length) {
    const reason = `đích ${driver.name} không có: ${missing.join(", ")}`;
    process.stdout.write(`BỎ QUA "${name}" (${reason})\n`);
    it.skip(`${name} [bỏ qua: ${reason}]`, () => {});
    return;
  }
  it(
    name,
    async () => {
      const target = await driver.start(options.limits ?? {});
      try {
        await run(target);
      } finally {
        await target.close();
      }
    },
    options.timeout ?? 60_000,
  );
}
