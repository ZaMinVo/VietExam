// Dạng phản hồi và đọc thân, giống apps/relay.

const STATUS: Record<string, number> = {
  invalid_request: 400,
  unauthorized: 401,
  not_found: 404,
  session_closed: 409,
  too_large: 413,
  rate_limited: 429,
  internal: 500,
  relay_full: 503,
  storage_full: 507,
};

export class Rejected extends Error {
  readonly status: number;
  constructor(code: string) {
    super(code);
    this.status = STATUS[code] ?? 500;
  }
}
export const invalid = () => new Rejected("invalid_request");

/** `x-relay` là dấu để cổng phân biệt phản hồi của hàm với lỗi của nền tảng. */
export const COMMON_HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff", vary: "origin", "x-relay": "1" };

export const reply = (status: number, body?: unknown) =>
  new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: body === undefined ? COMMON_HEADERS : { ...COMMON_HEADERS, "content-type": "application/json" },
  });

/** Đọc một object JSON không quá `limit` byte. */
export async function readBody(request: Request, limit: number): Promise<Record<string, unknown>> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let size = 0;
  let failed: Rejected | undefined;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    // Vẫn đọc hết để khách nhận được câu trả lời.
    if (size > limit) failed ??= new Rejected("too_large");
    if (failed) continue;
    try {
      text += decoder.decode(value, { stream: true });
    } catch {
      failed = invalid();
    }
  }
  if (failed) throw failed;
  let value: unknown;
  try {
    value = JSON.parse(text + decoder.decode());
  } catch {
    throw invalid();
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
  return value as Record<string, unknown>;
}
