// Lời gọi /v1 dùng chung cho các kịch bản.
import { randomUUID } from "node:crypto";
import { expect } from "vitest";
import type { Target } from "./target.ts";

export const DAY_MS = 24 * 60 * 60 * 1000;
export const KIB = 1024;
/** Chuỗi base64 hợp lệ; máy chủ không giải mã. */
export const CT = "AAECAwQFBgcICQoLDA0ODw==";
export const ct = (length: number) => "A".repeat(length);
export const attemptId = () => randomUUID();

export interface CallOptions {
  token?: string;
  /** Object thì gửi dạng JSON; chuỗi thì gửi nguyên văn. */
  body?: unknown;
  headers?: Record<string, string>;
}

export async function call(t: Target, method: string, path: string, options: CallOptions = {}) {
  const headers: Record<string, string> = { ...options.headers };
  if (options.token !== undefined) headers.authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const res = await fetch(`${t.baseUrl}${path}`, {
    method,
    headers,
    body: typeof options.body === "string" || options.body === undefined ? options.body : JSON.stringify(options.body),
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, json: (text ? JSON.parse(text) : undefined) as unknown };
}

export async function expectError(result: ReturnType<typeof call>, status: number, code: string) {
  const res = await result;
  expect({ status: res.status, body: res.json }).toEqual({ status, body: { error: code } });
}

export interface Created {
  session_id: string;
  teacher_token: string;
  join_url_base: string;
  expires_at: string;
}

export async function createBody(t: Target, extra: Record<string, unknown> = {}) {
  return { exam_ciphertext: CT, ends_at: new Date((await t.now()) + 60 * 60 * 1000).toISOString(), ...extra };
}

export async function create(t: Target, extra: Record<string, unknown> = {}) {
  const res = await call(t, "POST", "/v1/sessions", { body: await createBody(t, extra) });
  expect(res.status, res.text).toBe(200);
  const made = res.json as Created;
  const path = `/v1/sessions/${made.session_id}`;
  return {
    ...made,
    path,
    put: (id: string, seq: number, more: { submitted?: boolean; ciphertext?: string } = {}) =>
      call(t, "PUT", `${path}/attempts/${id}`, { body: { seq, submitted: false, ciphertext: CT, ...more } }),
    read: () => call(t, "GET", path),
    teacher: (method: string, action: string, body?: unknown) =>
      call(t, method, action ? `${path}/${action}` : path, { token: made.teacher_token, body }),
  };
}
export type Session = Awaited<ReturnType<typeof create>>;

export interface Pulled {
  items: { attempt_id: string; seq: number; submitted: boolean; ciphertext: string; rev: number }[];
  cursor: string;
}
export async function pull(session: Session, after = "0") {
  const res = await session.teacher("GET", `attempts?after=${after}`);
  expect(res.status, res.text).toBe(200);
  return res.json as Pulled;
}

export interface Counts {
  joined: number;
  submitted: number;
}

/** Đọc SSE. Bản mới được gộp sự kiện và gửi dòng chú thích, nên chỉ chờ tới khi số đếm đạt giá trị cần. */
export async function live(t: Target, session: Session) {
  const controller = new AbortController();
  const res = await fetch(`${t.baseUrl}${session.path}/live`, {
    headers: { authorization: `Bearer ${session.teacher_token}` },
    signal: controller.signal,
  });
  const reader = res.ok ? res.body!.getReader() : undefined;
  const decoder = new TextDecoder();
  let buffer = "";
  let pending: ReturnType<NonNullable<typeof reader>["read"]> | undefined;

  /** Trả đoạn dữ liệu kế tiếp, hoặc ném lỗi khi quá hạn. */
  const read = async (deadline: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("SSE: quá hạn chờ")), Math.max(0, deadline - Date.now()));
    });
    try {
      pending ??= reader!.read();
      const chunk = await Promise.race([pending, late]);
      pending = undefined;
      return chunk;
    } finally {
      clearTimeout(timer);
    }
  };

  const events = () => {
    const blocks = buffer.split("\n\n");
    buffer = blocks.pop()!;
    return blocks.flatMap((block) =>
      block.split("\n").flatMap((line) => (line.startsWith("data:") ? [JSON.parse(line.slice(5)) as Counts] : [])),
    );
  };

  return {
    res,
    /** Chờ sự kiện mang đúng số đếm này. */
    async waitFor(expected: Counts, timeoutMs: number) {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        for (const counts of events()) {
          if (counts.joined === expected.joined && counts.submitted === expected.submitted) return;
        }
        const { done, value } = await read(deadline);
        if (done) throw new Error("SSE: luồng đóng trước khi có số đếm cần");
        buffer += decoder.decode(value, { stream: true });
      }
    },
    /** Chờ luồng kết thúc êm; luồng bị cắt bằng lỗi thì ném lỗi. */
    async ended(timeoutMs: number) {
      const deadline = Date.now() + timeoutMs;
      while (!(await read(deadline)).done);
    },
    close: () => controller.abort(),
  };
}
