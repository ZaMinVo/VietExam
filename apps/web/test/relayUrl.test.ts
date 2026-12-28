import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ackAttempts,
  closeLiveSession,
  createLiveSession,
  defaultRelayUrl,
  deleteLiveSession,
  publishReveal,
  pullAttempts,
  RelayHttpError,
} from "../src/teacher/live/relayTeacherClient";
import { fetchSession } from "../src/student/relayClient";
import { fetchScanSession } from "../src/scanner/relayScannerClient";

describe("defaultRelayUrl", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("web http(s) dùng origin, bỏ qua VITE_DEFAULT_RELAY_URL", () => {
    vi.stubEnv("VITE_DEFAULT_RELAY_URL", "https://relay.example.test");
    expect(defaultRelayUrl("https://exam.vietexam.vn")).toBe("https://exam.vietexam.vn");
  });

  it("app desktop dùng VITE_DEFAULT_RELAY_URL khi có", () => {
    vi.stubEnv("VITE_DEFAULT_RELAY_URL", " https://relay.example.test/ ");
    expect(defaultRelayUrl("app://vietexam")).toBe("https://relay.example.test");
  });

  it("app desktop để trống khi biến vắng, rỗng hoặc không phải http(s)", () => {
    for (const value of [undefined, "", "relay.example.test", "file:///tmp/relay"]) {
      vi.stubEnv("VITE_DEFAULT_RELAY_URL", value);
      expect(defaultRelayUrl("app://vietexam")).toBe("");
    }
  });

  it("dùng origin khi là http hoặc https", () => {
    expect(defaultRelayUrl("http://127.0.0.1:4173")).toBe("http://127.0.0.1:4173");
    expect(defaultRelayUrl("https://exam.vietexam.vn/some/path")).toBe("https://exam.vietexam.vn");
  });

  it("trả rỗng khi origin không phải http(s) (app:// desktop, file://, rỗng)", () => {
    expect(defaultRelayUrl("app://vietexam")).toBe("");
    expect(defaultRelayUrl("file:///Applications/VietExam.app")).toBe("");
    expect(defaultRelayUrl("")).toBe("");
    expect(defaultRelayUrl(undefined)).toBe("");
  });
});

describe("createLiveSession khi không tới được relay", () => {
  const MESSAGE = "Không kết nối được máy chủ thi. Kiểm tra mạng và địa chỉ relay.";

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    ["Thi online", undefined],
    ["nhận ảnh từ điện thoại", "scan" as const],
  ])("%s: fetch ném lỗi thì báo tiếng Việt, giữ lỗi gốc", async (_label, kind) => {
    const cause = new TypeError("Failed to fetch");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(cause));
    const promise = createLiveSession("https://relay.example.test", {
      exam_ciphertext: "x",
      ends_at: "2026-12-28T10:00:00.000Z",
      ...(kind ? { kind } : {}),
    });
    await expect(promise).rejects.toMatchObject({ message: MESSAGE, cause });
  });

  it("relay trả lỗi HTTP thì vẫn báo mã HTTP", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 429 })));
    await expect(
      createLiveSession("https://relay.example.test", { exam_ciphertext: "x", ends_at: "" }),
    ).rejects.toThrow("Không tạo được phiên trên relay (HTTP 429).");
  });
});

const BASE = "https://relay.example.test";
const calls: [string, () => Promise<unknown>][] = [
  ["nhận bài", () => pullAttempts(BASE, "s1", "token-bi-mat", "")],
  ["xác nhận đã nhận", () => ackAttempts(BASE, "s1", "token-bi-mat", [{ attempt_id: "a", seq: 1 }])],
  ["hiện đáp án", () => publishReveal(BASE, "s1", "token-bi-mat", "x")],
  ["đóng phiên", () => closeLiveSession(BASE, "s1", "token-bi-mat")],
  ["xóa phiên", () => deleteLiveSession(BASE, "s1", "token-bi-mat")],
  ["học sinh mở đề", () => fetchSession(BASE, "s1")],
  ["điện thoại chụp mở phiên", () => fetchScanSession(BASE, "s1")],
];

describe("lỗi mạng và lỗi HTTP của relay", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(calls)("%s: mất mạng thì không lọt 'Failed to fetch', giữ lỗi gốc", async (_label, call) => {
    const cause = new TypeError("Failed to fetch");
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(cause));
    const err = await call().then(
      () => null,
      (e: unknown) => e as Error,
    );
    expect(err).toMatchObject({ name: "RelayNetworkError", cause });
    expect(err?.message).not.toMatch(/Failed to fetch|https?:|token-bi-mat/);
    expect(err?.message).toMatch(/Kiểm tra mạng/);
  });

  it.each(calls)("%s: mã HTTP lỗi được giữ ở status", async (_label, call) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
    const err = await call().then(
      () => null,
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(RelayHttpError);
    expect((err as RelayHttpError).status).toBe(503);
  });

  it("tạo phiên trả lỗi HTTP cũng giữ status", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 503 })));
    await expect(createLiveSession(BASE, { exam_ciphertext: "x", ends_at: "" })).rejects.toMatchObject({
      status: 503,
    });
  });

  it("xóa phiên đã mất (404) vẫn coi là xong", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })));
    await expect(deleteLiveSession(BASE, "s1", "t")).resolves.toBeUndefined();
  });
});
