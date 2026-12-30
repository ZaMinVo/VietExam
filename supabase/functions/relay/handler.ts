// Hàm `/v1` trên Supabase. Mọi dữ liệu vào đều không tin cậy.
// Không bao giờ ghi thân, bản mã, mã phiên, mã lượt, mã giáo viên hay IP vào nhật ký: chỉ tên loại lỗi.
import type { Db } from "./db.ts";
import { Rejected, invalid, readBody, reply } from "./http.ts";
import { live, type LiveTiming } from "./live.ts";
import { HEADER, hex, verify, type Signed } from "./signature.ts";

const MAX_ATTEMPT_BYTES = 64 * 1024;
const MAX_EXAM_BYTES = 2 * 1024 * 1024;
const MAX_SCAN_BYTES = 128 * 1024;

const ATTEMPT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const ciphertext = (value: unknown): string => {
  if (typeof value !== "string" || value.length % 4 || !BASE64.test(value)) throw invalid();
  return value;
};
const sequence = (value: unknown): number => {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) throw invalid();
  return value;
};
/** NULL khi không đọc được hoặc ngoài khoảng Postgres nhận; SQL trả invalid_request. */
const instant = (value: unknown): string | null => {
  const ms = typeof value === "string" ? Date.parse(value) : NaN;
  const iso = Number.isFinite(ms) ? new Date(ms).toISOString() : "";
  return /^\d{4}-/.test(iso) ? iso : null;
};
const sha256 = async (text: string) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
const random = (bytes: number) =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(bytes))))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

export interface HandlerOptions extends Partial<LiveTiming> {
  db: Db;
  /** RELAY_GATEWAY_SECRET */
  secret: string;
  /** PUBLIC_WEB_URL */
  publicWebUrl: string;
  now?: () => number;
  log?: (line: string) => void;
}

export function createHandler(options: HandlerOptions): (request: Request) => Promise<Response> {
  const { secret, now = Date.now } = options;
  // Khóa rỗng hay quá ngắn thì chữ ký không bảo vệ được gì: không chạy.
  if (secret.length < 32) throw new Error("RELAY_GATEWAY_SECRET phải dài ít nhất 32 ký tự");
  const webUrl = options.publicWebUrl.replace(/\/+$/, "");
  if (!webUrl) throw new Error("thiếu PUBLIC_WEB_URL");
  const timing = { pollMs: options.pollMs ?? 2_000, keepaliveMs: options.keepaliveMs ?? 5_000, segmentMs: options.segmentMs ?? 120_000 };
  const log = options.log ?? ((line: string) => console.error(line));
  const report = (name: string) => log(`relay: request failed: ${name}`);
  const logError = (error: unknown) => report(error instanceof Error ? error.name : "unknown");
  let quietUntil = 0;

  /** Gọi một hàm SQL; hàm từ chối thì ném Rejected. */
  const db: Db = async (name, ...args) => {
    const result = await options.db(name, ...args);
    if (typeof result.error === "string") throw new Rejected(result.error);
    return result;
  };

  async function route(request: Request, signed: Signed): Promise<Response> {
    const { method } = signed;
    const [path = "", query = ""] = signed.path.split("?", 2);
    const [root, version, collection, id, action, attemptId, extra] = path.split("/");
    const header = request.headers.get(HEADER.authorization);
    const token = header === null ? null : await sha256(header.startsWith("Bearer ") ? header.slice(7) : "");
    const pathOk = root === "" && version === "v1" && collection === "sessions" && extra === undefined;
    const admitted = await db("admit", method, pathOk, id ?? null, action ?? null, attemptId ?? null, token, signed.ip);

    switch (admitted.route) {
      case "create": {
        const body = await readBody(request, MAX_EXAM_BYTES);
        const exam = ciphertext(body.exam_ciphertext);
        const kind = body.kind === undefined ? "quiz" : typeof body.kind === "string" ? body.kind : "";
        const session_id = random(16);
        const teacher_token = random(32);
        const { expires_at } = await db("create_session", session_id, await sha256(teacher_token), exam, instant(body.ends_at), kind === "quiz" || kind === "scan" ? kind : "");
        const join_url_base = `${webUrl}/${kind === "scan" ? "c" : "s"}`;
        return reply(200, { session_id, teacher_token, join_url_base, expires_at });
      }
      case "put": {
        const scan = admitted.kind === "scan";
        const body = await readBody(request, scan ? MAX_SCAN_BYTES : MAX_ATTEMPT_BYTES);
        const seq = sequence(body.seq);
        // Phiếu quét không có bản nháp, và chỉ bản đã nộp mới ack rồi xóa được.
        if (typeof body.submitted !== "boolean" || (scan && !body.submitted)) throw invalid();
        return reply(200, await db("put_attempt", id, attemptId, seq, body.submitted, ciphertext(body.ciphertext)));
      }
      case "read":
        return reply(200, await db("read_session", id));
      case "attempts": {
        const after = /(?:^|&)after=(\d{1,15})(?:&|$)/.exec(query)?.[1];
        return reply(200, await db("list_attempts", id, token, Number(after ?? 0)));
      }
      case "ack": {
        const { attempt_ids } = await readBody(request, MAX_ATTEMPT_BYTES);
        if (!Array.isArray(attempt_ids)) throw invalid();
        const acked = attempt_ids.map((entry: unknown) => {
          const { attempt_id, seq } = (entry ?? {}) as { attempt_id?: unknown; seq?: unknown };
          if (typeof attempt_id !== "string" || !ATTEMPT_ID.test(attempt_id)) throw invalid();
          return { attempt_id, seq: sequence(seq) };
        });
        // Chuỗi JSON; db.ts ép sang jsonb.
        return reply(200, await db("ack_attempts", id, token, JSON.stringify(acked)));
      }
      case "reveal": {
        const body = await readBody(request, MAX_EXAM_BYTES);
        return reply(200, await db("set_reveal", id, token, ciphertext(body.reveal_ciphertext)));
      }
      case "close":
        return reply(200, await db("close_session", id, token));
      case "delete":
        await db("delete_session", id, token);
        return reply(204);
      case "live":
        return live(options.db, timing, logError, request, id!, token, signed.segment);
      default:
        throw new Error("unknown route");
    }
  }

  return async (request) => {
    try {
      // Chữ ký được kiểm trước mọi thứ chạm cơ sở dữ liệu.
      const signed = request.method === "POST" ? await verify(secret, now(), request.headers) : null;
      if (!signed) throw new Rejected("not_found");
      return await route(request, signed);
    } catch (error) {
      if (!(error instanceof Rejected)) {
        logError(error);
        return reply(500, { error: "internal" });
      }
      // Người vận hành cần biết kho đầy, mỗi phút một lần là đủ.
      if (error.status === 507 && quietUntil <= now()) {
        quietUntil = now() + 60_000;
        report(error.message);
      }
      return reply(error.status, { error: error.message });
    }
  };
}
