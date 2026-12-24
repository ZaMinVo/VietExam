import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CONTENT_SECURITY_POLICY,
  DEBUG_SWITCHES,
  refusesToStart,
  isAppUrl,
  isExternalUrl,
  isPermissionAllowed,
  resolveAppFile,
} from "../src/policy.ts";

const root = join(sep, "app", "web");

describe("CSP", () => {
  it("cho trang nạp manifest của web, không nới default-src", () => {
    expect(CONTENT_SECURITY_POLICY).toContain("manifest-src 'self'");
    expect(CONTENT_SECURITY_POLICY).toContain("default-src 'none'");
  });
});

describe("resolveAppFile", () => {
  it("phục vụ tệp và đưa route của ứng dụng về index.html", () => {
    expect(resolveAppFile(root, "app://vietexam/assets/a.js")).toBe(join(root, "assets", "a.js"));
    expect(resolveAppFile(root, "app://vietexam/")).toBe(join(root, "index.html"));
    expect(resolveAppFile(root, "app://vietexam/s/abc")).toBe(join(root, "index.html"));
  });

  it("không cho thoát khỏi thư mục web", () => {
    for (const url of [
      "app://vietexam/..%2f..%2fetc%2fhosts.txt",
      "app://vietexam/assets/..%2f..%2f..%2fsecret.js",
      "app://vietexam/%00.js",
      "app://vietexam/%E0%A4%A.js",
      "app://other/index.html",
      "file:///etc/hosts",
    ]) {
      expect(resolveAppFile(root, url), url).toBeNull();
    }
  });
});

describe("điều hướng và liên kết ngoài", () => {
  it("chỉ coi app://vietexam là ứng dụng", () => {
    expect(isAppUrl("app://vietexam/x")).toBe(true);
    expect(isAppUrl("app://vietexam.evil/x")).toBe(false);
    expect(isAppUrl("https://vietexam/")).toBe(false);
  });

  it("chỉ mở https và mailto ra ngoài", () => {
    expect(isExternalUrl("https://example.com")).toBe(true);
    expect(isExternalUrl("mailto:a@example.com")).toBe(true);
    for (const url of ["http://example.com", "file:///etc/hosts", "javascript:alert(1)", "smb://host/x", "khong-phai-url"]) {
      expect(isExternalUrl(url), url).toBe(false);
    }
  });
});

describe("quyền", () => {
  it("chỉ cấp camera và ghi clipboard cho chính ứng dụng", () => {
    expect(isPermissionAllowed("media", "app://vietexam/", ["video"])).toBe(true);
    expect(isPermissionAllowed("clipboard-sanitized-write", "app://vietexam/")).toBe(true);
    expect(isPermissionAllowed("media", "app://vietexam/", ["video", "audio"])).toBe(false);
    expect(isPermissionAllowed("media", "app://vietexam/", [])).toBe(false);
    expect(isPermissionAllowed("geolocation", "app://vietexam/")).toBe(false);
    expect(isPermissionAllowed("media", "https://evil.example/", ["video"])).toBe(false);
  });

  it("CSP không cho script ngoài hay eval", () => {
    expect(CONTENT_SECURITY_POLICY).toContain("script-src 'self';");
    expect(CONTENT_SECURITY_POLICY).not.toContain("unsafe-eval");
  });
});

describe("cờ gỡ lỗi", () => {
  const only = (flag: string) => (name: string) => name === flag;

  it("bản đóng gói từ chối chạy với mọi cờ mở cổng gỡ lỗi", () => {
    expect(DEBUG_SWITCHES).toContain("remote-debugging-port");
    expect(DEBUG_SWITCHES).toContain("remote-debugging-pipe");
    expect(DEBUG_SWITCHES).toContain("inspect");
    for (const flag of DEBUG_SWITCHES) expect(refusesToStart(true, only(flag)), flag).toBe(true);
  });

  it("không chặn bản dev, e2e hay cờ khác", () => {
    expect(refusesToStart(false, () => true)).toBe(false);
    expect(refusesToStart(true, only("user-data-dir"))).toBe(false);
    expect(refusesToStart(true, () => false)).toBe(false);
  });
});
