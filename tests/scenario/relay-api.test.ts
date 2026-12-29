import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { parseAllowedOrigins, parseStoredBytes, startRelay } from "../../apps/relay/src/server.ts";

const RELAY_ENTRY = join(process.cwd(), "apps/relay/src/main.ts");
// Bản mã base64 hợp lệ tối thiểu (độ dài chia hết cho 4, khớp ^[A-Za-z0-9+/]+={0,2}$).
const VALID_CT = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";

interface RunningRelay {
  baseUrl: string;
  dbPath: string;
  stop: () => Promise<void>;
}

const activeRelays: RunningRelay[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  while (activeRelays.length > 0) {
    const r = activeRelays.pop()!;
    await r.stop();
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeTempDb(): string {
  const dir = mkdtempSync(join(tmpdir(), "ve-relay-scen-"));
  tempDirs.push(dir);
  return join(dir, "relay.sqlite");
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close(() => reject(new Error("no port")));
        return;
      }
      const port = addr.port;
      srv.close(() => resolve(port));
    });
  });
}

function spawnRelayProcess(env: Record<string, string | undefined>): ChildProcess {
  const merged: NodeJS.ProcessEnv = { ...process.env };
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete merged[k];
    else merged[k] = v;
  }
  return spawn(process.execPath, [RELAY_ENTRY], {
    env: merged,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function waitForReady(baseUrl: string, child: ChildProcess): Promise<void> {
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`relay exited early with code ${child.exitCode}`);
    }
    try {
      const res = await fetch(`${baseUrl}/v2/probe`);
      if (res.status === 404) return;
    } catch {
      // Đợi tiến trình mở cổng
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error("relay did not become ready in time");
}

async function startRelayServer(opts?: {
  dbPath?: string;
  port?: number;
  allowedOrigins?: string;
  publicWebUrl?: string;
  maxStoredBytes?: string;
}): Promise<RunningRelay> {
  const dbPath = opts?.dbPath ?? makeTempDb();
  const port = opts?.port ?? (await getFreePort());
  const child = spawnRelayProcess({
    RELAY_DB: dbPath,
    PORT: String(port),
    HOST: "127.0.0.1",
    PUBLIC_WEB_URL: opts?.publicWebUrl ?? "http://localhost:4173",
    ALLOWED_ORIGINS: opts?.allowedOrigins ?? "http://localhost:4173",
    RELAY_MAX_STORED_BYTES: opts?.maxStoredBytes,
  });

  const stop = () =>
    new Promise<void>((resolve) => {
      if (child.exitCode !== null) {
        resolve();
        return;
      }
      child.once("exit", () => resolve());
      child.kill("SIGTERM");
    });

  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await waitForReady(baseUrl, child);
  } catch (err) {
    await stop();
    throw err;
  }

  const running: RunningRelay = { baseUrl, dbPath, stop };
  activeRelays.push(running);
  return running;
}

async function createSession(
  baseUrl: string,
  opts?: { kind?: string; endsAt?: string; examCiphertext?: string },
) {
  const ends_at = opts?.endsAt ?? new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const body: Record<string, unknown> = {
    exam_ciphertext: opts?.examCiphertext ?? VALID_CT,
    ends_at,
  };
  if (opts?.kind !== undefined) body.kind = opts.kind;
  return fetch(`${baseUrl}/v1/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("relay-api", () => {
  describe("Cấu hình", () => {
    it("Chuỗi rỗng RELAY_MAX_STORED_BYTES dùng mặc định 1 GiB và khởi động được", async () => {
      const relay = await startRelayServer({ maxStoredBytes: "" });
      const res = await createSession(relay.baseUrl);
      expect(res.status).toBe(200);
    });

    it("Giá trị sai RELAY_MAX_STORED_BYTES=1GB không khởi động và báo lỗi rõ", async () => {
      const dbPath = makeTempDb();
      const port = await getFreePort();
      const child = spawnRelayProcess({
        RELAY_DB: dbPath,
        PORT: String(port),
        HOST: "127.0.0.1",
        RELAY_MAX_STORED_BYTES: "1GB",
      });
      let stderr = "";
      child.stderr?.on("data", (chunk: Buffer) => {
        stderr += chunk.toString("utf8");
      });
      const exitCode = await new Promise<number | null>((resolve) => {
        child.once("exit", () => resolve(child.exitCode));
      });
      expect(exitCode).not.toBe(0);
      expect(stderr).toContain("RELAY_MAX_STORED_BYTES must be a whole number of bytes above zero");
    });

    it("Mặc định: không đặt biến nào thì nghe 127.0.0.1:8787, tạo relay.sqlite", async (ctx) => {
      const free = await fetch("http://127.0.0.1:8787/v2/probe").then(
        () => false,
        () => true,
      );
      ctx.skip(!free, "cổng 8787 đang bận trên máy này");
      const dir = mkdtempSync(join(tmpdir(), "ve-relay-default-"));
      tempDirs.push(dir);
      const env = { ...process.env };
      for (const key of ["RELAY_DB", "PORT", "HOST", "PUBLIC_WEB_URL", "RELAY_MAX_STORED_BYTES"]) {
        delete env[key];
      }
      const child = spawn(process.execPath, [RELAY_ENTRY], { cwd: dir, env, stdio: "ignore" });
      const stop = () =>
        new Promise<void>((resolve) => {
          if (child.exitCode !== null) return resolve();
          child.once("exit", () => resolve());
          child.kill("SIGTERM");
        });
      activeRelays.push({ baseUrl: "http://127.0.0.1:8787", dbPath: join(dir, "relay.sqlite"), stop });
      await waitForReady("http://127.0.0.1:8787", child);
      expect(existsSync(join(dir, "relay.sqlite"))).toBe(true);
    });

    it("parseStoredBytes và parseAllowedOrigins", () => {
      expect(parseStoredBytes("2048")).toBe(2048);
      expect(parseStoredBytes("")).toBeUndefined();
      expect(parseStoredBytes(undefined)).toBeUndefined();
      for (const bad of ["1GB", "0", "-1", "1.5", "9007199254740993"]) {
        expect(() => parseStoredBytes(bad)).toThrow(
          "RELAY_MAX_STORED_BYTES must be a whole number of bytes above zero",
        );
      }
      expect(parseAllowedOrigins("https://a.example,null,*,,https://b.example")).toEqual([
        "https://a.example",
        "https://b.example",
      ]);
      expect(parseAllowedOrigins(undefined)).toEqual([]);
    });
  });

  describe("Dạng phản hồi và CORS", () => {
    it("Origin được phép nhận 204 kèm các header CORS và bảo mật", async () => {
      const relay = await startRelayServer({ allowedOrigins: "https://exam.example" });
      const res = await fetch(`${relay.baseUrl}/v1/sessions`, {
        method: "OPTIONS",
        headers: { origin: "https://exam.example" },
      });
      expect(res.status).toBe(204);
      expect(res.headers.get("access-control-allow-origin")).toBe("https://exam.example");
      expect(res.headers.get("access-control-allow-methods")).toBe("GET, POST, PUT, DELETE");
      expect(res.headers.get("access-control-allow-headers")).toBe("authorization, content-type");
      expect(res.headers.get("access-control-max-age")).toBe("600");
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("vary")).toMatch(/origin/i);
    });

    it("Origin gần giống (khác cổng hoặc hậu tố) không có access-control-allow-origin", async () => {
      const relay = await startRelayServer({ allowedOrigins: "https://exam.example" });
      for (const badOrigin of ["https://exam.example:8443", "https://exam.example.evil"]) {
        const res = await fetch(`${relay.baseUrl}/v1/sessions`, {
          method: "OPTIONS",
          headers: { origin: badOrigin },
        });
        expect(res.headers.get("access-control-allow-origin")).toBeNull();
      }
    });

    it("Đường dẫn lạ GET /v2/x trả 404 not_found", async () => {
      const relay = await startRelayServer();
      const res = await fetch(`${relay.baseUrl}/v2/x`);
      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({ error: "not_found" });
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    });
  });

  describe("Hạn mức", () => {
    it("200 lượt nộp đều 200; lượt thứ 201 trả 429 rate_limited; lượt cũ gửi tiếp vẫn 200", async () => {
      const relay = await startRelayServer();
      const sRes = await createSession(relay.baseUrl);
      const { session_id } = (await sRes.json()) as { session_id: string };
      const firstId = randomUUID();
      for (let i = 0; i < 200; i++) {
        const aid = i === 0 ? firstId : randomUUID();
        const r = await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/attempts/${aid}`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ seq: 1, submitted: false, ciphertext: VALID_CT }),
        });
        expect(r.status).toBe(200);
      }
      const extra = await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/attempts/${randomUUID()}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq: 1, submitted: false, ciphertext: VALID_CT }),
      });
      expect(extra.status).toBe(429);
      expect(await extra.json()).toEqual({ error: "rate_limited" });

      const retryOld = await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/attempts/${firstId}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq: 2, submitted: true, ciphertext: VALID_CT }),
      });
      expect(retryOld.status).toBe(200);
    });

    it("Thân PUT bài > 64 KiB ở phiên thi trả 413 too_large", async () => {
      const relay = await startRelayServer();
      const { session_id } = (await (await createSession(relay.baseUrl)).json()) as {
        session_id: string;
      };
      const bigCt = "A".repeat(66 * 1024);
      const r = await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/attempts/${randomUUID()}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq: 1, submitted: true, ciphertext: bigCt }),
      });
      expect(r.status).toBe(413);
      expect(await r.json()).toEqual({ error: "too_large" });
    });
  });

  describe("Tạo phiên", () => {
    it("Phiên thi mặc định trả join_url_base kết thúc /s; phiên quét kết thúc /c", async () => {
      const relay = await startRelayServer({ publicWebUrl: "https://web.example/" });
      const quiz = (await (await createSession(relay.baseUrl)).json()) as {
        session_id: string;
        teacher_token: string;
        join_url_base: string;
        expires_at: string;
      };
      expect(quiz.join_url_base).toBe("https://web.example/s");
      expect(quiz.session_id).toMatch(/^[A-Za-z0-9_-]{22}$/);
      expect(quiz.teacher_token).toMatch(/^[A-Za-z0-9_-]{43}$/);

      const scan = (await (await createSession(relay.baseUrl, { kind: "scan" })).json()) as {
        join_url_base: string;
      };
      expect(scan.join_url_base).toBe("https://web.example/c");
    });

    it("Biên thời gian: ends_at > now+24h bị từ chối 400; kind lạ trả 400; phương thức khác POST trả 404", async () => {
      const relay = await startRelayServer();
      const over24h = new Date(Date.now() + 24 * 60 * 60 * 1000 + 5000).toISOString();
      expect((await createSession(relay.baseUrl, { endsAt: over24h })).status).toBe(400);
      expect((await createSession(relay.baseUrl, { kind: "x" })).status).toBe(400);
      expect((await fetch(`${relay.baseUrl}/v1/sessions`, { method: "GET" })).status).toBe(404);
    });
  });

  describe("Nộp và cập nhật bài", () => {
    it("Gửi seq 1 rồi seq 2 cho stored_seq=2; gửi lại cùng seq vẫn 200", async () => {
      const relay = await startRelayServer();
      const { session_id, teacher_token } = (await (await createSession(relay.baseUrl)).json()) as {
        session_id: string;
        teacher_token: string;
      };
      const aid = randomUUID();
      const r1 = await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/attempts/${aid}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq: 1, submitted: false, ciphertext: VALID_CT }),
      });
      expect(await r1.json()).toEqual({ stored_seq: 1 });

      const r2 = await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/attempts/${aid}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq: 2, submitted: true, ciphertext: VALID_CT }),
      });
      expect(await r2.json()).toEqual({ stored_seq: 2 });

      const dup = await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/attempts/${aid}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq: 2, submitted: true, ciphertext: VALID_CT }),
      });
      expect(dup.status).toBe(200);
      expect(await dup.json()).toEqual({ stored_seq: 2 });

      const pulled = (await (
        await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/attempts?after=0`, {
          headers: { authorization: `Bearer ${teacher_token}` },
        })
      ).json()) as { items: Array<{ attempt_id: string; seq: number }> };
      expect(pulled.items).toHaveLength(1);
      expect(pulled.items[0]?.seq).toBe(2);
    });

    it("Đã đóng: seq mới trả 409 session_closed; seq cũ trả 200", async () => {
      const relay = await startRelayServer();
      const { session_id, teacher_token } = (await (await createSession(relay.baseUrl)).json()) as {
        session_id: string;
        teacher_token: string;
      };
      const aid = randomUUID();
      await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/attempts/${aid}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq: 2, submitted: true, ciphertext: VALID_CT }),
      });
      const closeRes = await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/close`, {
        method: "POST",
        headers: { authorization: `Bearer ${teacher_token}` },
      });
      expect(await closeRes.json()).toEqual({ status: "closed" });

      const oldSeq = await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/attempts/${aid}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq: 2, submitted: true, ciphertext: VALID_CT }),
      });
      expect(oldSeq.status).toBe(200);

      const newSeq = await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/attempts/${aid}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq: 3, submitted: true, ciphertext: VALID_CT }),
      });
      expect(newSeq.status).toBe(409);
      expect(await newSeq.json()).toEqual({ error: "session_closed" });
    });
  });

  describe("Học sinh đọc phiên", () => {
    it("Phiên mới đang mở, reveal null, không có kind với phiên thi; có kind='scan' cho phiên quét", async () => {
      const relay = await startRelayServer();
      const { session_id: qId } = (await (await createSession(relay.baseUrl)).json()) as {
        session_id: string;
      };
      const qData = (await (await fetch(`${relay.baseUrl}/v1/sessions/${qId}`)).json()) as Record<
        string,
        unknown
      >;
      expect(qData.status).toBe("open");
      expect(qData.reveal_ciphertext).toBeNull();
      expect("kind" in qData).toBe(false);

      const { session_id: sId } = (await (await createSession(relay.baseUrl, { kind: "scan" })).json()) as {
        session_id: string;
      };
      const sData = (await (await fetch(`${relay.baseUrl}/v1/sessions/${sId}`)).json()) as Record<
        string,
        unknown
      >;
      expect(sData.kind).toBe("scan");
    });

    it("Quá ends_at nhưng chưa hết hạn -> closed; quá expires_at -> 404", async () => {
      const dbPath = makeTempDb();
      const r1 = await startRelayServer({ dbPath });
      const { session_id: idClosed } = (await (await createSession(r1.baseUrl)).json()) as {
        session_id: string;
      };
      const { session_id: idExp } = (await (await createSession(r1.baseUrl)).json()) as {
        session_id: string;
      };
      await r1.stop();

      const db = new DatabaseSync(dbPath);
      db.prepare("UPDATE sessions SET ends_at = ? WHERE id = ?").run(Date.now() - 1000, idClosed);
      db.prepare("UPDATE sessions SET ends_at = ?, expires_at = ? WHERE id = ?").run(
        Date.now() - 2000,
        Date.now() - 1000,
        idExp,
      );
      db.close();

      const r2 = await startRelayServer({ dbPath });
      const closedJson = (await (await fetch(`${r2.baseUrl}/v1/sessions/${idClosed}`)).json()) as {
        status: string;
      };
      expect(closedJson.status).toBe("closed");
      expect((await fetch(`${r2.baseUrl}/v1/sessions/${idExp}`)).status).toBe(404);
    });
  });

  describe("Thao tác của giáo viên", () => {
    it("Kéo rồi ack bài đã nộp; ack seq cũ cho deleted=0; sai/thiếu token -> 401", async () => {
      const relay = await startRelayServer();
      const { session_id, teacher_token } = (await (await createSession(relay.baseUrl)).json()) as {
        session_id: string;
        teacher_token: string;
      };
      const aid = randomUUID();
      await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/attempts/${aid}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq: 2, submitted: true, ciphertext: VALID_CT }),
      });

      expect((await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/attempts?after=0`)).status).toBe(401);
      const badTok = await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/attempts?after=0`, {
        headers: { authorization: "Bearer wrong-token" },
      });
      expect(badTok.status).toBe(401);
      expect(await badTok.json()).toEqual({ error: "unauthorized" });

      const ackOld = await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/ack`, {
        method: "POST",
        headers: { authorization: `Bearer ${teacher_token}`, "content-type": "application/json" },
        body: JSON.stringify({ attempt_ids: [{ attempt_id: aid, seq: 1 }] }),
      });
      expect(await ackOld.json()).toEqual({ deleted: 0 });

      const ackOk = await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/ack`, {
        method: "POST",
        headers: { authorization: `Bearer ${teacher_token}`, "content-type": "application/json" },
        body: JSON.stringify({ attempt_ids: [{ attempt_id: aid, seq: 2 }] }),
      });
      expect(await ackOk.json()).toEqual({ deleted: 1 });

      const afterAck = (await (
        await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/attempts?after=0`, {
          headers: { authorization: `Bearer ${teacher_token}` },
        })
      ).json()) as { items: unknown[] };
      expect(afterAck.items).toEqual([]);
    });

    it("Reveal, DELETE 204 xoá hết dữ liệu phiên", async () => {
      const relay = await startRelayServer();
      const { session_id, teacher_token } = (await (await createSession(relay.baseUrl)).json()) as {
        session_id: string;
        teacher_token: string;
      };
      const rev = await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/reveal`, {
        method: "POST",
        headers: { authorization: `Bearer ${teacher_token}`, "content-type": "application/json" },
        body: JSON.stringify({ reveal_ciphertext: VALID_CT }),
      });
      expect(rev.status).toBe(200);
      expect(await rev.json()).toEqual({});

      const studentView = (await (await fetch(`${relay.baseUrl}/v1/sessions/${session_id}`)).json()) as {
        reveal_ciphertext: string | null;
      };
      expect(studentView.reveal_ciphertext).toBe(VALID_CT);

      const del = await fetch(`${relay.baseUrl}/v1/sessions/${session_id}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${teacher_token}` },
      });
      expect(del.status).toBe(204);
      expect((await fetch(`${relay.baseUrl}/v1/sessions/${session_id}`)).status).toBe(404);
    });
  });

  describe("Lưu trữ và hết hạn", () => {
    it("Đầy trả 507 storage_full; xoá một phiên xong nộp lại được", async () => {
      const relay = await startRelayServer({ maxStoredBytes: String(VALID_CT.length * 2 + 10) });
      const { session_id: s1, teacher_token: t1 } = (await (
        await createSession(relay.baseUrl)
      ).json()) as { session_id: string; teacher_token: string };
      const { session_id: s2 } = (await (await createSession(relay.baseUrl)).json()) as {
        session_id: string;
      };

      const full = await fetch(`${relay.baseUrl}/v1/sessions/${s2}/attempts/${randomUUID()}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq: 1, submitted: true, ciphertext: VALID_CT }),
      });
      expect(full.status).toBe(507);
      expect(await full.json()).toEqual({ error: "storage_full" });

      await fetch(`${relay.baseUrl}/v1/sessions/${s1}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${t1}` },
      });

      const okAfter = await fetch(`${relay.baseUrl}/v1/sessions/${s2}/attempts/${randomUUID()}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq: 1, submitted: true, ciphertext: VALID_CT }),
      });
      expect(okAfter.status).toBe(200);
    });
  });

  describe("Gọi startRelay với đồng hồ và hạn mức giả", () => {
    async function inProcess(limits?: Record<string, number>) {
      const dbPath = makeTempDb();
      const clock = { now: Date.UTC(2026, 0, 1) };
      const open = async () => {
        const relay = await startRelay({ database: dbPath, port: 0, now: () => clock.now, limits });
        let closed = false;
        const running = {
          baseUrl: `http://127.0.0.1:${relay.port}`,
          dbPath,
          stop: async () => {
            if (!closed) {
              closed = true;
              await relay.close();
            }
          },
        };
        activeRelays.push(running);
        return { ...running, relay };
      };
      return { clock, open };
    }

    const iso = (ms: number) => new Date(ms).toISOString();
    const put = (baseUrl: string, id: string, attempt: string, seq: number) =>
      fetch(`${baseUrl}/v1/sessions/${id}/attempts/${attempt}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq, submitted: false, ciphertext: VALID_CT }),
      });
    const DAY = 24 * 60 * 60 * 1000;

    it("Biên thời gian: ends_at = now+24h là 200; thêm 1 ms là 400; ends_at = now là 400", async () => {
      const { clock, open } = await inProcess();
      const { baseUrl } = await open();
      expect((await createSession(baseUrl, { endsAt: iso(clock.now + DAY) })).status).toBe(200);
      expect((await createSession(baseUrl, { endsAt: iso(clock.now + DAY + 1) })).status).toBe(400);
      expect((await createSession(baseUrl, { endsAt: iso(clock.now) })).status).toBe(400);
    });

    it("Quá giờ làm thì closed và seq mới 409; quá expires_at thì 404, sweep không lỗi", async () => {
      const { clock, open } = await inProcess();
      const { baseUrl, relay } = await open();
      const { session_id, expires_at } = (await (
        await createSession(baseUrl, { endsAt: iso(clock.now + 60_000) })
      ).json()) as { session_id: string; expires_at: string };
      clock.now += 61_000;
      const view = (await (await fetch(`${baseUrl}/v1/sessions/${session_id}`)).json()) as { status: string };
      expect(view.status).toBe("closed");
      expect((await put(baseUrl, session_id, randomUUID(), 1)).status).toBe(409);
      clock.now = Date.parse(expires_at) + 1;
      expect((await fetch(`${baseUrl}/v1/sessions/${session_id}`)).status).toBe(404);
      relay.sweep();
    });

    it("Khởi động sau thời gian tắt: phiên quá 24 giờ bị xoá khỏi tệp", async () => {
      const { clock, open } = await inProcess();
      const first = await open();
      const { session_id } = (await (
        await createSession(first.baseUrl, { endsAt: iso(clock.now + 60_000) })
      ).json()) as { session_id: string };
      await first.stop();
      clock.now += 2 * DAY + 1;
      const second = await open();
      await second.stop();
      const db = new DatabaseSync(second.dbPath);
      const row = db.prepare("SELECT COUNT(*) AS c FROM sessions WHERE id = ?").get(session_id);
      db.close();
      expect(row).toMatchObject({ c: 0 });
    });

    it("Cửa sổ tốc độ theo lượt đặt lại sau 60 s", async () => {
      const { clock, open } = await inProcess({ perAttemptPerMinute: 2 });
      const { baseUrl } = await open();
      const { session_id } = (await (
        await createSession(baseUrl, { endsAt: iso(clock.now + 3_600_000) })
      ).json()) as { session_id: string };
      const attempt = randomUUID();
      expect((await put(baseUrl, session_id, attempt, 1)).status).toBe(200);
      expect((await put(baseUrl, session_id, attempt, 2)).status).toBe(200);
      expect((await put(baseUrl, session_id, attempt, 3)).status).toBe(429);
      clock.now += 60_001;
      expect((await put(baseUrl, session_id, attempt, 3)).status).toBe(200);
    });

    it("Hạn tạo phiên mỗi IP đặt lại sau 1 giờ", async () => {
      const { clock, open } = await inProcess({ sessionsPerIpPerHour: 1 });
      const { baseUrl } = await open();
      const make = () => createSession(baseUrl, { endsAt: iso(clock.now + 60_000) });
      expect((await make()).status).toBe(200);
      expect((await make()).status).toBe(429);
      clock.now += 3_600_001;
      expect((await make()).status).toBe(200);
    });

    it("Luồng live: dữ liệu joined/submitted; luồng thứ 6 là 429", async () => {
      const { clock, open } = await inProcess();
      const { baseUrl } = await open();
      const { session_id, teacher_token } = (await (
        await createSession(baseUrl, { endsAt: iso(clock.now + 60_000) })
      ).json()) as { session_id: string; teacher_token: string };
      const aborts: AbortController[] = [];
      const live = () => {
        const abort = new AbortController();
        aborts.push(abort);
        return fetch(`${baseUrl}/v1/sessions/${session_id}/live`, {
          headers: { authorization: `Bearer ${teacher_token}` },
          signal: abort.signal,
        });
      };
      try {
        const first = await live();
        expect(first.headers.get("content-type")).toContain("text/event-stream");
        expect(first.headers.get("x-accel-buffering")).toBe("no");
        const chunk = await first.body!.getReader().read();
        expect(new TextDecoder().decode(chunk.value)).toContain('data: {"joined":0,"submitted":0}');
        for (let i = 0; i < 4; i++) expect((await live()).status).toBe(200);
        expect((await live()).status).toBe(429);
      } finally {
        for (const a of aborts) a.abort();
      }
    });
  });
});
