import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import gateway, { config, createGateway, type GatewayOptions } from "../../../netlify/edge-functions/relay-gateway.ts";
import { HEADER, verify } from "../../../supabase/functions/relay/signature.ts";

const SECRET = "s".repeat(32);
const IP_KEY = "k".repeat(32);
const NOW = 1_800_000_000_000;
const FN = "https://ref.supabase.co/functions/v1/relay";
const SITE = "https://site.example.test";
const ID = "a".repeat(22);
const IP = "203.0.113.7";

interface Call {
  url: string;
  method: string;
  headers: Headers;
  body: string;
  signal: AbortSignal | undefined;
}
type Upstream = Response | Error | ((call: Call) => Response | Promise<Response>);

function make(replies: Upstream[], extra: Partial<GatewayOptions> = {}) {
  const calls: Call[] = [];
  const logs: string[] = [];
  const handle = createGateway({
    functionUrl: FN, secret: SECRET, ipHashKey: IP_KEY, allowedOrigins: `${SITE},app://vietexam,null,*`,
    now: () => NOW, log: (line) => logs.push(line),
    fetch: async (input, init) => {
      const request = new Request(input, init);
      const call = { url: request.url, method: request.method, headers: request.headers, body: await request.text(), signal: init?.signal ?? undefined };
      calls.push(call);
      const next = replies.shift();
      if (next === undefined) throw new Error("unexpected upstream call");
      if (next instanceof Error) throw next;
      return typeof next === "function" ? next(call) : next;
    },
    ...extra,
  });
  const send = (path: string, init: RequestInit = {}) => handle(new Request(`${SITE}${path}`, init), IP);
  return { send, calls, logs };
}
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-relay": "1" } });

describe("cổng: ký và chuyển tiếp", () => {
  it("gọi đúng một đường dẫn cố định bằng POST, có chữ ký, IP đã băm và vùng", async () => {
    const t = make([json(200, { ok: 1 })]);
    const res = await t.send(`/v1/sessions/${ID}/attempts?after=3`, { headers: { authorization: "Bearer teacher" } });
    expect([res.status, await res.json()]).toEqual([200, { ok: 1 }]);
    const [call] = t.calls;
    expect([call!.url, call!.method, call!.body]).toEqual([FN, "POST", ""]);
    expect(await verify(SECRET, NOW, call!.headers)).toEqual({
      method: "GET", path: `/v1/sessions/${ID}/attempts?after=3`, ip: createHmac("sha256", IP_KEY).update(IP).digest("hex"), segment: "",
    });
    expect(call!.headers.get(HEADER.authorization)).toBe("Bearer teacher");
    expect(call!.headers.get("x-region")).toBe("ap-southeast-1");
    expect([...call!.headers.values()].join()).not.toContain(IP);
  });
  it("bỏ mọi header của khách, kể cả header cổng giả", async () => {
    const t = make([json(200, {})]);
    await t.send("/v1/sessions", {
      method: "POST", body: "{}",
      headers: { "x-forwarded-for": "1.2.3.4", cookie: "c=1", apikey: "k", authorization: "Bearer a", [HEADER.ip]: "0".repeat(64), [HEADER.segment]: "9", [HEADER.path]: "/x" },
    });
    const { headers } = t.calls[0]!;
    for (const name of ["x-forwarded-for", "cookie", "apikey", "authorization"]) expect(headers.get(name)).toBeNull();
    expect(await verify(SECRET, NOW, headers)).toMatchObject({ path: "/v1/sessions", segment: "" });
    expect(headers.get(HEADER.ip)).not.toBe("0".repeat(64));
  });
  it("không có Authorization thì không gửi header mã giáo viên", async () => {
    const t = make([json(200, {})]);
    await t.send(`/v1/sessions/${ID}`, { headers: { [HEADER.authorization]: "Bearer fake" } });
    expect(t.calls[0]!.headers.has(HEADER.authorization)).toBe(false);
  });
  it("chuyển nguyên thân PUT và mã trả về; dấu x-relay không tới khách", async () => {
    const t = make([json(409, { error: "session_closed" })]);
    const res = await t.send(`/v1/sessions/${ID}/attempts/x`, { method: "PUT", body: '{"seq":1}' });
    expect(t.calls[0]!.body).toBe('{"seq":1}');
    expect([res.status, await res.json()]).toEqual([409, { error: "session_closed" }]);
    expect(res.headers.get("content-type")).toBe("application/json");
    expect(res.headers.has("x-relay")).toBe(false);
  });
  it("204 không có thân", async () => {
    const res = await make([new Response(null, { status: 204, headers: { "x-relay": "1" } })]).send(`/v1/sessions/${ID}`, { method: "DELETE" });
    expect([res.status, await res.text()]).toEqual([204, ""]);
  });
});

describe("cổng: CORS và header chung", () => {
  it("OPTIONS trả 204 tại chỗ, không gọi Supabase", async () => {
    const t = make([]);
    const res = await t.send("/v1/sessions", { method: "OPTIONS", headers: { origin: "app://vietexam" } });
    expect([res.status, t.calls.length]).toEqual([204, 0]);
    expect(Object.fromEntries(res.headers)).toEqual({
      "access-control-allow-origin": "app://vietexam", "access-control-allow-methods": "GET, POST, PUT, DELETE",
      "access-control-allow-headers": "authorization, content-type", "access-control-max-age": "600",
      "cache-control": "no-store", "x-content-type-options": "nosniff", vary: "origin",
    });
  });
  it.each(["https://evil.test", `${SITE}.evil.test`, "null", "*"])("không cấp cho origin %s", async (origin) => {
    const res = await make([]).send("/v1/sessions", { method: "OPTIONS", headers: { origin } });
    expect(res.headers.has("access-control-allow-origin")).toBe(false);
  });
});

describe("cổng: lỗi nền tảng", () => {
  it.each([200, 402, 429, 502, 504, 540, 544, 546])("trả lời %i không có dấu của hàm thành 500 internal", async (status) => {
    const t = make([new Response("platform detail", { status })]);
    const res = await t.send(`/v1/sessions/${ID}`, { headers: { origin: SITE } });
    expect([res.status, await res.json()]).toEqual([500, { error: "internal" }]);
    expect(res.headers.get("access-control-allow-origin")).toBe(SITE);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(t.logs).toEqual([`relay-gateway: platform status ${status}`]);
  });
  it("mất mạng: 500, chỉ ghi tên loại lỗi", async () => {
    const t = make([new TypeError(`fetch failed for /v1/sessions/${ID}`)]);
    const res = await t.send(`/v1/sessions/${ID}`);
    expect([res.status, await res.json()]).toEqual([500, { error: "internal" }]);
    expect(t.logs).toEqual(["relay-gateway: request failed: TypeError"]);
  });
  it.each([{ functionUrl: "" }, { secret: "ngắn" }, { ipHashKey: "" }])("thiếu cấu hình %o: 500 và không gọi đi", async (broken) => {
    const t = make([], broken);
    const res = await t.send("/v1/sessions", { method: "POST", body: "{}" });
    expect([res.status, t.calls.length]).toEqual([500, 0]);
    expect(t.logs).toEqual(["relay-gateway: missing configuration"]);
  });
});

const encoder = new TextEncoder();
/** Một đoạn SSE của hàm; `end` mặc định đóng êm, "error" là đứt giữa chừng, "open" là còn chạy. */
function segment(blocks: string[], end: "close" | "error" | "open" = "close", cancelled: () => void = () => {}) {
  const text = blocks.map((block) => `${block}\n\n`).join("");
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(out) {
      // Cắt vụn để một khối nằm trên nhiều mảnh.
      if (i < text.length) return out.enqueue(encoder.encode(text.slice(i, (i += 7))));
      if (end === "close") out.close();
      else if (end === "error") out.error(new Error("upstream cut"));
      else return new Promise<void>(() => {});
    },
    cancel: cancelled,
  });
  return new Response(body, { headers: { "content-type": "text/event-stream", "x-accel-buffering": "no", "x-relay": "1" } });
}
async function drain(res: Response) {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) text += decoder.decode(chunk.value, { stream: true });
    return { events: text.split("\n\n").filter(Boolean), end: "close" };
  } catch {
    return { events: text.split("\n\n").filter(Boolean), end: "error" };
  }
}
const A = 'data: {"joined":1,"submitted":0}';
const B = 'data: {"joined":2,"submitted":0}';
const live = (t: ReturnType<typeof make>) => t.send(`/v1/sessions/${ID}/live`, { headers: { authorization: "Bearer t" } });

describe("cổng: nối đoạn SSE", () => {
  it("nối đoạn kế tiếp với rev cuối, khách thấy một luồng; phiên mất thì đóng êm", async () => {
    const t = make([
      segment([": rev 1", A, ": keepalive", ": segment-end"]),
      segment([": segment-end"]),
      segment([": rev 4", B, ": session-gone"]),
    ]);
    const res = await live(t);
    expect([res.status, res.headers.get("content-type"), res.headers.get("x-accel-buffering")]).toEqual([200, "text/event-stream", "no"]);
    expect(await drain(res)).toEqual({ events: [A, ": keepalive", B], end: "close" });
    expect(await Promise.all(t.calls.map(async (c) => (await verify(SECRET, NOW, c.headers))!.segment))).toEqual(["", "1", "1"]);
    expect(t.calls.map((c) => c.headers.get(HEADER.authorization))).toEqual(["Bearer t", "Bearer t", "Bearer t"]);
  });
  it("phiên đã xóa giữa hai đoạn (404 của hàm): đóng êm", async () => {
    const t = make([segment([": rev 1", A, ": segment-end"]), json(404, { error: "not_found" })]);
    expect(await drain(await live(t))).toEqual({ events: [A], end: "close" });
  });
  it.each([
    ["đoạn đứt giữa chừng", [segment([": rev 1", A], "error")]],
    ["đoạn đóng mà không báo lý do", [segment([": rev 1", A])]],
    ["không nối được: mất mạng", [segment([": rev 1", A, ": segment-end"]), new TypeError("down")]],
    ["không nối được: hết hạn mức tốc độ", [segment([": rev 1", A, ": segment-end"]), json(429, { error: "rate_limited" })]],
    ["không nối được: lỗi nền tảng", [segment([": rev 1", A, ": segment-end"]), new Response("", { status: 546 })]],
    ["không nối được: 404 của nền tảng", [segment([": rev 1", A, ": segment-end"]), new Response("", { status: 404 })]],
  ])("%s thì cắt luồng bằng lỗi", async (_, replies) => {
    const t = make(replies);
    expect(await drain(await live(t))).toEqual({ events: [A], end: "error" });
    expect(t.logs.join()).not.toContain(ID);
  });
  it("nối đoạn quá lâu thì cắt bằng lỗi", async () => {
    const hang = (call: Call) =>
      new Promise<Response>((_, reject) => call.signal!.addEventListener("abort", () => reject(new Error("aborted"))));
    const t = make([segment([": rev 1", A, ": segment-end"]), hang], { joinTimeoutMs: 20 });
    expect(await drain(await live(t))).toEqual({ events: [A], end: "error" });
  });
  it("chạm thời lượng tối đa thì cắt bằng lỗi và hủy đoạn đang mở", async () => {
    let cancelled = false;
    const t = make([segment([": rev 1", A], "open", () => (cancelled = true))], { maxStreamMs: 30 });
    expect(await drain(await live(t))).toEqual({ events: [A], end: "error" });
    expect(cancelled).toBe(true);
  });
  it("khách đóng luồng: hủy đoạn đang mở, không nối thêm", async () => {
    let cancelled = false;
    const t = make([segment([": rev 1", A], "open", () => (cancelled = true))]);
    const reader = (await live(t)).body!.getReader();
    await reader.read();
    await reader.cancel();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect([cancelled, t.calls[0]!.signal!.aborted, t.calls.length]).toEqual([true, true, 1]);
  });
  it("lỗi 429 ở đoạn đầu trả nguyên dạng JSON", async () => {
    const res = await live(make([json(429, { error: "rate_limited" })]));
    expect([res.status, await res.json()]).toEqual([429, { error: "rate_limited" }]);
  });
});

describe("cổng: Supabase không trả lời", () => {
  it.each(["GET", "PUT"])("%s treo: 500 internal kèm đủ CORS trước hạn 40 giây của Netlify", async (method) => {
    vi.useFakeTimers();
    try {
      let started!: () => void;
      const calling = new Promise<void>((resolve) => (started = resolve));
      // Như fetch thật: chỉ kết thúc khi bị hủy.
      const t = make([(call) => {
        started();
        return new Promise<Response>((_, reject) => call.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
      }]);
      let res: Response | undefined;
      void t.send(`/v1/sessions/${ID}`, { method, headers: { origin: SITE }, ...(method === "PUT" && { body: "{}" }) }).then((r) => (res = r));
      await calling;
      await vi.advanceTimersByTimeAsync(39_000);
      expect(res?.status).toBe(500);
      expect(await res!.json()).toEqual({ error: "internal" });
      expect(Object.fromEntries(res!.headers)).toMatchObject({
        "access-control-allow-origin": SITE, "access-control-allow-methods": "GET, POST, PUT, DELETE",
        "access-control-allow-headers": "authorization, content-type", "access-control-max-age": "600",
        "cache-control": "no-store", "x-content-type-options": "nosniff", vary: "origin",
      });
      expect(t.logs).toEqual(["relay-gateway: request failed: AbortError"]);
    } finally {
      vi.useRealTimers();
    }
  });
  it("luồng đã mở sống lâu hơn thời hạn vẫn nhận sự kiện", async () => {
    const late = (call: Call) => {
      const body = new ReadableStream<Uint8Array>({
        start(out) {
          out.enqueue(encoder.encode(`: rev 1\n\n${A}\n\n`));
          const timer = setTimeout(() => {
            out.enqueue(encoder.encode(`: rev 2\n\n${B}\n\n: session-gone\n\n`));
            out.close();
          }, 80);
          // Như fetch thật: hủy yêu cầu thì thân đang đọc cũng đứt.
          call.signal!.addEventListener("abort", () => {
            clearTimeout(timer);
            try { out.error(new Error("aborted")); } catch { /* đã đóng */ }
          });
        },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream", "x-relay": "1" } });
    };
    const t = make([late], { responseTimeoutMs: 20 });
    expect(await drain(await live(t))).toEqual({ events: [A, B], end: "close" });
  });
});

describe("cổng: khai báo cho Netlify", () => {
  it("nhận /v1/* và có lưới chặn tốc độ ngoài (design D4)", () => {
    expect(config.path).toBe("/v1/*");
    expect(config.rateLimit).toEqual({ windowLimit: 10_000, windowSize: 60, aggregateBy: ["ip", "domain"] });
  });
  it("hàm mặc định đọc biến môi trường của Netlify và context.ip", async () => {
    const env: Record<string, string> = { ALLOWED_ORIGINS: "app://vietexam" };
    Object.assign(globalThis, { Netlify: { env: { get: (name: string) => env[name] } } });
    try {
      const res = await gateway(new Request(`${SITE}/v1/sessions`, { method: "OPTIONS", headers: { origin: "app://vietexam" } }), { ip: IP });
      expect([res.status, res.headers.get("access-control-allow-origin")]).toEqual([204, "app://vietexam"]);
    } finally {
      Reflect.deleteProperty(globalThis, "Netlify");
    }
  });
});
