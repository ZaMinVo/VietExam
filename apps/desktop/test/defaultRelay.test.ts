import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, describe, expect, it } from "vitest";

const DEFAULT_URL = "https://vietexam-web.netlify.app";

// `npm` giả: chỉ in biến mà bản build web sẽ nhận, không build thật.
const bin = mkdtempSync(join(tmpdir(), "ve-relay-default-"));
writeFileSync(
  join(bin, "npm"),
  '#!/bin/sh\necho "args=$*"\necho "url=${VITE_DEFAULT_RELAY_URL-<unset>}"\nexit "${FAKE_NPM_EXIT:-0}"\n',
);
chmodSync(join(bin, "npm"), 0o755);
afterAll(() => rmSync(bin, { recursive: true, force: true }));

/** Chạy đúng đoạn build web (trước `&&` đầu tiên) của một script trong package.json. */
function buildWeb(app: "desktop" | "mobile", script: string, extra: Record<string, string> = {}) {
  const dir = fileURLToPath(new URL(`../../${app}/`, import.meta.url));
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { scripts: Record<string, string> };
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.VITE_DEFAULT_RELAY_URL;
  Object.assign(env, extra, { PATH: `${bin}${delimiter}${process.env.PATH ?? ""}` });
  return spawnSync(pkg.scripts[script]!.split(" && ")[0]!, { cwd: dir, env, shell: true, encoding: "utf8" });
}

describe.skipIf(process.platform === "win32").each([
  ["desktop", "build"],
  ["mobile", "sync"],
] as const)("địa chỉ máy chủ lúc build app %s", (app, script) => {
  it("không đặt biến thì dùng máy chủ mặc định", () => {
    const result = buildWeb(app, script);
    expect(result.stdout).toContain("args=--prefix ../web run build");
    expect(result.stdout).toContain(`url=${DEFAULT_URL}\n`);
    expect(result.status).toBe(0);
  });

  it("đặt biến khác thì theo biến đó", () => {
    const result = buildWeb(app, script, { VITE_DEFAULT_RELAY_URL: "https://relay.example.test" });
    expect(result.stdout).toContain("url=https://relay.example.test\n");
  });

  it("đặt rỗng thì giữ rỗng", () => {
    const result = buildWeb(app, script, { VITE_DEFAULT_RELAY_URL: "" });
    expect(result.stdout).toContain("url=\n");
  });

  it("build web lỗi thì script dừng với mã lỗi", () => {
    expect(buildWeb(app, script, { FAKE_NPM_EXIT: "3" }).status).not.toBe(0);
  });
});
