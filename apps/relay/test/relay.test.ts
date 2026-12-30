import { Buffer } from "node:buffer";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseAllowedOrigins, parseStoredBytes, startRelay, type Relay, type RelayOptions } from "../src/server.ts";

interface Reply {
  status: number;
  headers: { get: (name: string) => string | null };
  json: () => Promise<Record<string, unknown>>;
  body: { getReader: () => { read: () => Promise<{ value?: Uint8Array; done: boolean }>; cancel: () => Promise<void> } };
}
declare const fetch: (url: string, init?: object) => Promise<Reply>;
declare const TextDecoder: new () => { decode: (b?: Uint8Array) => string };

const HOUR = 3_600_000;
const attempt = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
let now: number;
let dir: string;
let relay: Relay;

async function start(options: Partial<RelayOptions> = {}) {
  relay = await startRelay({ database: join(dir, "relay.sqlite"), port: 0, now: () => now, ...options });
}
beforeEach(async () => {
  now = Date.parse("2026-12-23T00:00:00Z");
  dir = mkdtempSync(join(tmpdir(), "relay-"));
  await start();
});
afterEach(async () => {
  await relay.close();
  rmSync(dir, { recursive: true, force: true });
});

const call = (method: string, path: string, body?: unknown, token?: string, headers: object = {}) =>
  fetch(`http://127.0.0.1:${relay.port}/v1${path}`, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
async function createSession(endsIn = HOUR) {
  const res = await call("POST", "/sessions", { exam_ciphertext: "ZXhhbQ==", ends_at: new Date(now + endsIn).toISOString() });
  expect(res.status).toBe(200);
  return (await res.json()) as { session_id: string; teacher_token: string; join_url_base: string; expires_at: string };
}
const put = (session: string, n: number, seq: number, submitted = false, ciphertext = "Ym9keQ==") =>
  call("PUT", `/sessions/${session}/attempts/${attempt(n)}`, { seq, submitted, ciphertext });
const pull = async (s: { session_id: string; teacher_token: string }, after = "") =>
  (await (await call("GET", `/sessions/${s.session_id}/attempts${after && `?after=${after}`}`, undefined, s.teacher_token)).json()) as {
    items: { attempt_id: string; seq: number; submitted: boolean; ciphertext: string; rev: number }[];
    cursor: string;
  };
const rows = (table: "sessions" | "attempts" | "seen") => {
  const db = new DatabaseSync(join(dir, "relay.sqlite"));
  const count = (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
  db.close();
  return count;
};

describe("relay: plan 2.1 acceptance", () => {
  it("stores one record when the same snapshot is sent five times", async () => {
    const s = await createSession();
    for (let i = 0; i < 5; i++) {
      const res = await put(s.session_id, 1, 3);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ stored_seq: 3 });
    }
    expect(rows("attempts")).toBe(1);
    expect((await pull(s)).items).toEqual([{ attempt_id: attempt(1), seq: 3, submitted: false, ciphertext: "Ym9keQ==", rev: 1 }]);
  });

  it("deletes a submitted record on ack, keeps newer ones, and a late resend does not bring it back", async () => {
    const s = await createSession();
    await put(s.session_id, 1, 2, true);
    await put(s.session_id, 2, 1, false);
    await put(s.session_id, 3, 5, true);
    const ack = await call("POST", `/sessions/${s.session_id}/ack`, {
      attempt_ids: [{ attempt_id: attempt(1), seq: 2 }, { attempt_id: attempt(2), seq: 1 }, { attempt_id: attempt(3), seq: 4 }],
    }, s.teacher_token);
    expect(await ack.json()).toEqual({ deleted: 1 });
    expect((await pull(s)).items.map((i) => i.attempt_id)).toEqual([attempt(2), attempt(3)]);
    expect(await (await put(s.session_id, 1, 2, true)).json()).toEqual({ stored_seq: 2 });
    expect(rows("attempts")).toBe(2);
  });

  it("hard deletes a session and everything in it after 24 hours", async () => {
    const s = await createSession();
    await put(s.session_id, 1, 1);
    expect(s.expires_at).toBe("2026-12-24T00:00:00.000Z");
    now += 24 * HOUR - 1;
    relay.sweep();
    expect(rows("sessions")).toBe(1);
    now += 1;
    expect((await call("GET", `/sessions/${s.session_id}`)).status).toBe(404);
    relay.sweep();
    expect([rows("sessions"), rows("attempts"), rows("seen")]).toEqual([0, 0, 0]);
  });

  it("also deletes sessions that expired while the relay was down", async () => {
    await createSession();
    await relay.close();
    now += 25 * HOUR;
    await start();
    expect(rows("sessions")).toBe(0);
  });
});

describe("relay: protocol", () => {
  it("keeps the highest seq and pages changes by cursor", async () => {
    const s = await createSession();
    await put(s.session_id, 1, 4, false, "bmV3");
    expect(await (await put(s.session_id, 1, 2, false, "b2xk")).json()).toEqual({ stored_seq: 4 });
    const first = await pull(s);
    expect(first.items).toMatchObject([{ seq: 4, ciphertext: "bmV3" }]);
    expect((await pull(s, first.cursor)).items).toEqual([]);
    await put(s.session_id, 1, 6, true);
    expect((await pull(s, first.cursor)).items).toMatchObject([{ seq: 6, submitted: true }]);
  });

  it("gives each item its own rev, so a reader can resume after any one of them", async () => {
    const s = await createSession();
    for (const n of [1, 2, 3]) await put(s.session_id, n, 1, true);
    const all = await pull(s);
    const revs = all.items.map((i) => i.rev);
    expect(revs.every((rev, i) => Number.isSafeInteger(rev) && rev > (revs[i - 1] ?? 0))).toBe(true);
    expect(all.cursor).toBe(String(revs.at(-1)));
    for (const [i, rev] of revs.entries()) {
      const rest = await pull(s, String(rev));
      expect(rest.items).toEqual(all.items.slice(i + 1));
      expect(rest.cursor).toBe(all.cursor);
    }

    // Acking some leaves the others with the rev they had.
    await call("POST", `/sessions/${s.session_id}/ack`, { attempt_ids: [{ attempt_id: attempt(2), seq: 1 }] }, s.teacher_token);
    expect((await pull(s)).items).toEqual([all.items[0], all.items[2]]);
    expect((await pull(s, String(revs[0]))).items).toEqual([all.items[2]]);
  });

  it("moves a newer snapshot past every rev already handed out", async () => {
    const s = await createSession();
    await put(s.session_id, 1, 1);
    await put(s.session_id, 2, 1);
    const before = await pull(s);
    await put(s.session_id, 1, 2);
    const after = await pull(s);
    expect(after.items.map((i) => i.attempt_id)).toEqual([attempt(2), attempt(1)]);
    expect(after.items[1]!.rev).toBeGreaterThan(Number(before.cursor));
    expect(after.cursor).toBe(String(after.items[1]!.rev));
  });

  it("serves the exam, then the reveal, and refuses new work once closed or past ends_at", async () => {
    const s = await createSession();
    const get = async () => (await call("GET", `/sessions/${s.session_id}`)).json();
    expect(await get()).toEqual({ status: "open", exam_ciphertext: "ZXhhbQ==", reveal_ciphertext: null });
    await put(s.session_id, 1, 1);
    expect((await call("POST", `/sessions/${s.session_id}/close`, {}, s.teacher_token)).status).toBe(200);
    expect((await put(s.session_id, 1, 2)).status).toBe(409);
    expect((await put(s.session_id, 2, 1)).status).toBe(409);
    // Already stored: a student whose reply got lost is told it arrived.
    expect((await put(s.session_id, 1, 1)).status).toBe(200);
    await call("POST", `/sessions/${s.session_id}/reveal`, { reveal_ciphertext: "a2V5" }, s.teacher_token);
    expect(await get()).toEqual({ status: "closed", exam_ciphertext: "ZXhhbQ==", reveal_ciphertext: "a2V5" });

    const timed = await createSession(HOUR);
    now += HOUR;
    expect((await put(timed.session_id, 1, 1)).status).toBe(409);
  });

  it("allows closing a session repeatedly and returns 404 not_found for an unknown session", async () => {
    const s = await createSession();
    const first = await call("POST", `/sessions/${s.session_id}/close`, {}, s.teacher_token);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ status: "closed" });

    const second = await call("POST", `/sessions/${s.session_id}/close`, {}, s.teacher_token);
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ status: "closed" });

    const missing = await call("POST", "/sessions/unknown-session-id/close", {}, s.teacher_token);
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: "not_found" });
  });

  it("deletes a whole session on request", async () => {
    const s = await createSession();
    await put(s.session_id, 1, 1);
    expect((await call("DELETE", `/sessions/${s.session_id}`, undefined, s.teacher_token)).status).toBe(204);
    expect([rows("sessions"), rows("attempts"), rows("seen")]).toEqual([0, 0, 0]);
  });

  it("streams live counts to the teacher", async () => {
    const s = await createSession();
    const res = await call("GET", `/sessions/${s.session_id}/live`, undefined, s.teacher_token);
    expect(res.headers.get("content-type")).toBe("text/event-stream");
    const reader = res.body.getReader();
    const next = async () => new TextDecoder().decode((await reader.read()).value);
    expect(await next()).toBe('data: {"joined":0,"submitted":0}\n\n');
    await put(s.session_id, 1, 1);
    expect(await next()).toBe('data: {"joined":1,"submitted":0}\n\n');
    await put(s.session_id, 1, 2, true);
    expect(await next()).toBe('data: {"joined":1,"submitted":1}\n\n');
    await reader.cancel();
  });
});

describe("relay: security boundaries", () => {
  it("requires the session's own teacher token and stores only its hash", async () => {
    const s = await createSession();
    const other = await createSession();
    for (const [method, path] of [
      ["GET", "attempts"], ["GET", "live"], ["POST", "ack"], ["POST", "reveal"], ["POST", "close"], ["DELETE", ""],
    ] as const) {
      for (const token of [undefined, "nope", other.teacher_token]) {
        const res = await call(method, `/sessions/${s.session_id}${path && `/${path}`}`, method === "POST" ? {} : undefined, token);
        expect(res.status).toBe(401);
      }
    }
    const db = new DatabaseSync(join(dir, "relay.sqlite"));
    expect(JSON.stringify(db.prepare("SELECT * FROM sessions").all())).not.toContain(s.teacher_token);
    db.close();
  });

  it("rejects malformed and oversized input without storing it", async () => {
    const s = await createSession();
    const path = `/sessions/${s.session_id}/attempts/${attempt(1)}`;
    const good = { seq: 1, submitted: false, ciphertext: "Ym9keQ==" };
    for (const body of ["{", "null", "[]", { ...good, seq: -1 }, { ...good, seq: 1.5 }, { ...good, submitted: "yes" },
      { ...good, ciphertext: "plain text!" }, { ...good, ciphertext: "" }]) {
      expect((await call("PUT", path, body)).status).toBe(400);
    }
    expect((await call("PUT", `/sessions/${s.session_id}/attempts/not-a-uuid`, good)).status).toBe(404);
    expect((await call("PUT", path, { ...good, ciphertext: "A".repeat(64 * 1024) })).status).toBe(413);
    expect((await call("POST", "/sessions", { exam_ciphertext: "A".repeat(3 * 1024 * 1024), ends_at: new Date(now + HOUR).toISOString() })).status).toBe(413);
    for (const ends_at of ["soon", new Date(now - 1).toISOString(), new Date(now + 25 * HOUR).toISOString()]) {
      expect((await call("POST", "/sessions", { exam_ciphertext: "ZXhhbQ==", ends_at })).status).toBe(400);
    }
    expect([rows("sessions"), rows("attempts")]).toEqual([1, 0]);
  });

  it("limits request rate per address and per session, and the number of attempts", async () => {
    await relay.close();
    await start({ limits: { perIpPerMinute: 100, perSessionPerMinute: 3, sessionsPerIpPerHour: 2, attemptsPerSession: 1 } });
    const s = await createSession();
    await createSession();
    expect((await call("POST", "/sessions", {})).status).toBe(429);
    expect((await put(s.session_id, 1, 1)).status).toBe(200);
    expect((await put(s.session_id, 2, 1)).status).toBe(429);
    expect((await put(s.session_id, 1, 2)).status).toBe(200);
    expect((await put(s.session_id, 1, 3)).status).toBe(429);
    now += 60_000;
    expect((await put(s.session_id, 1, 3)).status).toBe(200);
  });

  it("allows 60 students behind one shared IP to send over 1200 requests/min without 429", async () => {
    await relay.close();
    // In memory: this is about rate limits, and 1500 synced commits alone can pass 5 s on a busy disk
    // (the file database is covered by the other tests).
    await start({ trustProxy: true, database: ":memory:" });
    const nat = { "x-forwarded-for": "203.0.113.10" };
    const s = await createSession();
    const statuses: number[] = [];
    // 60 students × (1 GET + 25 PUT) = 1560 requests in one minute window (> old 1200/min IP limit).
    await Promise.all(
      Array.from({ length: 60 }, async (_, idx) => {
        const student = idx + 1;
        const exam = await call("GET", `/sessions/${s.session_id}`, undefined, undefined, nat);
        statuses.push(exam.status);
        await exam.json();
        for (let seq = 1; seq <= 25; seq++) {
          const res = await call(
            "PUT",
            `/sessions/${s.session_id}/attempts/${attempt(student)}`,
            { seq, submitted: seq === 25, ciphertext: "Ym9keQ==" },
            undefined,
            nat,
          );
          statuses.push(res.status);
          await res.json();
        }
      }),
    );
    expect(statuses.length).toBe(1560);
    expect(statuses.filter((code) => code === 429)).toEqual([]);
    expect(statuses.every((code) => code === 200)).toBe(true);
    // 1560 real HTTP requests; a loaded CI runner has run CPU-bound tests 7x slower than usual. The
    // relay's clock is frozen, so all of them count in one window however long the test takes.
  }, 30_000);

  it("throttles a single spamming attempt without blocking other students on the same IP and session", async () => {
    await relay.close();
    await start({ trustProxy: true });
    const nat = { "x-forwarded-for": "203.0.113.10" };
    const s = await createSession();
    const spamStatuses: number[] = [];
    for (let seq = 1; seq <= 150; seq++) {
      const res = await call(
        "PUT",
        `/sessions/${s.session_id}/attempts/${attempt(99)}`,
        { seq, submitted: false, ciphertext: "Ym9keQ==" },
        undefined,
        nat,
      );
      spamStatuses.push(res.status);
    }
    expect(spamStatuses.filter((code) => code === 200).length).toBe(120);
    expect(spamStatuses.filter((code) => code === 429).length).toBe(30);

    // Another student on the same school IP and session can still submit.
    const honest = await call(
      "PUT",
      `/sessions/${s.session_id}/attempts/${attempt(1)}`,
      { seq: 1, submitted: false, ciphertext: "Ym9keQ==" },
      undefined,
      nat,
    );
    expect(honest.status).toBe(200);

    // After the window expires, the throttled attempt recovers.
    now += 60_000;
    const recovered = await call(
      "PUT",
      `/sessions/${s.session_id}/attempts/${attempt(99)}`,
      { seq: 151, submitted: false, ciphertext: "Ym9keQ==" },
      undefined,
      nat,
    );
    expect(recovered.status).toBe(200);
  });

  it("scopes per-attempt rate limits to (session_id, attempt_id) before charging the session quota", async () => {
    await relay.close();
    await start({ limits: { perIpPerMinute: 100, perSessionPerMinute: 5, perAttemptPerMinute: 2 } });
    const a = await createSession();
    const b = await createSession();
    expect((await put(a.session_id, 1, 1)).status).toBe(200);
    expect((await put(a.session_id, 1, 2)).status).toBe(200);
    // Repeated PUTs from the same attempt are rejected before touching session quota.
    expect((await put(a.session_id, 1, 3)).status).toBe(429);
    expect((await put(a.session_id, 1, 4)).status).toBe(429);
    expect((await put(a.session_id, 1, 5)).status).toBe(429);
    // Session A still has 3 slots left (5 - 2).
    expect((await put(a.session_id, 2, 1)).status).toBe(200);
    expect((await put(a.session_id, 2, 2)).status).toBe(200);
    expect((await put(a.session_id, 3, 1)).status).toBe(200);
    expect((await put(a.session_id, 3, 2)).status).toBe(429);
    // Same attempt_id in session B has its own quota.
    expect((await put(b.session_id, 1, 1)).status).toBe(200);
    expect((await put(b.session_id, 1, 2)).status).toBe(200);
    expect((await put(b.session_id, 1, 3)).status).toBe(429);
  });

  const teacherCalls = async (s: { session_id: string; teacher_token: string }) => {
    const base = `/sessions/${s.session_id}`;
    const statuses: number[] = [];
    for (const [method, path] of [["GET", "/attempts"], ["POST", "/close"], ["DELETE", ""]] as const) {
      statuses.push((await call(method, base + path, undefined, s.teacher_token)).status);
    }
    return statuses;
  };

  it("does not let 6100 requests without a token lock the teacher out", async () => {
    await relay.close();
    await start({ database: ":memory:" });
    const s = await createSession();
    const statuses: number[] = [];
    for (let batch = 0; batch < 61; batch++) {
      await Promise.all(
        Array.from({ length: 100 }, async () => {
          const res = await call("GET", `/sessions/${s.session_id}`);
          statuses.push(res.status);
          await res.json();
        }),
      );
    }
    // The anonymous ceiling still holds.
    expect(statuses.filter((code) => code === 429)).toHaveLength(100);
    expect(await teacherCalls(s)).toEqual([200, 200, 204]);
  }, 30_000);

  it("keeps the teacher's quota apart from anonymous and wrong-token requests, even from the same address", async () => {
    await relay.close();
    await start({ limits: { perIpPerMinute: 6, perSessionPerMinute: 4 } });
    const s = await createSession(); // 1 of 6 for this address
    const get = (token?: string) => call("GET", `/sessions/${s.session_id}`, undefined, token);
    const attempts = (token?: string) => call("GET", `/sessions/${s.session_id}/attempts`, undefined, token);
    for (let i = 0; i < 4; i++) expect((await attempts("nope")).status).toBe(401);
    expect((await attempts("nope")).status).toBe(429); // the session quota of this address
    expect((await get()).status).toBe(429); // the address itself
    expect(await teacherCalls(s)).toEqual([200, 200, 204]);
  });

  it("still limits the teacher", async () => {
    await relay.close();
    await start({ limits: { perSessionPerMinute: 2 } });
    const s = await createSession();
    for (const status of [200, 200, 429]) {
      expect((await call("GET", `/sessions/${s.session_id}/attempts`, undefined, s.teacher_token)).status).toBe(status);
    }
  });

  it("does not let one address use up the session quota of another", async () => {
    await relay.close();
    await start({ trustProxy: true, limits: { perSessionPerMinute: 2 } });
    const s = await createSession();
    const get = async (ip: string) =>
      (await call("GET", `/sessions/${s.session_id}`, undefined, undefined, { "x-forwarded-for": ip })).status;
    expect([await get("203.0.113.1"), await get("203.0.113.1"), await get("203.0.113.1")]).toEqual([200, 200, 429]);
    expect(await get("203.0.113.2")).toBe(200);
  });

  const allowOrigin = async (origin: string) =>
    (await call("OPTIONS", "/sessions", undefined, undefined, { origin })).headers.get("access-control-allow-origin");
  const APP_ORIGINS = ["app://vietexam", "capacitor://localhost"];

  it("blocks the desktop and iOS app origins unless they are configured", async () => {
    for (const origin of APP_ORIGINS) expect(await allowOrigin(origin)).toBeNull();
  });

  it("allows configured app origins and blocks look-alikes", async () => {
    await relay.close();
    await start({ allowedOrigins: parseAllowedOrigins(" app://vietexam, capacitor://localhost ,") });
    for (const origin of APP_ORIGINS) expect(await allowOrigin(origin)).toBe(origin);
    for (const origin of ["app://evil", "app://vietexam.evil", "capacitor://evil", "http://localhost", "null"]) {
      expect(await allowOrigin(origin)).toBeNull();
    }
  });

  it("never allows the opaque origin or a wildcard, even when configured", async () => {
    await relay.close();
    await start({ allowedOrigins: parseAllowedOrigins("null,*,https://web.example") });
    expect(await allowOrigin("null")).toBeNull();
    expect(await allowOrigin("*")).toBeNull();
    expect(await allowOrigin("https://web.example")).toBe("https://web.example");
  });

  it("answers CORS only for allowed origins", async () => {
    await relay.close();
    await start({ allowedOrigins: ["https://web.example"] });
    const preflight = await call("OPTIONS", "/sessions", undefined, undefined, { origin: "https://web.example" });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe("https://web.example");
    expect(preflight.headers.get("access-control-allow-headers")).toContain("authorization");
    const other = await call("OPTIONS", "/sessions", undefined, undefined, { origin: "https://evil.example" });
    expect(other.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("relay: scan sessions (chấm phiếu)", () => {
  const KB = 1024;
  async function createScan() {
    const res = await call("POST", "/sessions", {
      kind: "scan",
      exam_ciphertext: "ZXhhbQ==",
      ends_at: new Date(now + HOUR).toISOString(),
    });
    expect(res.status).toBe(200);
    return (await res.json()) as { session_id: string; teacher_token: string; join_url_base: string };
  }

  it("sends the phone to /c and says what kind the session is, leaving quiz replies unchanged", async () => {
    const scan = await createScan();
    expect(scan.join_url_base).toBe("http://localhost:4173/c");
    expect(await (await call("GET", `/sessions/${scan.session_id}`)).json()).toEqual({
      kind: "scan",
      status: "open",
      exam_ciphertext: "ZXhhbQ==",
      reveal_ciphertext: null,
    });
    const quiz = await createSession();
    expect(quiz.join_url_base).toBe("http://localhost:4173/s");
    expect(await (await call("GET", `/sessions/${quiz.session_id}`)).json()).not.toHaveProperty("kind");
  });

  it("rejects an unknown kind", async () => {
    for (const kind of ["exam", 1, null]) {
      const res = await call("POST", "/sessions", { kind, exam_ciphertext: "ZXhhbQ==", ends_at: new Date(now + HOUR).toISOString() });
      expect(res.status).toBe(400);
    }
    expect(rows("sessions")).toBe(0);
  });

  it("takes a sheet with a 60 KB thumbnail, which a quiz attempt may not be", async () => {
    // 60 KB ảnh + 8 KB kết quả đọc, qua hai lớp base64 và phần iv/tag của AES-GCM.
    const plain = JSON.stringify({ v: 1, thumb: Buffer.alloc(60 * KB, 7).toString("base64"), sheet: "x".repeat(8 * KB) });
    const data = Buffer.alloc(plain.length + 28, 1).toString("base64");
    expect(data.length).toBeGreaterThan(64 * KB);

    const scan = await createScan();
    expect((await put(scan.session_id, 1, 1, true, data)).status).toBe(200);
    expect((await pull(scan)).items[0]!.ciphertext).toBe(data);
    expect((await put(scan.session_id, 2, 1, true, "A".repeat(128 * KB))).status).toBe(413);

    const quiz = await createSession();
    expect((await put(quiz.session_id, 1, 1, true, data)).status).toBe(413);
  });

  it("only takes finished sheets", async () => {
    const scan = await createScan();
    expect((await put(scan.session_id, 1, 1, false)).status).toBe(400);
    expect(rows("attempts")).toBe(0);
  });

  it("delivers each queued sheet once, however often the phone resends it after being offline", async () => {
    const scan = await createScan();
    for (const n of [1, 2, 3]) await put(scan.session_id, n, 1, true);
    now += 5 * 60_000;
    for (const n of [1, 2, 3, 4]) expect((await put(scan.session_id, n, 1, true)).status).toBe(200);
    expect((await pull(scan)).items.map((i) => i.attempt_id)).toEqual([1, 2, 3, 4].map(attempt));
    const ack = await call("POST", `/sessions/${scan.session_id}/ack`, { attempt_ids: [{ attempt_id: attempt(1), seq: 1 }] }, scan.teacher_token);
    expect(await ack.json()).toEqual({ deleted: 1 });
    await put(scan.session_id, 1, 1, true);
    expect((await pull(scan)).items.map((i) => i.attempt_id)).toEqual([2, 3, 4].map(attempt));
  });

  const ack = (s: { session_id: string; teacher_token: string }, ...ns: number[]) =>
    call("POST", `/sessions/${s.session_id}/ack`, { attempt_ids: ns.map((n) => ({ attempt_id: attempt(n), seq: 1 })) }, s.teacher_token);
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
  const putAll = async (session: string, ns: number[]) => {
    for (const n of ns) expect((await put(session, n, 1, true)).status).toBe(200);
  };

  it("takes new sheets again once the full 200 waiting ones are acked", async () => {
    const scan = await createScan();
    await putAll(scan.session_id, range(1, 200));
    expect((await put(scan.session_id, 201, 1, true)).status).toBe(429);
    expect(await (await ack(scan, ...range(1, 200))).json()).toEqual({ deleted: 200 });
    expect((await put(scan.session_id, 201, 1, true)).status).toBe(200);
  }, 30_000);

  it("counts an acked sheet that is sent again as newer against the waiting ceiling", async () => {
    await relay.close();
    await start({ limits: { attemptsPerSession: 2 } });
    const scan = await createScan();
    await putAll(scan.session_id, [1, 2]);
    await ack(scan, 1);
    await putAll(scan.session_id, [3]);
    expect((await put(scan.session_id, 1, 2, true)).status).toBe(429);
    // One that is still waiting can be corrected.
    expect((await put(scan.session_id, 2, 2, true)).status).toBe(200);
    await ack(scan, 3);
    expect((await put(scan.session_id, 1, 2, true)).status).toBe(200);
  });

  it("stops at the total number of sheets for the life of a session, however many are acked", async () => {
    await relay.close();
    await start({ limits: { attemptsPerSession: 2, scanAttemptsTotal: 3 } });
    const scan = await createScan();
    await putAll(scan.session_id, [1, 2]);
    await ack(scan, 1, 2);
    await putAll(scan.session_id, [3]);
    expect((await put(scan.session_id, 4, 1, true)).status).toBe(429);
    // Sheets it already knows are still answered and corrected.
    expect((await put(scan.session_id, 1, 1, true)).status).toBe(200);
    expect((await put(scan.session_id, 1, 2, true)).status).toBe(200);
  });

  it("keeps counting acked quiz attempts against the 200", async () => {
    await relay.close();
    await start({ limits: { attemptsPerSession: 2 } });
    const quiz = await createSession();
    await putAll(quiz.session_id, [1, 2]);
    await ack(quiz, 1, 2);
    expect((await put(quiz.session_id, 3, 1, true)).status).toBe(429);
  });

  it("upgrades a database written before session kinds, keeping its sessions as quizzes", async () => {
    const old = await createSession();
    await relay.close();
    const db = new DatabaseSync(join(dir, "relay.sqlite"));
    db.exec("ALTER TABLE sessions DROP COLUMN kind");
    db.close();
    await start();
    expect((await put(old.session_id, 1, 1, false)).status).toBe(200);
    expect(await (await call("GET", `/sessions/${old.session_id}`)).json()).not.toHaveProperty("kind");
    expect((await createScan()).session_id).toBeTruthy();
  });
});

describe("relay: total stored bytes (RELAY_MAX_STORED_BYTES)", () => {
  // The exam and each snapshot below are 8 bytes of ciphertext.
  const restart = async (storedBytes: number) => {
    await relay.close();
    await start({ limits: { storedBytes } });
  };
  const newSession = () => call("POST", "/sessions", { exam_ciphertext: "ZXhhbQ==", ends_at: new Date(now + HOUR).toISOString() });
  const full = async (res: Reply) => {
    expect(res.status).toBe(507);
    expect(await res.json()).toEqual({ error: "storage_full" });
  };

  it("refuses new records and sessions that would go over, and keeps what it has", async () => {
    await restart(24);
    const s = await createSession();
    expect((await put(s.session_id, 1, 1)).status).toBe(200);
    expect((await put(s.session_id, 2, 1)).status).toBe(200);
    await full(await put(s.session_id, 3, 1));
    await full(await newSession());
    expect(rows("sessions")).toBe(1);
    expect(rows("attempts")).toBe(2);
    expect(rows("seen")).toBe(2);
    // A resend, and a newer snapshot that is no bigger, take no new room.
    expect((await put(s.session_id, 1, 1)).status).toBe(200);
    expect((await put(s.session_id, 1, 2)).status).toBe(200);
    await full(await put(s.session_id, 1, 3, false, "Ym9keWJvZHk="));
    expect((await pull(s)).items.map((i) => i.seq).sort()).toEqual([1, 2]);
  });

  it("counts the published answers too", async () => {
    await restart(16);
    const s = await createSession();
    const reveal = (text: string) => call("POST", `/sessions/${s.session_id}/reveal`, { reveal_ciphertext: text }, s.teacher_token);
    await full(await reveal("cmV2ZWFscmV2ZWFs"));
    expect((await reveal("cmV2ZWFs")).status).toBe(200);
    expect((await reveal("b3RoZXJz")).status).toBe(200);
    await full(await put(s.session_id, 1, 1));
  });

  it("gets room back from ack, delete and expiry", async () => {
    await restart(16);
    const first = await createSession();
    await put(first.session_id, 1, 1, true);
    await full(await newSession());
    await call("POST", `/sessions/${first.session_id}/ack`, { attempt_ids: [{ attempt_id: attempt(1), seq: 1 }] }, first.teacher_token);
    const second = await createSession();
    await full(await newSession());
    await call("DELETE", `/sessions/${second.session_id}`, undefined, second.teacher_token);
    await createSession();
    await full(await newSession());
    now += 25 * HOUR;
    relay.sweep();
    await createSession();
    await createSession();
  });

  it("still counts what was stored before a restart", async () => {
    const s = await createSession();
    await put(s.session_id, 1, 1);
    await restart(16);
    await full(await newSession());
    await full(await put(s.session_id, 2, 1));
  });

  it("logs the error name once a minute and nothing from the request", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await restart(1);
      await newSession();
      await newSession();
      expect(log.mock.calls).toEqual([["relay: request failed:", "storage_full"]]);
      now += 61_000;
      await newSession();
      expect(log.mock.calls).toHaveLength(2);
    } finally {
      log.mockRestore();
    }
  });

  it("reads the limit from the environment and refuses nonsense", () => {
    expect(parseStoredBytes(undefined)).toBeUndefined();
    expect(parseStoredBytes("")).toBeUndefined();
    expect(parseStoredBytes("1048576")).toBe(1_048_576);
    for (const bad of ["0", "-1", "1.5", "1GB", "abc"]) expect(() => parseStoredBytes(bad)).toThrow("RELAY_MAX_STORED_BYTES");
  });
});
