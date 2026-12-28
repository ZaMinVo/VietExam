/**
 * Đổi lỗi bất kỳ thành câu tiếng Việt hiện cho người dùng.
 * Chỉ cho qua câu do ứng dụng tự viết; lỗi lạ trả câu chung của bước đang làm.
 * File này không import gì để trang học sinh và trang chụp dùng được mà không kéo theo mã giáo viên.
 */

/** Relay trả mã HTTP lỗi. */
export class RelayHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "RelayHttpError";
  }
}

/** Không tới được relay: mất mạng, CORS hoặc quá thời gian chờ. */
export class RelayNetworkError extends Error {
  /** `ack`: dữ liệu đã lưu trên máy, chỉ bước xác nhận với máy chủ bị hỏng. */
  readonly op: "ack" | undefined;

  constructor(message: string, options: { cause: unknown; op?: "ack" }) {
    super(message, { cause: options.cause });
    this.name = "RelayNetworkError";
    this.op = options.op;
  }
}

/** Câu chung của từng bước, dùng khi không biết rõ lỗi gì. */
const STEP_MESSAGES = {
  "tai-du-lieu": "Chưa đọc được dữ liệu trên máy. Tải lại trang rồi thử lại.",
  "chuyen-kho": "Chưa chuyển được kho. Chọn lại kho một lần nữa.",
  "luu-kho": "Chưa lưu được thông tin kho. Kiểm tra lại rồi bấm lưu lần nữa.",
  "xoa-kho": "Chưa xóa được kho. Tải lại trang rồi thử lại.",
  "luu-cau-hoi": "Chưa lưu được thay đổi của câu hỏi. Bấm lại một lần nữa.",
  "xoa-cau": "Chưa xóa được câu hỏi. Bấm \"Xóa\" lại.",
  "nhap-tep": "Chưa nhập được tệp. Kiểm tra lại tệp rồi chọn lại.",
  "luu-cau-hinh": "Chưa lưu được cài đặt trộn đề. Thử chỉnh lại một lần nữa.",
  "tron-de": "Chưa trộn được đề. Kiểm tra các câu đã chọn rồi trộn lại.",
  "luu-de": "Chưa lưu được đề vào kho. Bấm trộn lại.",
  "xuat-tep": "Chưa tạo được tệp tải về. Bấm tải lại.",
  "rut-ma-tran": "Chưa rút được câu theo ma trận. Kiểm tra số câu rồi thử lại.",
  "luu-danh-sach": "Chưa lưu được danh sách. Thử nhập lại.",
  "mo-phien": "Chưa mở được phiên thi. Kiểm tra địa chỉ máy chủ rồi bấm lại.",
  "khoi-phuc-phien": "Chưa mở lại được phiên thi cũ. Tải lại trang rồi thử lại.",
  "nhan-bai": "Chưa nhận được bài. Bấm \"Nhận bài\" lại.",
  "nhan-anh": "Chưa nhận được ảnh phiếu. Bấm \"Kéo ảnh ngay\" lại.",
  "chon-de-cham": "Chưa lưu được đề đang chấm. Chọn lại đề một lần nữa.",
  "hien-dap-an": "Chưa hiện được đáp án. Bấm lại một lần nữa.",
  "dong-phien": "Chưa đóng được phiên. Bấm lại một lần nữa.",
  "xoa-phien": "Chưa xóa được phiên. Bấm lại một lần nữa.",
  "tai-de": "Chưa tải được đề. Trang sẽ tự thử lại.",
  "xem-dap-an": "Chưa kiểm tra được đáp án. Bấm lại một lần nữa.",
  "mo-phien-chup": "Chưa mở được phiên chụp phiếu. Quét lại mã QR.",
  "xu-ly-anh": "Chưa xử lý được ảnh. Chụp hoặc chọn lại ảnh.",
} as const;

export type Buoc = keyof typeof STEP_MESSAGES;

export const USER_ERROR_STEPS = Object.keys(STEP_MESSAGES) as Buoc[];

/** Câu khi mất mạng; bước không có ở đây dùng câu chung cộng lời nhắc kiểm tra mạng. */
const OFFLINE_MESSAGES: Partial<Record<Buoc, string>> = {
  "nhan-bai": "Chưa nhận được bài vì mất kết nối. Kiểm tra mạng rồi bấm \"Nhận bài\" lại.",
  "nhan-anh": "Chưa nhận được ảnh phiếu vì mất kết nối. Kiểm tra mạng rồi bấm \"Kéo ảnh ngay\" lại.",
  "hien-dap-an": "Chưa hiện được đáp án. Kiểm tra mạng rồi bấm lại.",
  "dong-phien": "Chưa đóng được phiên. Kiểm tra mạng rồi bấm lại.",
  "xoa-phien": "Chưa xóa được phiên. Kiểm tra mạng rồi bấm lại.",
  "mo-phien": "Không kết nối được máy chủ thi. Kiểm tra mạng và địa chỉ máy chủ.",
  "tai-de": "Chưa tải được đề. Kiểm tra mạng, trang sẽ tự thử lại.",
  "xem-dap-an": "Chưa kiểm tra được đáp án. Kiểm tra mạng rồi bấm lại.",
  "mo-phien-chup": "Chưa mở được phiên chụp phiếu. Kiểm tra mạng rồi thử lại.",
};

/** Câu do ứng dụng (web và core) ném bằng `Error` thường, được giữ nguyên. */
const APP_MESSAGES = new Set([
  "Môn, lớp và năm học phải có từ 1 đến 40 ký tự.",
  "Không tìm thấy kho câu hỏi.",
  "Không thể xóa Kho chung.",
  "File .docx lớn hơn 20 MB.",
  "File .docx bị hỏng hoặc không đúng định dạng.",
  "File chứa khai báo DTD không được phép.",
  "Cấu trúc XML lồng quá sâu.",
  "File có cấu trúc XML quá lớn.",
  "File chứa chuỗi dấu bất thường.",
  "File chứa đường dẫn bất thường bên trong.",
  "Chỉ nhận file .docx không có macro.",
  "File có macro bị từ chối.",
  "Không thể khởi chạy tiến trình xử lý .docx.",
  "Không thể nhận kết quả từ tiến trình xử lý .docx.",
  "Không thể khởi chạy tiến trình đọc phiếu.",
  "Không mở được tệp ảnh này.",
  "Trình duyệt không hỗ trợ canvas 2D.",
  "Trình duyệt không hỗ trợ canvas 2D để đọc ảnh.",
  "Ảnh không có kích thước hợp lệ.",
  "Không nén được ảnh phiếu.",
  "Camera chưa sẵn sàng. Chờ một chút rồi chụp lại.",
  "Tệp ảnh từ điện thoại không phải định dạng JPEG hợp lệ.",
  "Cấu trúc ảnh JPEG không hợp lệ.",
  "Cấu trúc ảnh JPEG bị cắt cụt.",
  "Độ dài header JPEG bị cắt cụt.",
  "Độ dài header JPEG không hợp lệ.",
  "Không tìm thấy SOF header trước dữ liệu ảnh JPEG.",
  "Ảnh JPEG chứa nhiều SOF header không hợp lệ.",
  "Header kích thước JPEG bị cắt cụt.",
  "Kích thước ảnh JPEG không hợp lệ.",
  "Không đọc được kích thước từ header ảnh JPEG.",
  "Địa chỉ máy chủ relay không hợp lệ.",
  "Máy chủ relay trả về đường dẫn quét mã (join_url_base) không hợp lệ.",
  "Trình duyệt chỉ cho mã hóa trên HTTPS hoặc localhost.",
]);

const APP_PATTERNS = [
  /^Ảnh quá lớn \(\d+×\d+ px, vượt giới hạn \d+ px mỗi chiều\)\.$/,
  /^Cấu trúc ảnh JPEG chứa marker không hợp lệ \(0x[0-9A-F]{2}\)\.$/,
  /: đối tượng nhúng kiểu này không được phép xuất\.$/,
  /: thiếu hoặc không hỗ trợ hình\/công thức đính kèm, hãy nhập lại file đề \.docx\.$/,
];

/** Lớp lỗi của ứng dụng mà mọi câu đều do ứng dụng viết. */
const APP_ERROR_NAMES = new Set(["BackupError", "DocxError", "DecryptError"]);

const SESSION_GONE = "Phiên này đã hết hạn hoặc đã bị xóa.";

function nameOf(err: unknown): string {
  return typeof err === "object" && err !== null && "name" in err ? String(err.name) : "";
}

function knownMessage(err: unknown, buoc: Buoc): string | null {
  // DOMException không chắc là `Error` ở mọi trình duyệt nên xét theo tên.
  if (nameOf(err) === "QuotaExceededError") {
    return "Máy hết chỗ lưu. Xóa bớt tệp trên máy rồi thử lại.";
  }

  if (err instanceof RelayNetworkError) {
    if (err.op === "ack") {
      if (buoc === "nhan-anh") {
        return "Đã lưu ảnh phiếu trên máy nhưng chưa xác nhận được với máy chủ. Kiểm tra mạng rồi bấm \"Kéo ảnh ngay\" lại.";
      }
      return "Đã lưu bài trên máy nhưng chưa xác nhận được với máy chủ. Kiểm tra mạng rồi bấm \"Nhận bài\" lại.";
    }
    return OFFLINE_MESSAGES[buoc] ?? `${STEP_MESSAGES[buoc].split(". ")[0]}. Kiểm tra mạng rồi thử lại.`;
  }

  if (err instanceof RelayHttpError) {
    if (err.status >= 500) return "Máy chủ thi đang bận. Đợi một phút rồi bấm lại.";
    // Lúc mở phiên mới thì 401/403/404 là sai địa chỉ máy chủ, không phải phiên hết hạn.
    if (buoc !== "mo-phien" && [401, 403, 404].includes(err.status)) {
      if (buoc === "tai-de" || buoc === "xem-dap-an") return `${SESSION_GONE} Hãy xin giáo viên mã QR mới.`;
      if (buoc === "mo-phien-chup") return `${SESSION_GONE} Hãy quét mã QR mới trên máy tính.`;
      return `${SESSION_GONE} Hãy mở phiên mới.`;
    }
    return null;
  }

  if (!(err instanceof Error)) return null;
  const { message } = err;
  if (message === "the exam has no questions") {
    return "Chưa chọn câu nào. Bấm \"Chọn tất cả câu\" rồi trộn lại.";
  }
  // Câu gốc kèm hai địa chỉ; giữ ý cảnh báo, bỏ địa chỉ.
  if (message.startsWith("Từ chối tạo mã QR:")) {
    return "Từ chối tạo mã QR vì máy chủ trả về địa chỉ khác địa chỉ đã nhập. Kiểm tra lại địa chỉ máy chủ.";
  }
  if (message.includes("://") || message.includes("#k=")) return null;
  const isAppMessage =
    APP_ERROR_NAMES.has(err.name) ||
    APP_MESSAGES.has(message) ||
    APP_PATTERNS.some((pattern) => pattern.test(message));
  return isAppMessage ? message : null;
}

export function toUserMessage(err: unknown, buoc: Buoc): string {
  const known = knownMessage(err, buoc);
  if (known !== null) return known;
  // Không ghi message hay stack: có thể chứa dữ liệu học sinh, địa chỉ hoặc khóa phiên.
  const name = nameOf(err);
  console.error("[VietExam] lỗi ngoài danh sách", {
    buoc,
    name: /^[A-Za-z]{1,40}$/.test(name) ? name : typeof err,
    ...(err instanceof RelayHttpError ? { status: err.status } : {}),
  });
  return STEP_MESSAGES[buoc];
}
