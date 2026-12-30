// Đích 1: relay Node/SQLite hiện tại, chạy trong tiến trình test.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { startRelay } from "../../apps/relay/src/server.ts";
import type { TargetDriver } from "./target.ts";

const WEB_URL = "http://web.example.test";
const ALLOWED_ORIGINS = [WEB_URL, "app://vietexam"] as const;

export const relayTarget: TargetDriver = {
  name: "relay",
  capabilities: new Set(["limits", "clock", "inspect"]),
  async start(limits) {
    const dir = mkdtempSync(join(tmpdir(), "ve-contract-"));
    const database = join(dir, "relay.sqlite");
    let offset = 0;
    const now = () => Date.now() + offset;
    const relay = await startRelay({ database, port: 0, publicWebUrl: WEB_URL, allowedOrigins: ALLOWED_ORIGINS, limits, now });
    return {
      baseUrl: `http://127.0.0.1:${relay.port}`,
      webUrl: WEB_URL,
      allowedOrigins: ALLOWED_ORIGINS,
      now: async () => now(),
      advance: async (ms) => void (offset += ms),
      sweep: async () => relay.sweep(),
      async dump() {
        const db = new DatabaseSync(database);
        try {
          return JSON.stringify(["sessions", "attempts", "seen"].map((table) => db.prepare(`SELECT * FROM ${table}`).all()));
        } finally {
          db.close();
        }
      },
      async close() {
        await relay.close();
        rmSync(dir, { recursive: true, force: true });
      },
    };
  },
};
