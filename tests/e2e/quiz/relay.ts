// Chạy relay thật (apps/relay) thành tiến trình riêng và gọi API /v1 như máy giáo viên.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export interface Reply {
  status: number;
  json: () => Promise<unknown>;
  body: { getReader: () => { read: () => Promise<{ value?: Uint8Array; done: boolean }>; cancel: () => Promise<void> } };
}
declare const fetch: (url: string, init?: object) => Promise<Reply>;
declare const process: { execPath: string };
declare const setTimeout: (run: () => void, ms: number) => unknown;
declare const URL: new (path: string, base: string) => object;
declare const TextDecoder: new () => { decode: (b?: Uint8Array, options?: { stream: boolean }) => string };

export const sleep = (ms: number) => new Promise<void>((resolve) => void setTimeout(() => resolve(), ms));

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  await new Promise<void>((resolve) => server.close(resolve));
  if (!address || typeof address === "string") throw new Error("không lấy được cổng trống");
  return address.port;
}

export async function startRelayProcess(env: Record<string, string> = {}) {
  const port = await freePort();
  const dir = mkdtempSync(join(tmpdir(), "quiz-relay-"));
  const child = spawn(process.execPath, [fileURLToPath(new URL("../../../apps/relay/src/main.ts", import.meta.url))], {
    env: { ...env, PORT: String(port), HOST: "127.0.0.1", RELAY_DB: join(dir, "relay.sqlite") },
    stdio: "inherit",
  });
  const url = `http://127.0.0.1:${port}`;
  const stop = async () => {
    if (child.exitCode === null) {
      const exited = new Promise<void>((resolve) => child.once("exit", resolve));
      child.kill("SIGTERM");
      await exited;
    }
    rmSync(dir, { recursive: true, force: true });
  };
  for (let i = 0; ; i++) {
    if (child.exitCode !== null || i === 200) {
      await stop();
      throw new Error("relay không khởi động được");
    }
    try {
      await fetch(`${url}/v1/sessions`);
      break;
    } catch {
      await sleep(50);
    }
  }
  const rssKiB = () => Number(execFileSync("ps", ["-o", "rss=", "-p", String(child.pid)], { encoding: "utf8" }).trim());
  /** Tổng dung lượng file database, kể cả journal nếu có. */
  const diskBytes = () => readdirSync(dir).reduce((sum, name) => sum + (statSync(join(dir, name), { throwIfNoEntry: false })?.size ?? 0), 0);
  return { url, rssKiB, diskBytes, stop };
}

export interface Session {
  session_id: string;
  teacher_token: string;
}
export interface Pulled {
  attempt_id: string;
  seq: number;
  submitted: boolean;
  ciphertext: string;
}

export async function createSession(relayUrl: string, examCiphertext: string): Promise<Session> {
  const res = await fetch(`${relayUrl}/v1/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ exam_ciphertext: examCiphertext, ends_at: new Date(Date.now() + 3_600_000).toISOString() }),
  });
  if (res.status !== 200) throw new Error(`tạo phiên: HTTP ${res.status}`);
  return (await res.json()) as Session;
}

export const teacherHeaders = (s: Session) => ({ authorization: `Bearer ${s.teacher_token}` });

export interface Counts {
  joined: number;
  submitted: number;
}

/** Nghe luồng đếm trực tiếp như màn giáo viên; `close()` ngắt kết nối. */
export async function listenLive(relayUrl: string, s: Session) {
  const res = await fetch(`${relayUrl}/v1/sessions/${s.session_id}/live`, { headers: teacherHeaders(s) });
  if (res.status !== 200) throw new Error(`nghe SSE: HTTP ${res.status}`);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const events: Counts[] = [];
  let buffer = "";
  const ended = (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      const parts = (buffer + decoder.decode(value, { stream: true })).split("\n\n");
      buffer = parts.pop()!;
      for (const part of parts) events.push(JSON.parse(part.replace(/^data: /, "")) as Counts);
    }
  })().catch(() => undefined);
  const close = async () => {
    await reader.cancel();
    await ended;
  };
  return { events, close };
}

/** Sự kiện đầu tiên của luồng đếm trực tiếp. */
export async function liveCounts(relayUrl: string, s: Session): Promise<Counts> {
  const live = await listenLive(relayUrl, s);
  for (let i = 0; !live.events.length && i < 200; i++) await sleep(10);
  await live.close();
  return live.events[0]!;
}
