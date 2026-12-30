// Kiểm tĩnh .github/workflows/deploy-online.yml: CI không trả lời được câu hỏi xác nhận của CLI,
// và các lớp chặn của việc triển khai tay phải còn nguyên.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const workflow = readFileSync(new URL("../../../.github/workflows/deploy-online.yml", import.meta.url), "utf8").replaceAll("\r\n", "\n");

/** Khối của một job: từ dòng "  tên:" tới job kế tiếp. */
function job(name: string): string {
  const block = workflow.split(/^(?= {2}[\w-]+:\n)/m).find((part) => part.startsWith(`  ${name}:\n`));
  if (!block) throw new Error(`Không thấy job ${name}`);
  return block;
}

/** Đoạn bash của bước cổng, bỏ thụt lề. */
const gateScript = job("gate")
  .split("        run: |\n")[1]!
  .replace(/^ {10}/gm, "");

describe("lệnh Supabase trên CI", () => {
  const commands = workflow.split("\n").filter((line) => line.includes("node_modules/.bin/supabase "));

  it("lệnh đổi dữ liệu trên project thật đều có --yes", () => {
    const changing = commands.filter((line) => !line.includes("supabase link "));
    expect(changing.some((line) => line.includes("functions deploy relay"))).toBe(true);
    expect(changing.some((line) => line.includes("db push"))).toBe(true);
    for (const line of changing) expect(line).toMatch(/ --yes(\s|$)/);
  });
});

describe("lớp chặn của Deploy online", () => {
  const dir = mkdtempSync(join(tmpdir(), "deploy-gate-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  // `gh` giả: trả về số check-run đạt.
  writeFileSync(join(dir, "gh"), '#!/bin/sh\necho "$PASSED_CHECKS"\n', { mode: 0o755 });

  function gate(change: Record<string, string> = {}) {
    return spawnSync("bash", ["-e", "-c", gateScript], {
      encoding: "utf8",
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        GITHUB_OUTPUT: join(dir, "output"),
        REPO: "chu/repo",
        REF: "refs/heads/main",
        HEAD_SHA: "a".repeat(40),
        OWNER: "chu",
        ACTOR: "chu",
        TRIGGERING_ACTOR: "chu",
        CONFIRM: "TRIEN KHAI",
        PART: "all",
        COMMIT: "",
        PASSED_CHECKS: "1",
        ...change,
      },
    });
  }

  it("chỉ chạy tay", () => {
    const triggers = workflow.split("\non:\n")[1]!.split(/^(?=\S)/m)[0]!;
    expect(triggers.match(/^ {2}\S+(?=:)/gm)).toEqual(["  workflow_dispatch"]);
  });

  // Bước cổng chạy trên Ubuntu; máy Windows không có sẵn bash.
  describe.skipIf(process.platform === "win32")("bước cổng", () => {
    it("đủ điều kiện thì qua", () => {
      expect(gate().status).toBe(0);
    });

    it.each([
      ["người chạy không phải chủ repo", { ACTOR: "khac" }, "Chỉ chủ repo"],
      ["người chạy lại không phải chủ repo", { TRIGGERING_ACTOR: "khac" }, "Chỉ chủ repo"],
      ["gõ sai câu xác nhận", { CONFIRM: "trien khai" }, "TRIEN KHAI"],
      ["CI chưa xanh", { PASSED_CHECKS: "0" }, "chưa đạt"],
    ])("chặn khi %s", (_, change, message) => {
      const result = gate(change);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain(message);
    });

    it("đòi đủ ba check của CI", () => {
      expect(gateScript).toContain("for name in check e2e supabase; do");
    });
  });

  it("job đụng tới project thật đi qua cổng và môi trường online-production", () => {
    expect(job("supabase")).toContain("needs: gate\n");
    expect(job("web")).toContain("needs: [gate, supabase]\n");
    expect(job("web")).toContain("needs.gate.result == 'success'");
    for (const name of ["supabase", "web"]) expect(job(name)).toContain("    environment: online-production\n");
  });
});
