import { describe, expect, it, vi } from "vitest";
import { createHandler } from "../../../supabase/functions/relay/handler.ts";
import { signedHeaders } from "../../../supabase/functions/relay/signature.ts";

const SECRET = "s".repeat(32);
const ID = "a".repeat(22);
type Counts = { rev: number; joined: number; submitted: number } | { error: string } | Error;

async function open(replies: Counts[] | (() => Counts), options: { pollMs?: number; segment?: string; segmentMs?: number; keepaliveMs?: number } = {}) {
  const calls: [string, unknown[]][] = [];
  const logs: string[] = [];
  const handler = createHandler({
    secret: SECRET, publicWebUrl: "https://web.example.test", now: Date.now, log: (line) => logs.push(line),
    pollMs: options.pollMs ?? 5, keepaliveMs: options.keepaliveMs ?? 10_000, segmentMs: options.segmentMs ?? 10_000,
    db: async (name, ...args) => {
      calls.push([name, args]);
      if (name === "admit") return { route: "live" };
      if (name === "end_live") return {};
      const reply = typeof replies === "function" ? replies() : replies.length > 1 ? replies.shift()! : replies[0]!;
      if (reply instanceof Error) throw reply;
      return { ...reply };
    },
  });
  const signed = await signedHeaders(SECRET, Date.now(), { method: "GET", path: `/v1/sessions/${ID}/live`, ip: "f".repeat(64), segment: options.segment ?? "" });
  const res = await handler(new Request("http://fn/relay", { method: "POST", headers: { ...signed, "x-relay-authorization": "Bearer t" } }));
  return { res, calls, logs, ended: () => calls.filter(([n]) => n === "end_live").length };
}
const one = { rev: 1, joined: 1, submitted: 0 };
const two = { rev: 2, joined: 1, submitted: 1 };
const gone = { error: "not_found" };
const DATA1 = 'data: {"joined":1,"submitted":0}';
const DATA2 = 'data: {"joined":1,"submitted":1}';
const blocks = async (res: Response) => (await res.text()).split("\n\n").filter(Boolean);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("đếm trực tiếp theo đoạn", () => {
  it("gửi số đếm ngay, chỉ gửi lại khi đổi; phiên mất thì báo lý do và đóng êm", async () => {
    const t = await open([one, one, two, two, gone]);
    expect(t.res.status).toBe(200);
    expect(t.res.headers.get("content-type")).toBe("text/event-stream");
    expect(t.res.headers.get("x-accel-buffering")).toBe("no");
    expect(await blocks(t.res)).toEqual([": rev 1", DATA1, ": rev 2", DATA2, ": session-gone"]);
    expect(t.ended()).toBe(1);
  });
  it("hết đoạn thì báo segment-end, đóng êm và trả chỗ", async () => {
    const t = await open([one], { segmentMs: 30 });
    expect(await blocks(t.res)).toEqual([": rev 1", DATA1, ": segment-end"]);
    expect(t.ended()).toBe(1);
    const lives = t.calls.filter(([n]) => n === "live").map(([, a]) => a[2]);
    expect(new Set(lives).size).toBe(1);
    expect(t.calls.at(-1)).toEqual(["end_live", [ID, lives[0]]]);
  });
  it("đoạn nối tiếp: rev không đổi thì không gửi lại, rev đổi thì gửi ngay", async () => {
    expect(await blocks((await open([one], { segment: "1", segmentMs: 30 })).res)).toEqual([": segment-end"]);
    expect(await blocks((await open([two], { segment: "1", segmentMs: 30 })).res)).toEqual([": rev 2", DATA2, ": segment-end"]);
  });
  it("gửi chú thích giữ kết nối", async () => {
    const t = await open([one], { keepaliveMs: 10, segmentMs: 60 });
    expect(await blocks(t.res)).toContain(": keepalive");
  });
  // Edge Runtime chỉ biết khách đã đóng ở lần ghi thứ hai sau đó; chỗ phải được trả trong 30 giây.
  it("nhịp mặc định ghi ít nhất hai lần trong 12 giây, kể cả khi số đếm đứng yên", async () => {
    vi.useFakeTimers();
    try {
      const handler = createHandler({
        secret: SECRET, publicWebUrl: "https://web.example.test", now: Date.now,
        db: async (name) => (name === "admit" ? { route: "live" } : name === "live" ? { ...one } : {}),
      });
      const signed = await signedHeaders(SECRET, Date.now(), { method: "GET", path: `/v1/sessions/${ID}/live`, ip: "f".repeat(64), segment: "" });
      const reader = (await handler(new Request("http://fn/relay", { method: "POST", headers: signed }))).body!.getReader();
      let text = "";
      void (async () => {
        for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) text += new TextDecoder().decode(chunk.value);
      })();
      await vi.advanceTimersByTimeAsync(12_000);
      expect(text.split(": keepalive").length - 1).toBeGreaterThanOrEqual(2);
      await reader.cancel();
    } finally {
      vi.useRealTimers();
    }
  });
  it("hết chỗ: 429 dạng JSON, không mở luồng", async () => {
    const t = await open([{ error: "rate_limited" }]);
    expect([t.res.status, await t.res.json()]).toEqual([429, { error: "rate_limited" }]);
    expect(t.ended()).toBe(0);
  });
  it("người đọc đóng luồng: ngừng hỏi DB và trả chỗ", async () => {
    const t = await open([one]);
    const reader = t.res.body!.getReader();
    await reader.read();
    await reader.cancel();
    await wait(20);
    const count = t.calls.length;
    await wait(30);
    expect([t.calls.length, t.ended()]).toEqual([count, 1]);
  });
  it("DB lỗi giữa luồng: cắt bằng lỗi, chỉ ghi tên loại lỗi", async () => {
    const t = await open([one, Object.assign(new Error(ID), { name: "PostgresError" })]);
    await expect(t.res.text()).rejects.toThrow();
    expect(t.logs).toEqual(["relay: request failed: PostgresError"]);
  });
  it("người đọc ngừng đọc, hơn 64 KiB chờ gửi: cắt luồng", async () => {
    let rev = 0;
    const t = await open(() => ({ rev: ++rev, joined: 1, submitted: 0 }), { segmentMs: 60_000, pollMs: 0 });
    // Mỗi sự kiện khoảng 50 byte: chờ tới khi hàm tự dừng hỏi DB.
    let seen = -1;
    while (seen !== t.calls.length) {
      seen = t.calls.length;
      await wait(100);
    }
    expect(rev).toBeGreaterThan(1000);
    await expect(t.res.text()).rejects.toThrow();
    expect(t.ended()).toBe(1);
  }, 30_000);
});
