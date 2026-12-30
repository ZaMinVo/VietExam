// Đích 2: Supabase TẠI MÁY (supabase start + functions serve), đi qua tools/hosting/local-gateway.ts.
// XÓA dữ liệu relay trước mỗi kịch bản. Chỉ nói với container trên máy này (docker exec), không nhận URL database.
import { execFile, spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import type { Limits, TargetDriver } from "./target.ts";

const WEB_URL = "http://web.example.test";
const ALLOWED_ORIGINS = [WEB_URL, "app://vietexam"] as const;
const GATEWAY = fileURLToPath(new URL("../../tools/hosting/local-gateway.ts", import.meta.url));

const COLUMNS: Record<keyof Limits, string> = {
  perIpPerMinute: "per_ip_per_minute",
  perSessionPerMinute: "per_session_per_minute",
  scanAttemptsTotal: "scan_attempts_total",
  sessions: "sessions",
  storedBytes: "stored_bytes",
};
const ALL_LIMITS = [
  "per_ip_per_minute", "per_session_per_minute", "per_attempt_per_minute", "sessions_per_ip_per_hour",
  "attempts_per_session", "scan_attempts_total", "sessions", "live_streams_per_session", "stored_bytes",
];

const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`đích supabase cần biến ${name} (xem tests/contract/README.md)`);
  return value;
};

const contextHost = async () =>
  (await promisify(execFile)("docker", ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"])).stdout.trim();

/** Tên container được phép xóa dữ liệu. Ném lỗi nếu Docker không ở máy này hoặc tên không phải database Supabase. */
export async function assertLocalContainer(env: Record<string, string | undefined> = process.env, inspect = contextHost): Promise<string> {
  // DOCKER_HOST thắng context. Chỉ nhận socket: tcp://127.0.0.1 có thể là đường hầm tới máy khác.
  const host = env.DOCKER_HOST || (await inspect());
  if (!/^(unix|npipe):\/\//.test(host)) throw new Error(`đích supabase xóa dữ liệu: từ chối vì Docker không ở máy này (${host})`);
  const name = env.RELAY_DB_CONTAINER;
  if (!name) throw new Error("đích supabase cần biến RELAY_DB_CONTAINER (xem tests/contract/README.md)");
  if (!/^supabase_db_./.test(name)) throw new Error(`đích supabase xóa dữ liệu: RELAY_DB_CONTAINER phải bắt đầu bằng supabase_db_ (nhận "${name}")`);
  return name;
}

async function sql(statement: string): Promise<string> {
  const args = ["exec", await assertLocalContainer(), "psql", "-U", "postgres", "-qtA", "-v", "ON_ERROR_STOP=1", "-c", statement];
  return (await promisify(execFile)("docker", args, { maxBuffer: 64 * 1024 * 1024 })).stdout.trim();
}

/** relay.clock() lệch `offsetMs` so với giờ thật (design D9). */
const setClock = (offsetMs: number) =>
  sql(`set role relay_owner; create or replace function relay.clock() returns timestamptz language sql volatile
    set search_path = '' as $$ select date_trunc('milliseconds', clock_timestamp() + interval '${offsetMs} milliseconds') $$`);

const reset = (limits: Partial<Limits>) => {
  const custom = new Map(Object.entries(limits).map(([key, value]) => [COLUMNS[key as keyof Limits], Number(value)]));
  const set = ALL_LIMITS.map((column) => `${column} = ${custom.get(column) ?? "default"}`).join(", ");
  return sql(`delete from relay.sessions; delete from relay.rate_windows;
    update relay.usage set bytes = 0, sessions = 0; update relay.limits set ${set}`);
};

const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

export const supabaseTarget: TargetDriver = {
  name: "supabase",
  capabilities: new Set(["limits", "clock", "inspect"]),
  async start(limits) {
    await assertLocalContainer();
    const secret = required("RELAY_GATEWAY_SECRET");
    await setClock(0);
    const port = await freePort();
    const gateway = spawn(process.execPath, [GATEWAY], {
      env: {
        ...process.env,
        PORT: String(port),
        RELAY_GATEWAY_SECRET: secret,
        ALLOWED_ORIGINS: ALLOWED_ORIGINS.join(","),
      },
      stdio: "ignore",
    });
    const baseUrl = `http://127.0.0.1:${port}`;
    // Đợi cổng nghe và hàm thức dậy (lần đầu có thể mất vài giây), rồi mới xóa để yêu cầu đợi không tính vào hạn mức.
    const deadline = Date.now() + 30_000;
    for (;;) {
      const status = await fetch(`${baseUrl}/v1/sessions/AAAAAAAAAAAAAAAAAAAAAA`).then((r) => r.status, () => 0);
      if (status === 404 || status === 429) break;
      if (Date.now() > deadline) {
        gateway.kill();
        throw new Error(`hàm /v1 tại máy không trả lời (mã ${status}); đã chạy tools/hosting/serve-local.sh chưa?`);
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    await reset(limits);
    let offset = 0;
    return {
      baseUrl,
      webUrl: WEB_URL,
      allowedOrigins: ALLOWED_ORIGINS,
      now: async () => Number(await sql("select floor(extract(epoch from relay.clock()) * 1000)::bigint")),
      advance: async (ms) => void (await setClock((offset += ms))),
      sweep: async () => void (await sql("select relay.sweep()")),
      dump: () =>
        sql(`select json_build_array(
          (select json_agg(t) from relay.sessions t), (select json_agg(t) from relay.attempts t),
          (select json_agg(t) from relay.seen t))::text`),
      async close() {
        gateway.kill();
        await setClock(0);
      },
    };
  },
};
