// Cổng `/v1` trên Netlify (design D1, D5): băm IP, ký, đặt CORS, đổi lỗi nền tảng và nối các đoạn SSE.
// Không bao giờ ghi đường dẫn, header, thân hay IP vào nhật ký: chỉ tên loại lỗi và mã trạng thái.
// Mỗi tệp trong thư mục này là một Edge Function, nên test nằm ở tools/hosting/test/.
import { COMMON_HEADERS, reply } from "../../supabase/functions/relay/http.ts";
import { COMMENT } from "../../supabase/functions/relay/live.ts";
import { HEADER, hex, signedHeaders } from "../../supabase/functions/relay/signature.ts";

declare const Netlify: { env: { get(name: string): string | undefined } };

export const config = {
  path: "/v1/*",
  // Lưới ngoài (design D4). Phản hồi 429 của Netlify không theo dạng /v1; khách vẫn thử lại.
  rateLimit: { windowLimit: 10_000, windowSize: 60, aggregateBy: ["ip", "domain"] },
};

export interface GatewayOptions {
  /** RELAY_FUNCTION_URL */
  functionUrl: string;
  /** RELAY_GATEWAY_SECRET */
  secret: string;
  /** RELAY_IP_HASH_KEY */
  ipHashKey: string;
  /** ALLOWED_ORIGINS, cách nhau bằng dấu phẩy. */
  allowedOrigins: string;
  fetch?: typeof fetch;
  now?: () => number;
  log?: (line: string) => void;
  /** Thời hạn chờ header phản hồi của hàm ở lời gọi đầu. Netlify cắt Edge Function sau 40 giây không có header. */
  responseTimeoutMs?: number;
  /** Thời hạn nối một đoạn SSE mới. */
  joinTimeoutMs?: number;
  /** Cắt luồng đếm bằng lỗi trước khi Netlify tự cắt. Để trống: không cắt. */
  maxStreamMs?: number;
}

const encoder = new TextEncoder();
const sse = (block: string) => encoder.encode(`${block}\n\n`);
const REV = COMMENT.rev(0).slice(0, -1);

export function createGateway(options: GatewayOptions): (request: Request, ip: string) => Promise<Response> {
  const { functionUrl, secret, ipHashKey, responseTimeoutMs = 30_000, joinTimeoutMs = 10_000, maxStreamMs } = options;
  const send = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const log = options.log ?? ((line: string) => console.error(line));
  const report = (error: unknown) => log(`relay-gateway: request failed: ${error instanceof Error ? error.name : "unknown"}`);
  // "null" là origin của khung cách ly và tệp cục bộ, "*" không bao giờ được nhận: giống relay.
  const allowed = new Set(options.allowedOrigins.split(",").map((o) => o.trim()).filter((o) => o && o !== "null" && o !== "*"));
  const configured = !!functionUrl && secret.length >= 32 && ipHashKey.length >= 32;

  const hashIp = async (ip: string) => {
    const key = await crypto.subtle.importKey("raw", encoder.encode(ipHashKey), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(ip)));
  };

  /** Gọi hàm Supabase. Trả null khi phản hồi không phải của hàm (lỗi nền tảng). */
  async function call(request: Request, ip: string, segment: string, abort: AbortController, body: ReadableStream | null) {
    const url = new URL(request.url);
    // Yêu cầu mới hoàn toàn: không header nào của khách đi theo, trừ mã giáo viên.
    const headers = new Headers(await signedHeaders(secret, now(), { method: request.method, path: url.pathname + url.search, ip, segment }));
    const authorization = request.headers.get("authorization");
    if (authorization !== null) headers.set(HEADER.authorization, authorization);
    headers.set("x-region", "ap-southeast-1");
    const upstream = await send(functionUrl, { method: "POST", headers, body, signal: abort.signal, ...(body && { duplex: "half" }) });
    if (upstream.headers.has("x-relay")) return upstream;
    log(`relay-gateway: platform status ${upstream.status}`);
    await upstream.body?.cancel();
    return null;
  }

  /** Nối các đoạn thành một luồng. Kết thúc êm chỉ khi phiên không còn; mọi trường hợp khác cắt bằng lỗi để khách tự nối lại. */
  function stitch(request: Request, ip: string, first: Response, abort: AbortController): ReadableStream<Uint8Array> {
    let reader = first.body!.getReader();
    let decoder = new TextDecoder();
    let buffer = "";
    let rev = "";
    let pendingRev = "";
    let segmentEnded = false;
    let done = false;
    let output: ReadableStreamDefaultController<Uint8Array>;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const finish = (cut: boolean) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      abort.abort();
      void reader.cancel().catch(() => {});
      if (cut) output.error(new Error("stream cut"));
      else output.close();
    };

    async function join(): Promise<void> {
      // Mỗi đoạn một AbortController để thời hạn nối không hủy cả luồng.
      const attempt = new AbortController();
      const stop = () => attempt.abort();
      abort.signal.addEventListener("abort", stop);
      const deadline = setTimeout(stop, joinTimeoutMs);
      const next = await call(request, ip, rev, attempt, null).finally(() => clearTimeout(deadline));
      if (done) return void next?.body?.cancel();
      if (next?.status === 404) return finish(false);
      if (next?.status !== 200 || !next.body) return finish(true);
      reader = next.body.getReader();
      decoder = new TextDecoder();
      buffer = "";
      segmentEnded = false;
    }

    return new ReadableStream<Uint8Array>({
      start(controller) {
        output = controller;
        if (maxStreamMs) timer = setTimeout(() => finish(true), maxStreamMs);
      },
      // Chỉ đọc đoạn khi khách đọc, nên khách chậm đẩy ngược về hàm và hàm tự ngắt.
      async pull() {
        try {
          while (!done) {
            const end = buffer.indexOf("\n\n");
            if (end >= 0) {
              const block = buffer.slice(0, end);
              buffer = buffer.slice(end + 2);
              if (block.startsWith(REV)) pendingRev = block.slice(REV.length);
              else if (block === COMMENT.segmentEnd) segmentEnded = true;
              else if (block === COMMENT.sessionGone) return finish(false);
              else {
                output.enqueue(sse(block));
                // `rev` chỉ được tính khi sự kiện của nó đã tới khách.
                if (block.startsWith("data:")) rev = pendingRev;
                return;
              }
              continue;
            }
            const chunk = await reader.read();
            if (done) return;
            if (!chunk.done) buffer += decoder.decode(chunk.value, { stream: true });
            else if (segmentEnded) await join();
            else return finish(true);
          }
        } catch (error) {
          if (done) return;
          report(error);
          finish(true);
        }
      },
      cancel() {
        done = true;
        clearTimeout(timer);
        abort.abort();
        return reader.cancel().catch(() => {});
      },
    });
  }

  async function forward(request: Request, ip: string): Promise<Response> {
    const abort = new AbortController();
    request.signal?.addEventListener("abort", () => abort.abort());
    const hashed = await hashIp(ip);
    const hasBody = request.method === "POST" || request.method === "PUT";
    // Chỉ chờ header: hủy hẹn giờ ngay khi có, để không cắt thân hay luồng đã mở.
    const deadline = setTimeout(() => abort.abort(), responseTimeoutMs);
    const upstream = await call(request, hashed, "", abort, hasBody ? request.body : null).finally(() => clearTimeout(deadline));
    if (!upstream) return reply(500, { error: "internal" });
    const headers = new Headers();
    for (const name of ["content-type", "x-accel-buffering"]) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    const live = upstream.status === 200 && !!upstream.body && upstream.headers.get("content-type") === "text/event-stream";
    return new Response(live ? stitch(request, hashed, upstream, abort) : upstream.body, { status: upstream.status, headers });
  }

  return async (request, ip) => {
    const origin = request.headers.get("origin");
    let response: Response;
    if (request.method === "OPTIONS") response = new Response(null, { status: 204 });
    else if (!configured) {
      log("relay-gateway: missing configuration");
      response = reply(500, { error: "internal" });
    } else {
      response = await forward(request, ip).catch((error: unknown) => {
        report(error);
        return reply(500, { error: "internal" });
      });
    }
    const headers = new Headers(response.headers);
    headers.delete("x-relay");
    for (const name of ["cache-control", "x-content-type-options", "vary"] as const) headers.set(name, COMMON_HEADERS[name]);
    if (origin && allowed.has(origin)) {
      headers.set("access-control-allow-origin", origin);
      headers.set("access-control-allow-methods", "GET, POST, PUT, DELETE");
      headers.set("access-control-allow-headers", "authorization, content-type");
      headers.set("access-control-max-age", "600");
    }
    return new Response(response.body, { status: response.status, headers });
  };
}

export default function relayGateway(request: Request, context: { ip: string }): Promise<Response> {
  const env = (name: string) => Netlify.env.get(name) ?? "";
  const seconds = Number(env("RELAY_STREAM_MAX_SECONDS"));
  return createGateway({
    functionUrl: env("RELAY_FUNCTION_URL"),
    secret: env("RELAY_GATEWAY_SECRET"),
    ipHashKey: env("RELAY_IP_HASH_KEY"),
    allowedOrigins: env("ALLOWED_ORIGINS"),
    maxStreamMs: seconds > 0 ? seconds * 1000 : undefined,
  })(request, context.ip);
}
