// Chữ ký của cổng (design D1): HMAC-SHA256(khóa cổng, thời điểm | phương thức | đường dẫn | IP băm | đoạn SSE).
// Cổng Netlify dùng signedHeaders, hàm dùng verify. Chỉ dùng Web Crypto để chạy được ở Deno, Netlify và Node.

export const SIGNATURE_TTL_MS = 60_000;

export const HEADER = {
  method: "x-relay-method",
  /** Đường dẫn gốc, gồm cả query. */
  path: "x-relay-path",
  /** HMAC hex của IP khách; cổng không gửi IP gốc. */
  ip: "x-relay-ip",
  /** Rỗng ở đoạn đầu của luồng đếm; ở đoạn nối tiếp là `rev` cuối đã nhận. */
  segment: "x-relay-segment",
  timestamp: "x-relay-timestamp",
  signature: "x-relay-signature",
  /** Nguyên văn header Authorization của khách. */
  authorization: "x-relay-authorization",
} as const;

export interface Signed {
  method: string;
  path: string;
  ip: string;
  segment: string;
}

const encoder = new TextEncoder();
const hmacKey = (secret: string) =>
  crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
export const hex = (buffer: ArrayBuffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
// Header không chứa được ký tự xuống dòng, nên các trường không lẫn vào nhau.
const message = (timestamp: string, r: Signed) => encoder.encode([timestamp, r.method, r.path, r.ip, r.segment].join("\n"));

export async function signedHeaders(secret: string, now: number, request: Signed): Promise<Record<string, string>> {
  const timestamp = String(now);
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), message(timestamp, request));
  return {
    [HEADER.method]: request.method,
    [HEADER.path]: request.path,
    [HEADER.ip]: request.ip,
    [HEADER.segment]: request.segment,
    [HEADER.timestamp]: timestamp,
    [HEADER.signature]: hex(signature),
  };
}

/** Nội dung đã ký nếu chữ ký đúng và còn hạn, ngược lại null. */
export async function verify(secret: string, now: number, headers: Headers): Promise<Signed | null> {
  const method = headers.get(HEADER.method);
  const path = headers.get(HEADER.path);
  const ip = headers.get(HEADER.ip);
  const segment = headers.get(HEADER.segment) ?? "";
  const timestamp = headers.get(HEADER.timestamp) ?? "";
  const signature = headers.get(HEADER.signature) ?? "";
  if (!method || !path || !ip || !/^[0-9a-f]{64}$/.test(ip) || !/^\d{0,16}$/.test(segment)) return null;
  if (!/^\d{1,16}$/.test(timestamp) || !(Math.abs(now - Number(timestamp)) <= SIGNATURE_TTL_MS)) return null;
  if (!/^[0-9a-f]{64}$/.test(signature)) return null;
  const bytes = Uint8Array.from(signature.match(/../g)!, (pair) => parseInt(pair, 16));
  const signed = { method, path, ip, segment };
  return (await crypto.subtle.verify("HMAC", await hmacKey(secret), bytes, message(timestamp, signed))) ? signed : null;
}
