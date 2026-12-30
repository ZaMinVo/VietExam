// Đích supabase xóa dữ liệu, nên phải từ chối trước khi chạm vào Docker. Không cần Docker hay Supabase.
import { afterEach, describe, expect, it, vi } from "vitest";
import { assertLocalContainer, supabaseTarget } from "./supabase-target.ts";

const local = async () => "unix:///var/run/docker.sock";
const env = { RELAY_DB_CONTAINER: "supabase_db_vietexam" };

afterEach(() => vi.unstubAllEnvs());

describe("đích supabase: chỉ xóa trên máy này", () => {
  it.each(["tcp://10.0.0.5:2375", "ssh://user@server", "tcp://127.0.0.1:2375"])("từ chối DOCKER_HOST=%s", async (host) => {
    await expect(assertLocalContainer({ ...env, DOCKER_HOST: host }, local)).rejects.toThrow(/Docker không ở máy này/);
  });
  it("từ chối context trỏ ra máy khác", async () => {
    await expect(assertLocalContainer(env, async () => "ssh://user@server")).rejects.toThrow(/Docker không ở máy này/);
  });
  it.each(["vietexam-relay-1", "postgres", "x_supabase_db_vietexam", "supabase_db_"])("từ chối RELAY_DB_CONTAINER=%s", async (name) => {
    await expect(assertLocalContainer({ RELAY_DB_CONTAINER: name }, local)).rejects.toThrow(/supabase_db_/);
  });
  it("nhận container Supabase trên máy này", async () => {
    await expect(assertLocalContainer(env, local)).resolves.toBe("supabase_db_vietexam");
  });
  it.each([
    [{ DOCKER_HOST: "tcp://10.0.0.5:2375", RELAY_DB_CONTAINER: "supabase_db_vietexam" }, /Docker không ở máy này/],
    [{ DOCKER_HOST: "unix:///var/run/docker.sock", RELAY_DB_CONTAINER: "postgres" }, /supabase_db_/],
  ])("start() từ chối %o", async (vars, message) => {
    for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value);
    vi.stubEnv("RELAY_GATEWAY_SECRET", "s".repeat(32));
    await expect(supabaseTarget.start({})).rejects.toThrow(message);
  });
});
