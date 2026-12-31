import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CHECK_INTERVAL_MS,
  createUpdateChecker,
  findUpdate,
  RELEASES_URL,
  releasePageUrl,
  UPDATE_TEXT,
  type UpdateCheckerDeps,
} from "../src/updateCheck.js";

function release(tag: string, extra: Record<string, unknown> = {}) {
  return {
    tag_name: tag,
    draft: false,
    prerelease: false,
    html_url: `https://github.com/ZaMinVo/VietExam/releases/tag/${tag}`,
    assets: ["dmg", "exe", "AppImage"].map((ext) => ({ name: `VietExam.${ext}` })),
    ...extra,
  };
}

describe("chọn bản mới", () => {
  const find = (list: unknown, current = "0.2.0", platform: NodeJS.Platform = "darwin") =>
    findUpdate(list, current, platform);

  it("so theo số và lấy bản lớn nhất", () => {
    expect(find([release("v0.9.1"), release("v0.10.0"), release("v0.2.1")], "0.9.0")).toBe("v0.10.0");
  });

  it("tính cả pre-release", () => {
    expect(find([release("v0.2.1", { prerelease: true })])).toBe("v0.2.1");
  });

  it("không báo bản bằng hoặc cũ hơn", () => {
    expect(find([release("v0.2.0"), release("v0.1.0")])).toBeNull();
    expect(find([])).toBeNull();
  });

  it("bỏ bản nháp, tag lạ và phần tử hỏng", () => {
    const bad = [
      release("v9.0.0", { draft: true }),
      release("v9.0.0-rc1"),
      release("9.0.0"),
      release("v9.0.0/../../x"),
      release("v9.0.0", { assets: "x" }),
      release("v9.0.0", { assets: [null, { name: 1 }] }),
      null,
      "x",
    ];
    expect(find(bad)).toBeNull();
    expect(find([...bad, release("v0.3.0")])).toBe("v0.3.0");
  });

  it.each([
    ["darwin", "a.dmg"],
    ["win32", "a.exe"],
    ["linux", "a.AppImage"],
  ] as const)("%s cần tệp %s", (platform, name) => {
    const only = [release("v0.3.0", { assets: [{ name }] })];
    for (const other of ["darwin", "win32", "linux"] as const) {
      expect(find(only, "0.2.0", other)).toBe(other === platform ? "v0.3.0" : null);
    }
    expect(find(only, "0.2.0", "freebsd")).toBeNull();
  });

  it("phản hồi không phải danh sách là lỗi", () => {
    expect(() => find({ message: "API rate limit exceeded" })).toThrow();
  });

  it("tự ghép địa chỉ trang phát hành", () => {
    expect(releasePageUrl("v0.2.1")).toBe("https://github.com/ZaMinVo/VietExam/releases/tag/v0.2.1");
  });
});

describe("luồng kiểm", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ve-update-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  const NOW = 1_800_000_000_000;

  function setup(options: { list?: unknown; status?: number; fail?: boolean; click?: number; stateFile?: string } = {}) {
    const calls: { url: string; init: RequestInit }[] = [];
    const messages: { message: string; detail?: string; buttons: string[] }[] = [];
    const opened: string[] = [];
    const stateFile = options.stateFile ?? join(dir, "sub", "update-check.json");
    let now = NOW;
    const deps: UpdateCheckerDeps = {
      currentVersion: "0.2.0",
      platform: "darwin",
      stateFile,
      now: () => now,
      fetch: async (url, init) => {
        calls.push({ url, init });
        if (options.fail) throw new TypeError("offline");
        const body = options.list ?? [release("v0.2.1", { html_url: "https://evil.example/x" })];
        return new Response(typeof body === "string" ? body : JSON.stringify(body), { status: options.status ?? 200 });
      },
      showMessage: async (message) => {
        messages.push(message);
        return { response: options.click ?? 0 };
      },
      openExternal: async (url) => {
        opened.push(url);
      },
    };
    const checker = createUpdateChecker(deps);
    return { checker, calls, messages, opened, stateFile, advance: (ms: number) => (now += ms) };
  }

  it("có bản mới thì báo, bấm mở thì mở đúng trang, không theo html_url", async () => {
    const t = setup();
    await t.checker.checkOnStart();
    expect(t.messages).toHaveLength(1);
    expect(t.messages[0]!.buttons).toEqual([UPDATE_TEXT.open, UPDATE_TEXT.later]);
    expect(`${t.messages[0]!.message} ${t.messages[0]!.detail}`).toContain("0.2.1");
    expect(`${t.messages[0]!.message} ${t.messages[0]!.detail}`).toContain("0.2.0");
    expect(t.opened).toEqual(["https://github.com/ZaMinVo/VietExam/releases/tag/v0.2.1"]);
  });

  it("bấm để sau thì không mở gì và không hỏi lại trong 24 giờ", async () => {
    const t = setup({ click: 1 });
    await t.checker.checkOnStart();
    t.advance(CHECK_INTERVAL_MS - 1);
    await t.checker.checkOnStart();
    expect([t.calls.length, t.messages.length, t.opened.length]).toEqual([1, 1, 0]);
    t.advance(1);
    await t.checker.checkOnStart();
    expect(t.calls).toHaveLength(2);
  });

  it("yêu cầu là GET, không thân, token hay cookie, có hạn chờ", async () => {
    const t = setup();
    await t.checker.checkOnStart();
    const { url, init } = t.calls[0]!;
    expect(url).toBe(RELEASES_URL);
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    expect(init.credentials).toBe("omit");
    expect(Object.keys(init.headers as Record<string, string>)).toEqual(["accept"]);
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it.each([
    ["mất mạng", { fail: true }],
    ["bị giới hạn lượt gọi", { status: 403 }],
    ["không phải JSON", { list: "<html>" }],
    ["sai định dạng", { list: { message: "x" } }],
  ])("tự kiểm im lặng khi %s và vẫn tính là đã kiểm", async (_name, options) => {
    const t = setup(options);
    await t.checker.checkOnStart();
    await t.checker.checkOnStart();
    expect([t.calls.length, t.messages.length]).toEqual([1, 0]);
  });

  it("đang dùng bản mới nhất: tự kiểm không hiện gì, kiểm tay thì báo", async () => {
    const t = setup({ list: [release("v0.2.0")] });
    await t.checker.checkOnStart();
    expect(t.messages).toHaveLength(0);
    await t.checker.checkNow();
    expect(t.messages[0]!.message).toBe(UPDATE_TEXT.latest("0.2.0"));
    expect(t.calls).toHaveLength(2);
  });

  it("kiểm tay khi lỗi thì báo chưa kiểm được", async () => {
    const t = setup({ fail: true });
    await t.checker.checkNow();
    expect(t.messages[0]!.message).toBe(UPDATE_TEXT.failed);
    expect(t.opened).toEqual([]);
  });

  it.each([
    ["hỏng", "{"],
    ["sai kiểu", '{"checkedAt":"x"}'],
    ["là null", "null"],
    ["ở tương lai", JSON.stringify({ checkedAt: NOW + 1 })],
  ])("tệp thời điểm %s thì coi như chưa kiểm", async (_name, content) => {
    const stateFile = join(dir, "state.json");
    writeFileSync(stateFile, content);
    const t = setup({ stateFile });
    await t.checker.checkOnStart();
    expect(t.calls).toHaveLength(1);
    expect(JSON.parse(readFileSync(stateFile, "utf8"))).toEqual({ checkedAt: NOW });
  });

  it("không ghi được thời điểm thì không tự gọi, kiểm tay vẫn chạy", async () => {
    writeFileSync(join(dir, "file"), "");
    const t = setup({ stateFile: join(dir, "file", "state.json") });
    await t.checker.checkOnStart();
    expect(t.calls).toHaveLength(0);
    await t.checker.checkNow();
    expect(t.calls).toHaveLength(1);
  });
});
