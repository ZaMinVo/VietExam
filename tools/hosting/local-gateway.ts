// Chạy cổng Netlify thật (netlify/edge-functions/relay-gateway.ts) bằng Node, trước hàm `/v1` của
// `supabase functions serve`. Chỉ để chạy tại máy.
//   RELAY_FUNCTION_URL  RELAY_GATEWAY_SECRET  [RELAY_IP_HASH_KEY]  [PORT=8790]  [ALLOWED_ORIGINS=a,b]
import { createServer } from "node:http";
import { Readable, pipeline } from "node:stream";
import { createGateway } from "../../netlify/edge-functions/relay-gateway.ts";

const secret = process.env.RELAY_GATEWAY_SECRET;
if (!secret) throw new Error("thiếu RELAY_GATEWAY_SECRET");
const gateway = createGateway({
  functionUrl: process.env.RELAY_FUNCTION_URL ?? "http://127.0.0.1:54321/functions/v1/relay",
  secret,
  ipHashKey: process.env.RELAY_IP_HASH_KEY ?? "local-only-ip-hash-key-not-a-secret",
  allowedOrigins: process.env.ALLOWED_ORIGINS ?? "app://vietexam",
});

createServer((req, res) => {
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  const headers = new Headers();
  for (const [name, value] of Object.entries(req.headers)) if (typeof value === "string") headers.set(name, value);
  const hasBody = req.method === "POST" || req.method === "PUT";
  void (async () => {
    const request = new Request(`http://gateway.local${req.url ?? "/"}`, {
      method: req.method ?? "GET",
      headers,
      body: hasBody ? (Readable.toWeb(req) as ReadableStream) : null,
      signal: abort.signal,
      ...(hasBody && { duplex: "half" }),
    });
    const response = await gateway(request, req.socket.remoteAddress ?? "");
    res.writeHead(response.status, Object.fromEntries(response.headers));
    if (!response.body) return void res.end();
    // pipeline: khách đóng thì hủy luồng của cổng; luồng lỗi thì cắt kết nối của khách.
    pipeline(Readable.fromWeb(response.body as never), res, () => {});
  })().catch(() => res.destroy());
}).listen(Number(process.env.PORT ?? 8790), "127.0.0.1");
