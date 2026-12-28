import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DecryptError } from "@vietexam/core/crypto";
import { BackupError } from "../src/teacher/backup";
import {
  RelayHttpError,
  RelayNetworkError,
  toUserMessage,
  USER_ERROR_STEPS,
  type Buoc,
} from "../src/teacher/userError";

const offline = (op?: "ack") => new RelayNetworkError("x", { cause: new TypeError("Failed to fetch"), ...(op ? { op } : {}) });
const http = (status: number) => new RelayHttpError(`Lỗi (HTTP ${status}).`, status);

let log: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  log = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  log.mockRestore();
});

describe("toUserMessage: bảng câu lỗi (mục 4)", () => {
  it.each<[string, unknown, Buoc, string]>([
    ["trộn khi chưa chọn câu", new RangeError("the exam has no questions"), "tron-de",
      'Chưa chọn câu nào. Bấm "Chọn tất cả câu" rồi trộn lại.'],
    ["mất mạng khi nhận bài", offline(), "nhan-bai",
      'Chưa nhận được bài vì mất kết nối. Kiểm tra mạng rồi bấm "Nhận bài" lại.'],
    ["mất mạng khi hiện đáp án", offline(), "hien-dap-an",
      "Chưa hiện được đáp án. Kiểm tra mạng rồi bấm lại."],
    ["mất mạng khi đóng phiên", offline(), "dong-phien",
      "Chưa đóng được phiên. Kiểm tra mạng rồi bấm lại."],
    ["máy chủ 401", http(401), "nhan-bai", "Phiên này đã hết hạn hoặc đã bị xóa. Hãy mở phiên mới."],
    ["máy chủ 403", http(403), "hien-dap-an", "Phiên này đã hết hạn hoặc đã bị xóa. Hãy mở phiên mới."],
    ["máy chủ 404", http(404), "dong-phien", "Phiên này đã hết hạn hoặc đã bị xóa. Hãy mở phiên mới."],
    ["máy chủ 500", http(500), "nhan-bai", "Máy chủ thi đang bận. Đợi một phút rồi bấm lại."],
    ["máy chủ 503", http(503), "mo-phien", "Máy chủ thi đang bận. Đợi một phút rồi bấm lại."],
    ["bộ nhớ đầy", new DOMException("The quota has been exceeded.", "QuotaExceededError"), "luu-de",
      "Máy hết chỗ lưu. Xóa bớt tệp trên máy rồi thử lại."],
    ["học sinh mở đề khi mất mạng", offline(), "tai-de",
      "Chưa tải được đề. Kiểm tra mạng, trang sẽ tự thử lại."],
  ])("%s", (_label, err, buoc, expected) => {
    expect(toUserMessage(err, buoc)).toBe(expected);
    expect(log).not.toHaveBeenCalled();
  });

  it("đã lưu bài nhưng mất mạng lúc xác nhận thì không nói là chưa nhận", () => {
    expect(toUserMessage(offline("ack"), "nhan-bai")).toBe(
      'Đã lưu bài trên máy nhưng chưa xác nhận được với máy chủ. Kiểm tra mạng rồi bấm "Nhận bài" lại.',
    );
  });

  it("phiên chụp phiếu mất mạng gọi đúng nút Kéo ảnh ngay", () => {
    expect(toUserMessage(offline(), "nhan-anh")).toBe(
      'Chưa nhận được ảnh phiếu vì mất kết nối. Kiểm tra mạng rồi bấm "Kéo ảnh ngay" lại.',
    );
    expect(toUserMessage(offline("ack"), "nhan-anh")).toBe(
      'Đã lưu ảnh phiếu trên máy nhưng chưa xác nhận được với máy chủ. Kiểm tra mạng rồi bấm "Kéo ảnh ngay" lại.',
    );
  });

  it("lỗi lưu đề đang chấm không bảo bấm trộn lại", () => {
    expect(toUserMessage(new Error("boom"), "chon-de-cham")).toBe(
      "Chưa lưu được đề đang chấm. Chọn lại đề một lần nữa.",
    );
  });

  it("404 khi mở phiên mới không bảo là phiên hết hạn", () => {
    expect(toUserMessage(http(404), "mo-phien")).toBe(
      "Chưa mở được phiên thi. Kiểm tra địa chỉ máy chủ rồi bấm lại.",
    );
  });

  it("học sinh và điện thoại chụp được bảo xin mã QR mới", () => {
    expect(toUserMessage(http(404), "tai-de")).toBe(
      "Phiên này đã hết hạn hoặc đã bị xóa. Hãy xin giáo viên mã QR mới.",
    );
    expect(toUserMessage(http(404), "mo-phien-chup")).toBe(
      "Phiên này đã hết hạn hoặc đã bị xóa. Hãy quét mã QR mới trên máy tính.",
    );
  });
});

describe("toUserMessage: lỗi do ứng dụng tự viết được giữ nguyên", () => {
  it.each<[unknown]>([
    [new Error("Không tìm thấy kho câu hỏi.")],
    [new Error("Môn, lớp và năm học phải có từ 1 đến 40 ký tự.")],
    [new Error("File .docx lớn hơn 20 MB.")],
    [new Error("Ảnh quá lớn (9000×100 px, vượt giới hạn 4096 px mỗi chiều).")],
    [new BackupError("Tệp sao lưu bị hỏng hoặc không phải của VietExam.")],
    [new DecryptError()],
  ])("%s", (err) => {
    expect(toUserMessage(err, "nhap-tep")).toBe((err as Error).message);
  });

  it("câu từ chối mã QR được giữ ý nhưng bỏ địa chỉ", () => {
    const out = toUserMessage(
      new Error("Từ chối tạo mã QR: đường dẫn máy chủ trả về (https://a.test) khác địa chỉ relay đã nhập (https://b.test)."),
      "mo-phien",
    );
    expect(out).toContain("Từ chối tạo mã QR");
    expect(out).not.toMatch(/https?:|\.test/);
  });
});

describe("toUserMessage: lỗi lạ", () => {
  const secret = "https://relay.test/s/abc#k=KHOA-BI-MAT HS-001";

  it.each(USER_ERROR_STEPS)("%s: trả câu chung tiếng Việt, không lọt chuỗi gốc", (buoc) => {
    for (const err of [new Error(`Boom ${secret}`), new TypeError("Failed to fetch"), secret, null, undefined, 42, {}]) {
      const out = toUserMessage(err, buoc);
      expect(out).toMatch(/^(Chưa|Không) .+\. .+\.$/);
      expect(out).not.toMatch(/Boom|Failed|https?:|#k=|KHOA|HS-001/);
    }
  });

  it("câu quen nhưng bị chèn địa chỉ thì không cho qua", () => {
    const err = new Error(`/tmp ${secret}: thiếu hoặc không hỗ trợ hình/công thức đính kèm, hãy nhập lại file đề .docx.`);
    expect(toUserMessage(err, "xuat-tep")).not.toContain("KHOA");
  });

  it("ghi console.error chỉ gồm bước, tên lỗi và mã trạng thái", () => {
    const err = new Error(secret);
    toUserMessage(err, "luu-kho");
    toUserMessage(http(429), "nhan-bai");
    expect(log).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/KHOA|HS-001|relay\.test/);
    expect(log.mock.calls[0]).toEqual(["[VietExam] lỗi ngoài danh sách", { buoc: "luu-kho", name: "Error" }]);
    expect(log.mock.calls[1]).toEqual([
      "[VietExam] lỗi ngoài danh sách",
      { buoc: "nhan-bai", name: "RelayHttpError", status: 429 },
    ]);
  });

  it("tên lỗi do bên ngoài đặt cũng không lọt vào log", () => {
    const err = new Error("x");
    err.name = secret;
    toUserMessage(err, "luu-kho");
    expect(JSON.stringify(log.mock.calls)).not.toContain("KHOA");
  });
});
