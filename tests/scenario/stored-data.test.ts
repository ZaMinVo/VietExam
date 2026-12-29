import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:net";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";

const RELAY_ENTRY = join(process.cwd(), "apps/relay/src/main.ts");
const VALID_CT = "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8=";

const tempDirs: string[] = [];
const activeProcs: ChildProcess[] = [];

afterEach(async () => {
  while (activeProcs.length > 0) {
    const child = activeProcs.pop()!;
    if (child.exitCode === null) {
      await new Promise<void>((resolve) => {
        child.once("exit", () => resolve());
        child.kill("SIGTERM");
      });
    }
  }
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function makeTempDb(): string {
  const dir = mkdtempSync(join(tmpdir(), "ve-stored-scen-"));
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

async function startRelay(dbPath: string): Promise<{ baseUrl: string; stop: () => Promise<void> }> {
  const port = await getFreePort();
  const child = spawn(process.execPath, [RELAY_ENTRY], {
    env: {
      ...process.env,
      RELAY_DB: dbPath,
      PORT: String(port),
      HOST: "127.0.0.1",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  activeProcs.push(child);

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
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`relay exited early with code ${child.exitCode}`);
    }
    try {
      const res = await fetch(`${baseUrl}/v2/probe`);
      if (res.status === 404) return { baseUrl, stop };
    } catch {
      // wait
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  await stop();
  throw new Error("relay did not become ready in time");
}

describe("stored-data", () => {
  describe("Cơ sở dữ liệu relay (SQLite)", () => {
    it("Khởi động lại: tắt rồi mở relay thì phiên và bài vẫn còn", async () => {
      const dbPath = makeTempDb();
      const r1 = await startRelay(dbPath);
      const endsAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const { session_id, teacher_token } = (await (
        await fetch(`${r1.baseUrl}/v1/sessions`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ exam_ciphertext: VALID_CT, ends_at: endsAt }),
        })
      ).json()) as { session_id: string; teacher_token: string };

      const aid = randomUUID();
      await fetch(`${r1.baseUrl}/v1/sessions/${session_id}/attempts/${aid}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq: 1, submitted: true, ciphertext: VALID_CT }),
      });
      await r1.stop();

      const r2 = await startRelay(dbPath);
      const pulled = (await (
        await fetch(`${r2.baseUrl}/v1/sessions/${session_id}/attempts?after=0`, {
          headers: { authorization: `Bearer ${teacher_token}` },
        })
      ).json()) as { items: Array<{ attempt_id: string }> };
      expect(pulled.items.map((x) => x.attempt_id)).toEqual([aid]);
    });

    it("DB cũ: bảng sessions thiếu cột kind thì tự thêm và phiên cũ là 'quiz'", async () => {
      const dbPath = makeTempDb();
      const now = Date.now();
      const db = new DatabaseSync(dbPath);
      db.exec(`
        CREATE TABLE sessions (
          id TEXT PRIMARY KEY,
          teacher_hash TEXT NOT NULL,
          exam TEXT NOT NULL,
          reveal TEXT,
          ends_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL,
          closed INTEGER NOT NULL DEFAULT 0,
          rev INTEGER NOT NULL DEFAULT 0
        );
        CREATE TABLE attempts (
          session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
          attempt_id TEXT NOT NULL,
          seq INTEGER NOT NULL,
          submitted INTEGER NOT NULL,
          ciphertext TEXT NOT NULL,
          rev INTEGER NOT NULL,
          PRIMARY KEY (session_id, attempt_id)
        );
        CREATE TABLE seen (
          session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
          attempt_id TEXT NOT NULL,
          seq INTEGER NOT NULL,
          submitted INTEGER NOT NULL,
          PRIMARY KEY (session_id, attempt_id)
        );
      `);
      db.prepare(
        "INSERT INTO sessions (id, teacher_hash, exam, reveal, ends_at, expires_at) VALUES (?, ?, ?, NULL, ?, ?)",
      ).run("legacySessionId0000001", "0".repeat(64), VALID_CT, now + 3600_000, now + 7200_000);
      db.close();

      const relay = await startRelay(dbPath);
      const res = await fetch(`${relay.baseUrl}/v1/sessions/legacySessionId0000001`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as Record<string, unknown>;
      expect("kind" in body).toBe(false);
      await relay.stop();

      const checkDb = new DatabaseSync(dbPath);
      const row = checkDb
        .prepare("SELECT kind FROM sessions WHERE id = ?")
        .get("legacySessionId0000001") as { kind: string } | undefined;
      checkDb.close();
      expect(row?.kind).toBe("quiz");
    });

    it("Xoá phiên thì attempts và seen của phiên đó cũng bị xoá theo CASCADE", async () => {
      const dbPath = makeTempDb();
      const relay = await startRelay(dbPath);
      const endsAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      const { session_id, teacher_token } = (await (
        await fetch(`${relay.baseUrl}/v1/sessions`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ exam_ciphertext: VALID_CT, ends_at: endsAt }),
        })
      ).json()) as { session_id: string; teacher_token: string };

      const aid = randomUUID();
      await fetch(`${relay.baseUrl}/v1/sessions/${session_id}/attempts/${aid}`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ seq: 1, submitted: true, ciphertext: VALID_CT }),
      });

      const del = await fetch(`${relay.baseUrl}/v1/sessions/${session_id}`, {
        method: "DELETE",
        headers: { authorization: `Bearer ${teacher_token}` },
      });
      expect(del.status).toBe(204);
      await relay.stop();

      const db = new DatabaseSync(dbPath);
      const attCount = db
        .prepare("SELECT COUNT(*) AS c FROM attempts WHERE session_id = ?")
        .get(session_id) as { c: number };
      const seenCount = db
        .prepare("SELECT COUNT(*) AS c FROM seen WHERE session_id = ?")
        .get(session_id) as { c: number };
      db.close();
      expect(attCount.c).toBe(0);
      expect(seenCount.c).toBe(0);
    });
  });
});
