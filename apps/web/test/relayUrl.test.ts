import { describe, expect, it } from "vitest";
import { defaultRelayUrl } from "../src/teacher/live/relayTeacherClient";

describe("defaultRelayUrl", () => {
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
