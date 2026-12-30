import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createHandler, type HandlerOptions } from "../../../supabase/functions/relay/handler.ts";
import { signedHeaders } from "../../../supabase/functions/relay/signature.ts";

const SECRET = "s".repeat(32);
const CT = "AAECAwQFBgcICQoLDA0ODw==";
const ID = "a".repeat(22);
const ATTEMPT = "11111111-2222-4333-8444-555555555555";

type Reply = object | Error | (() => object);
/** DB giả: mỗi hàm SQL có một câu trả lời (hoặc danh sách câu trả lời, câu cuối lặp lại). */
function setup(replies: Record<string, Reply | Reply[]> = {}, more: Partial<HandlerOptions> = {}) {
  const calls: [string, unknown[]][] = [];
  const logs: string[] = [];
  let time = 1_800_000_000_000;
  const handler = createHandler({
    secret: SECRET,
    publicWebUrl: "https://web.example.test/",
    now: () => time,
    log: (line) => logs.push(line),
    pollMs: 10,
    keepaliveMs: 25,
    segmentMs: 80,
    db: async (name, ...args) => {
      calls.push([name, args]);
      let reply = replies[name] ?? {};
      if (Array.isArray(reply)) reply = reply.length > 1 ? reply.shift()! : reply[0]!;
      if (reply instanceof Error) throw reply;
      return (typeof reply === "function" ? reply() : reply) as Record<string, unknown>;
    },
    ...more,
  });
  const send = async (
    method: string,
    path: string,
    options: { body?: string | Uint8Array<ArrayBuffer>; token?: string; segment?: string; signal?: AbortSignal } = {},
  ) => {
    const headers = new Headers(await signedHeaders(SECRET, time, { method, path, ip: "f".repeat(64), segment: options.segment ?? "" }));
    if (options.token !== undefined) headers.set("x-relay-authorization", `Bearer ${options.token}`);
    return handler(new Request("http://fn/relay", { method: "POST", headers, body: options.body, signal: options.signal }));
  };
  return { handler, send, calls, logs, names: () => calls.map(([n]) => n), tick: (ms: number) => (time += ms) };
}
const route = (name: string, kind = "quiz") => ({ admit: name === "create" ? { route: name } : { route: name, kind } });
const answer = async (res: Response) => ({ status: res.status, body: JSON.parse((await res.text()) || "null") as unknown });

describe("chỉ nhận yêu cầu từ cổng", () => {
  it("gọi thẳng, tự thêm X-Forwarded-For: 404 và không truy vấn", async () => {
    const t = setup();
    const res = await t.handler(new Request("http://fn/relay", { method: "POST", headers: { "x-forwarded-for": "203.0.113.9" }, body: "{}" }));
    expect(await answer(res)).toEqual({ status: 404, body: { error: "not_found" } });
    expect(t.calls).toEqual([]);
  });
  it("phản hồi có header chung và dấu nhận biết của hàm, cả khi lỗi", async () => {
    const t = setup();
    const res = await t.handler(new Request("http://fn/relay"));
    expect(Object.fromEntries(res.headers)).toMatchObject({ "cache-control": "no-store", "x-content-type-options": "nosniff", vary: "origin", "x-relay": "1" });
  });
});

describe("định tuyến", () => {
  it("admit nhận các đoạn đường dẫn, băm mã giáo viên và IP của cổng", async () => {
    const t = setup({ ...route("put"), put_attempt: { stored_seq: 1 } });
    await t.send("PUT", `/v1/sessions/${ID}/attempts/${ATTEMPT}?x=1`, { token: "abc", body: JSON.stringify({ seq: 1, submitted: false, ciphertext: CT }) });
    expect(t.calls[0]).toEqual(["admit", ["PUT", true, ID, "attempts", ATTEMPT, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", "f".repeat(64)]]);
    expect(t.calls[1]).toEqual(["put_attempt", [ID, ATTEMPT, 1, false, CT]]);
  });
  it("đường dẫn thiếu đoạn là null, sai dạng thì path_ok = false", async () => {
    const t = setup({ admit: { error: "not_found" } });
    await t.send("GET", "/v1/sessions");
    await t.send("GET", "/v1/khac");
    await t.send("GET", `/v1/sessions/${ID}/a/b/c`);
    expect(t.calls.map(([, a]) => a.slice(1, 6))).toEqual([
      [true, null, null, null, null],
      [false, null, null, null, null],
      [false, ID, "a", "b", null],
    ]);
  });
  it.each([
    ["invalid_request", 400], ["unauthorized", 401], ["not_found", 404], ["session_closed", 409],
    ["rate_limited", 429], ["relay_full", 503], ["storage_full", 507],
  ])("lỗi %s của SQL thành %i", async (code, status) => {
    const t = setup({ admit: { error: code } });
    expect(await answer(await t.send("GET", `/v1/sessions/${ID}`))).toEqual({ status, body: { error: code } });
  });
  it("admit từ chối thì không đọc thân", async () => {
    const t = setup({ admit: { error: "unauthorized" } });
    const res = await t.send("POST", `/v1/sessions/${ID}/ack`, { body: "khong phai json" });
    expect(res.status).toBe(401);
    expect(t.names()).toEqual(["admit"]);
  });
});

describe("thân yêu cầu", () => {
  const sized = (bytes: number) => JSON.stringify({ seq: 1, submitted: true, ciphertext: CT }).padEnd(bytes, " ");
  it.each([["quiz", 64 * 1024], ["scan", 128 * 1024]])("bài %s: đúng %i byte được nhận, thêm một byte thì 413", async (kind, limit) => {
    const t = setup({ ...route("put", kind), put_attempt: { stored_seq: 1 } });
    const path = `/v1/sessions/${ID}/attempts/${ATTEMPT}`;
    expect((await t.send("PUT", path, { body: sized(limit) })).status).toBe(200);
    expect(await answer(await t.send("PUT", path, { body: sized(limit + 1) }))).toEqual({ status: 413, body: { error: "too_large" } });
  });
  // Cơ sở dữ liệu nhận bản mã tới 8 MiB, nên hạn của đề, đáp án và ack chỉ được giữ ở hàm này.
  it.each([
    ["đề", "create", "/v1/sessions", 2 * 1024 * 1024, { exam_ciphertext: CT, ends_at: "2027-01-01T00:00:00Z" }, "create_session"],
    ["đáp án", "reveal", `/v1/sessions/${ID}/reveal`, 2 * 1024 * 1024, { reveal_ciphertext: CT }, "set_reveal"],
    ["ack", "ack", `/v1/sessions/${ID}/ack`, 64 * 1024, { attempt_ids: [] }, "ack_attempts"],
  ])("%s: đúng hạn được nhận, thêm một byte thì 413 và không lưu", async (_, name, path, limit, body, fn) => {
    const t = setup({ ...route(name), create_session: { expires_at: "2027-01-01T00:00:00.000Z" } });
    expect((await t.send("POST", path, { body: JSON.stringify(body).padEnd(limit, " ") })).status).toBe(200);
    const res = await t.send("POST", path, { body: JSON.stringify(body).padEnd(limit + 1, " ") });
    expect(await answer(res)).toEqual({ status: 413, body: { error: "too_large" } });
    expect(t.names().filter((n) => n === fn)).toHaveLength(1);
  });
  it.each(["x", "[]", "null", "", '{"seq":-1,"submitted":true,"ciphertext":"AAAA"}', '{"seq":"1","submitted":true,"ciphertext":"AAAA"}',
    '{"seq":1,"ciphertext":"AAAA"}', '{"seq":1,"submitted":true,"ciphertext":"a b "}'])("thân %j: 400, không gọi hàm lưu", async (body) => {
    const t = setup(route("put"));
    expect((await t.send("PUT", `/v1/sessions/${ID}/attempts/${ATTEMPT}`, { body })).status).toBe(400);
    expect(t.names()).toEqual(["admit"]);
  });
  it("UTF-8 hỏng: 400", async () => {
    const t = setup(route("ack"));
    expect((await t.send("POST", `/v1/sessions/${ID}/ack`, { body: new Uint8Array([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d]) })).status).toBe(400);
  });
  it("phiên quét bắt buộc submitted", async () => {
    const t = setup(route("put", "scan"));
    const body = JSON.stringify({ seq: 1, submitted: false, ciphertext: CT });
    expect((await t.send("PUT", `/v1/sessions/${ID}/attempts/${ATTEMPT}`, { body })).status).toBe(400);
  });
});

describe("thao tác không phải SSE", () => {
  it("tạo phiên: sinh mã, chỉ gửi băm xuống DB, join_url_base theo kind", async () => {
    const t = setup({ ...route("create"), create_session: { expires_at: "2027-01-01T00:00:00.000Z" } });
    for (const [kind, page] of [[undefined, "s"], ["scan", "c"]]) {
      const res = await t.send("POST", "/v1/sessions", { body: JSON.stringify({ exam_ciphertext: CT, ends_at: "2027-01-01T00:00:00+07:00", kind }) });
      const body = (await res.json()) as Record<string, string>;
      expect(body).toEqual({ session_id: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/), teacher_token: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
        join_url_base: `https://web.example.test/${page}`, expires_at: "2027-01-01T00:00:00.000Z" });
      const [, args] = t.calls.at(-1)!;
      expect(args).toEqual([body.session_id, expect.stringMatching(/^[0-9a-f]{64}$/), CT, "2026-12-31T17:00:00.000Z", kind ?? "quiz"]);
      expect(JSON.stringify(args)).not.toContain(body.teacher_token);
    }
  });
  it.each([["mai"], [5], ["+275760-01-01T00:00:00Z"]])("ends_at %j không đọc được: SQL nhận null", async (ends_at) => {
    const t = setup({ ...route("create"), create_session: { error: "invalid_request" } });
    expect((await t.send("POST", "/v1/sessions", { body: JSON.stringify({ exam_ciphertext: CT, ends_at }) })).status).toBe(400);
    expect(t.calls.at(-1)![1][3]).toBeNull();
  });
  it("đề không phải bản mã: 400, không gọi create_session", async () => {
    const t = setup(route("create"));
    expect((await t.send("POST", "/v1/sessions", { body: '{"exam_ciphertext":"{\\"q\\":1}"}' })).status).toBe(400);
    expect(t.names()).toEqual(["admit"]);
  });
  it("đọc, kéo (after), công bố, đóng, ack, xoá gọi đúng hàm", async () => {
    const t = setup({
      admit: [{ route: "read" }, { route: "attempts" }, { route: "reveal" }, { route: "close" }, { route: "ack" }, { route: "delete" }],
      read_session: { status: "open" }, list_attempts: { items: [], cursor: "7" }, close_session: { status: "closed" }, ack_attempts: { deleted: 1 },
    });
    const base = `/v1/sessions/${ID}`;
    expect(await answer(await t.send("GET", base))).toEqual({ status: 200, body: { status: "open" } });
    expect(await answer(await t.send("GET", `${base}/attempts?after=7`, { token: "t" }))).toEqual({ status: 200, body: { items: [], cursor: "7" } });
    expect(await answer(await t.send("POST", `${base}/reveal`, { token: "t", body: JSON.stringify({ reveal_ciphertext: CT }) }))).toEqual({ status: 200, body: {} });
    expect(await answer(await t.send("POST", `${base}/close`, { token: "t" }))).toEqual({ status: 200, body: { status: "closed" } });
    expect(await answer(await t.send("POST", `${base}/ack`, { token: "t", body: JSON.stringify({ attempt_ids: [{ attempt_id: ATTEMPT, seq: 2, them: 1 }] }) }))).toEqual({ status: 200, body: { deleted: 1 } });
    const removed = await t.send("DELETE", base, { token: "t" });
    expect([removed.status, await removed.text()]).toEqual([204, ""]);
    const own = t.calls.filter(([n]) => n !== "admit");
    expect(own.map(([n]) => n)).toEqual(["read_session", "list_attempts", "set_reveal", "close_session", "ack_attempts", "delete_session"]);
    expect(own[1]![1][2]).toBe(7);
    expect(JSON.parse(own[4]![1][2] as string)).toEqual([{ attempt_id: ATTEMPT, seq: 2 }]);
  });
  it.each(['{}', '{"attempt_ids":[null]}', '{"attempt_ids":[{"attempt_id":"x","seq":1}]}'])("ack %s: 400", async (body) => {
    const t = setup(route("ack"));
    expect((await t.send("POST", `/v1/sessions/${ID}/ack`, { body })).status).toBe(400);
  });
});

describe("nhật ký", () => {
  const body = JSON.stringify({ seq: 1, submitted: true, ciphertext: CT });
  const path = `/v1/sessions/${ID}/attempts/${ATTEMPT}`;
  it("nộp thành công không ghi dòng nào", async () => {
    const t = setup({ ...route("put"), put_attempt: { stored_seq: 1 } });
    await t.send("PUT", path, { body });
    expect(t.logs).toEqual([]);
  });
  it("lỗi DB: 500 internal, chỉ ghi tên loại lỗi", async () => {
    const error = Object.assign(new Error(`lỗi ở ${CT} ${ID}`), { name: "PostgresError", parameters: [CT] });
    const t = setup({ ...route("put"), put_attempt: error });
    expect(await answer(await t.send("PUT", path, { body }))).toEqual({ status: 500, body: { error: "internal" } });
    expect(t.logs).toEqual(["relay: request failed: PostgresError"]);
  });
  it("storage_full ghi tối đa một lần mỗi phút", async () => {
    const t = setup({ ...route("put"), put_attempt: { error: "storage_full" } });
    await t.send("PUT", path, { body });
    await t.send("PUT", path, { body });
    expect(t.logs).toEqual(["relay: request failed: storage_full"]);
    t.tick(60_000);
    await t.send("PUT", path, { body });
    expect(t.logs).toHaveLength(2);
  });
  it("mã của hàm không đọc khóa quản trị mà nền tảng đặt sẵn", () => {
    const dir = new URL("../../../supabase/functions/relay/", import.meta.url);
    for (const file of readdirSync(dir)) expect(readFileSync(new URL(file, dir), "utf8")).not.toMatch(/SUPABASE_DB_URL|SERVICE_ROLE|SECRET_KEY/);
  });
});
