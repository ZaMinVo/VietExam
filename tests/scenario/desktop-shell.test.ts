import { describe, it } from "vitest";

// Spec desktop-shell nêu đường dẫn apps/desktop/src/policy.ts nhưng không công bố tên hàm,
// chữ ký và định dạng trả về; đồng thời phần cứng hoá bản đóng gói cần chạy Electron thực.
// Theo quy tắc "viết test không xem code", ghi nhận các scenario cần bổ sung spec hoặc chạy E2E desktop.
describe("desktop-shell", () => {
  describe("Phục vụ tệp nội bộ", () => {
    it.skip("Tuyến trong app (app://vietexam/student -> index.html) [thiếu chữ ký API policy.ts trong spec]", () => {});
    it.skip("Tệp tĩnh .js có trong gói [thiếu chữ ký API policy.ts trong spec]", () => {});
    it.skip("Thoát thư mục (%2e%2e%2f) trả 404 [thiếu chữ ký API policy.ts trong spec]", () => {});
  });

  describe("Chính sách bảo mật nội dung", () => {
    it.skip("Relay HTTPS được phép [cần Electron/chữ ký policy.ts]", () => {});
    it.skip("Script ngoài bị chặn [cần Electron/chữ ký policy.ts]", () => {});
    it.skip("Relay HTTP ngoài app://vietexam bị chặn [cần Electron/chữ ký policy.ts]", () => {});
  });

  describe("Điều hướng và cửa sổ mới", () => {
    it.skip("Liên kết https mở trình duyệt ngoài, không mở cửa sổ app mới [cần Electron/chữ ký policy.ts]", () => {});
    it.skip("Điều hướng trong app://vietexam/ được phép [cần Electron/chữ ký policy.ts]", () => {});
    it.skip("Giao thức file: hoặc javascript: không mở gì [cần Electron/chữ ký policy.ts]", () => {});
  });

  describe("Quyền thiết bị", () => {
    it.skip("Xin camera (video) được cấp [cần Electron/chữ ký policy.ts]", () => {});
    it.skip("Xin camera kèm micro (video + audio) bị từ chối [cần Electron/chữ ký policy.ts]", () => {});
    it.skip("Quyền khác hoặc URL ngoài app bị từ chối [cần Electron/chữ ký policy.ts]", () => {});
  });

  describe("Cứng hoá bản đóng gói", () => {
    it.skip("Chạy thường mở một cửa sổ 1280×832, tiêu đề VietExam [cần bản Electron đóng gói]", () => {});
    it.skip("Mở lần hai đưa cửa sổ cũ lên [cần bản Electron đóng gói]", () => {});
    it.skip("Chạy kèm cờ --inspect thoát mã 1 [cần bản Electron đóng gói]", () => {});
  });
});
