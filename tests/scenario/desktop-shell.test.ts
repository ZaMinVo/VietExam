import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  APP_HOST,
  APP_ORIGIN,
  APP_SCHEME,
  CONTENT_SECURITY_POLICY,
  DEBUG_SWITCHES,
  isAppUrl,
  isExternalUrl,
  isPermissionAllowed,
  refusesToStart,
  resolveAppFile,
} from "../../apps/desktop/src/policy.ts";

// Test thường chỉ kiểm hàm thuần của chính sách (spec "Hàm thuần của chính sách").
// Hành vi của ứng dụng chạy thật được liệt kê ở cuối tệp dưới dạng skip (spec "Phần cần Electron").
const ROOT = join("/", "srv", "web");
const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; " +
  "font-src 'self' data:; media-src 'self' blob:; manifest-src 'self'; worker-src 'self'; " +
  "connect-src 'self' https:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const directive = (name: string) =>
  CONTENT_SECURITY_POLICY.split("; ").find((d) => d.startsWith(`${name} `));

describe("desktop-shell", () => {
  describe("Hàm thuần của chính sách", () => {
    it("Hằng số origin", () => {
      expect([APP_SCHEME, APP_HOST, APP_ORIGIN]).toEqual(["app", "vietexam", "app://vietexam"]);
    });

    it("isAppUrl: đúng giao thức và host; URL sai dạng là false", () => {
      expect(isAppUrl("app://vietexam/student")).toBe(true);
      for (const url of ["app://other/x", "https://vietexam/x", "không phải url", ""]) {
        expect(isAppUrl(url)).toBe(false);
      }
    });
  });

  describe("Phục vụ tệp nội bộ", () => {
    it("Tuyến trong app: /student trả index.html", () => {
      expect(resolveAppFile(ROOT, "app://vietexam/student")).toBe(join(ROOT, "index.html"));
    });

    it("Tệp tĩnh: .js trả đúng tệp", () => {
      expect(resolveAppFile(ROOT, "app://vietexam/assets/a.js")).toBe(join(ROOT, "assets", "a.js"));
    });

    it("Thoát thư mục: đường dẫn có đuôi chứa %2e%2e%2f là null", () => {
      expect(resolveAppFile(ROOT, "app://vietexam/%2e%2e%2fa.js")).toBeNull();
      expect(resolveAppFile(ROOT, "app://vietexam/x/%2e%2e%2f%2e%2e%2f%2e%2e%2fetc/a.js")).toBeNull();
    });

    it("Không đuôi thì luôn về index.html, kể cả khi chứa %2e%2e%2f", () => {
      expect(resolveAppFile(ROOT, "app://vietexam/%2e%2e%2fa")).toBe(join(ROOT, "index.html"));
    });

    it("Lỗi giải mã, byte NUL hoặc host khác là null", () => {
      expect(resolveAppFile(ROOT, "app://vietexam/%zz.js")).toBeNull();
      expect(resolveAppFile(ROOT, "app://vietexam/a%00.js")).toBeNull();
      expect(resolveAppFile(ROOT, "app://other/a.js")).toBeNull();
    });
  });

  describe("Chính sách bảo mật nội dung", () => {
    it("Chuỗi CSP đúng nguyên văn spec", () => {
      expect(CONTENT_SECURITY_POLICY).toBe(CSP);
    });

    it("Relay HTTPS được phép, relay HTTP ngoài app bị chặn (theo connect-src)", () => {
      expect(directive("connect-src")).toBe("connect-src 'self' https:");
    });

    it("Script ngoài bị chặn (theo script-src)", () => {
      expect(directive("script-src")).toBe("script-src 'self'");
    });
  });

  describe("Điều hướng và cửa sổ mới", () => {
    it("Liên kết https và mailto được mở ngoài", () => {
      expect(isExternalUrl("https://example.com/a")).toBe(true);
      expect(isExternalUrl("mailto:a@example.com")).toBe(true);
    });

    it("Điều hướng trong app://vietexam/ thuộc app và không mở ngoài", () => {
      expect(isAppUrl("app://vietexam/teacher")).toBe(true);
      expect(isExternalUrl("app://vietexam/teacher")).toBe(false);
    });

    it("file:, javascript:, http: không thuộc app và không mở ngoài", () => {
      for (const url of ["file:///etc/passwd", "javascript:alert(1)", "http://example.com"]) {
        expect(isExternalUrl(url)).toBe(false);
        expect(isAppUrl(url)).toBe(false);
      }
    });
  });

  describe("Quyền thiết bị", () => {
    const page = "app://vietexam/student";

    it("Camera và ghi clipboard đã làm sạch được cấp", () => {
      expect(isPermissionAllowed("media", page, ["video"])).toBe(true);
      expect(isPermissionAllowed("clipboard-sanitized-write", page)).toBe(true);
    });

    it("Camera kèm micro, chỉ micro hoặc mediaTypes rỗng bị từ chối", () => {
      expect(isPermissionAllowed("media", page, ["video", "audio"])).toBe(false);
      expect(isPermissionAllowed("media", page, ["audio"])).toBe(false);
      expect(isPermissionAllowed("media", page)).toBe(false);
    });

    it("Quyền khác hoặc trang ngoài app bị từ chối", () => {
      expect(isPermissionAllowed("geolocation", page)).toBe(false);
      expect(isPermissionAllowed("media", "https://example.com", ["video"])).toBe(false);
      expect(isPermissionAllowed("clipboard-sanitized-write", "https://example.com")).toBe(false);
    });
  });

  describe("Cứng hoá bản đóng gói", () => {
    const flags = [
      "remote-debugging-port",
      "remote-debugging-pipe",
      "inspect",
      "inspect-brk",
      "inspect-brk-node",
      "inspect-port",
      "inspect-publish-uid",
    ];

    it("DEBUG_SWITCHES gồm đúng 7 cờ", () => {
      expect([...DEBUG_SWITCHES].sort()).toEqual([...flags].sort());
    });

    it("Bản đóng gói từ chối chạy với từng cờ gỡ lỗi; không cờ hoặc bản dev thì chạy", () => {
      for (const flag of flags) {
        expect(refusesToStart(true, (name) => name === flag)).toBe(true);
        expect(refusesToStart(false, (name) => name === flag)).toBe(false);
      }
      expect(refusesToStart(true, () => false)).toBe(false);
    });
  });

  describe("Phần cần Electron/GUI (chưa tự động hoá ở đây)", () => {
    it.skip("Tuyến trong app và tệp tĩnh được trả thật qua app:// [cần Electron]", () => {});
    it.skip("Mọi phản hồi kèm nosniff và CSP; script ngoài và relay HTTP bị chặn thật [cần Electron]", () => {});
    it.skip("window.open https mở trình duyệt hệ thống; will-navigate và webview bị chặn [cần Electron/GUI]", () => {});
    it.skip("Hộp xin quyền thật, tắt kiểm chính tả [cần Electron/GUI]", () => {});
    it.skip("Chạy thường mở một cửa sổ 1280×832, tiêu đề VietExam; menu không reload/devtools [cần Electron/GUI]", () => {});
    it.skip("Mở lần hai đưa cửa sổ cũ lên [cần bản Electron đóng gói]", () => {});
    it.skip("--inspect thoát mã 1; fuses; asar; gói không có *.map, sw.js [cần bản Electron đóng gói]", () => {});
  });
});
