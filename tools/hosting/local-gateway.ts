// Cổng tối thiểu CHỈ để chạy tại máy: ký rồi chuyển tiếp tới hàm `/v1` do `supabase functions serve` chạy.
// Cổng thật (netlify/edge-functions, task 5) còn nối đoạn của luồng đếm và đổi lỗi nền tảng; bản này thì không.
//   RELAY_FUNCTION_URL  RELAY_GATEWAY_SECRET  [PORT=8790]  [ALLOWED_ORIGINS=a,b]
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { Readable } from "node:stream";
import { HEADER, signedHeaders } from "../../supabase/functions/relay/signature.ts";

const target = process.env.RELAY_FUNCTION_URL ?? "http://127.0.0.1:54321/functions/v1/relay";
const secret = process.env.RELAY_GATEWAY_SECRET;
if (!secret) throw new Error("thiếu RELAY_GATEWAY_SECRET");
const allowed = (process.env.ALLOWED_ORIGINS ?? "app://vietexam").split(",");

createServer((req, res) => {
  res.setHeader("cache-control", "no-store");
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("vary", "origin");
  const origin = req.headers.origin;
  if (origin && allowed.includes(origin)) {
    res.setHeader("access-control-allow-origin", origin);
    res.setHeader("access-control-allow-methods", "GET, POST, PUT, DELETE");
    res.setHeader("access-control-allow-headers", "authorization, content-type");
    res.setHeader("access-control-max-age", "600");
  }
  if (req.method === "OPTIONS") return void res.writeHead(204).end();

  const abort = new AbortController();
  res.on("close", () => abort.abort());
  void (async () => {
    const ip = createHmac("sha256", "local-ip-key").update(req.socket.remoteAddress ?? "").digest("hex");
    const headers: Record<string, string> = await signedHeaders(secret, Date.now(), {
      method: req.method ?? "",
      path: req.url ?? "",
      ip,
      segment: "",
    });
    if (req.headers.authorization) headers[HEADER.authorization] = req.headers.authorization;
    const hasBody = req.method === "POST" || req.method === "PUT";
    const upstream = await fetch(target, {
      method: "POST",
      headers,
      body: hasBody ? (Readable.toWeb(req) as ReadableStream) : undefined,
      duplex: "half",
      signal: abort.signal,
    } as RequestInit);
    if (!upstream.headers.has("x-relay")) throw new Error(`nền tảng trả ${upstream.status}`);
    for (const name of ["content-type", "x-accel-buffering"]) {
      const value = upstream.headers.get(name);
      if (value) res.setHeader(name, value);
    }
    res.writeHead(upstream.status);
    if (!upstream.body) return void res.end();
    Readable.fromWeb(upstream.body as never)
      .on("error", () => res.destroy())
      .pipe(res);
  })().catch((error: unknown) => {
    if (abort.signal.aborted) return;
    console.error("gateway:", error instanceof Error ? error.message : "unknown");
    if (res.headersSent) return void res.destroy();
    res.writeHead(500, { "content-type": "application/json" }).end('{"error":"internal"}');
  });
}).listen(Number(process.env.PORT ?? 8790), "127.0.0.1");
