# ADR 0001 — Kiến trúc MVP VietExam

Trạng thái: **Đề xuất, chờ ZaMin duyệt (Cổng 1)** · 23/12/2026 · Ada
Nguồn: `docs/plans/2026-12-22-proposal.md`

## Bối cảnh

Repo `ZaMinVo/VietExam` đang trống. Ràng buộc: chạy CPU trên máy hoặc trong trình duyệt, không gọi LLM/GPU đám mây, dữ liệu học sinh ưu tiên nằm trên máy giáo viên, có cả web và macOS.

## Năm quyết định

### D1. Đường đi của bài làm: máy chủ trung chuyển (relay) mù nội dung

- Relay Node nhỏ, chỉ giữ **bản mã hóa** của đề và bài làm. Khóa AES-GCM 256-bit do máy giáo viên sinh, nằm trong **phần `#fragment` của link QR**; trình duyệt không bao giờ gửi fragment lên máy chủ, nên relay không đọc được đề, `student_code` hay câu trả lời. Dùng WebCrypto có sẵn, không thêm thư viện.
- Relay chỉ thấy siêu dữ liệu: `session_id`, `attempt_id`, `seq`, cờ `submitted`, kích thước. Đủ để đếm lượt nộp trực tiếp.
- Xóa bài làm ngay khi máy giáo viên báo đã nhận (`ack`); xóa cứng toàn bộ phiên sau 24 giờ dù có ack hay không.
- Không chọn mạng nội bộ: Wi-Fi trường hay chặn các máy thấy nhau (client isolation), và web app giáo viên không mở được cổng nghe.
- **Đánh đổi:** ai có link QR thì đọc được đề (giống mọi quiz QR). Mất link = mất khóa, nên máy giáo viên giữ khóa trong kho cục bộ của phiên.
- **Quay lui:** nếu mã hóa gây trễ tiến độ, tắt mã hóa (TLS + xóa sau ack + TTL 24h) mà không đổi API, vì trường `ciphertext` chỉ đổi thành JSON thường.

### D2. Bài kiểm tra giấy: có, qua nhập `.csv` bảng câu trả lời

Cột: `student_code, variant_code, q1..qN` (phương án theo **thứ tự trong mã đề**). Core quy đổi về `question_id` gốc bằng `AnswerKey`. Bài giấy không có thời gian trả lời, nên báo cáo ghi rõ "không có dữ liệu thời gian" và bỏ cờ đoán nhanh.

### D3. Loại câu hỏi: chỉ một đáp án đúng (MCQ-single)

Schema có `type: "single" | "true_false" | "short"` nhưng MVP chỉ chấp nhận `single`; hai loại kia bị từ chối khi nhập kèm cảnh báo `UNSUPPORTED_TYPE`. Số phương án 2–6.

### D4. `.docx`: giữ nguyên hình và công thức, theo một mẫu đầu vào cố định

- Mỗi câu được giữ dưới dạng **khối OOXML gốc** (đoạn văn, run, hình, công thức OMML) cùng các quan hệ ảnh; khi xuất đề, ghép lại các khối vào một file mẫu. Không chuyển đổi công thức.
- So trùng và tìm kiếm chỉ dùng **phần chữ** trích ra; câu có hình/công thức được gắn `has_media` và nếu phần chữ dưới ~5 token có nghĩa thì gắn `low_confidence_hash`.
- MVP chỉ hỗ trợ **một mẫu soạn đề** (ví dụ `Câu 1.` … `A.` `B.` … và dòng `Đáp án: B`, hoặc phương án gạch chân). Định dạng ngoài mẫu → cảnh báo theo từng câu, không bỏ qua âm thầm.
- **ZaMin (2026-12-23):** đội tự tìm đề công khai trên internet để chốt mẫu; kết quả ở `docs/research/docx-mau-de.md`.

### D5. Hai nền tảng: lần lượt, dùng chung lõi

- `packages/core` thuần TypeScript, không phụ thuộc DOM hay Node, chạy được trong trình duyệt, Node và app desktop.
- Làm trọn cả ba tính năng trên **web** trước. Đóng gói macOS ở mốc M5, sau khi web đạt Cổng 2.
- Khuyến nghị **Tauri 2** cho macOS (nhẹ, truy cập file cục bộ). Cần cài Rust (máy hiện chưa có `cargo`). Phương án thay thế: Electron (không cần Rust, nhưng app nặng ~100 MB). Chốt lại khi bắt đầu M5.

## Quyết định kỹ thuật kèm theo

| Mục | Chọn | Lý do |
| --- | --- | --- |
| Ngôn ngữ | TypeScript strict, Node 24 | Một ngôn ngữ cho lõi, web, relay |
| Repo | npm workspaces: `packages/core`, `apps/web`, `apps/relay` | Không cần thêm công cụ monorepo |
| Web | Vite + React | Phổ biến, Pixel làm nhanh |
| Lưu trữ web | IndexedDB (gói `idb`) | Dữ liệu ở máy giáo viên |
| Lưu trữ relay | `node:sqlite` có sẵn trong Node 24 | Không thêm thư viện; chỉ giữ dữ liệu tạm |
| Câu gần trùng | SimHash 64-bit trên shingle 2 âm tiết, ngưỡng Hamming mặc định 3, Rigel chỉnh theo bộ mẫu tiếng Việt | CPU, nhanh |
| Câu trùng ý (embedding) | **Không có trong MVP.** Thử nghiệm sau khi có bộ mẫu có nhãn của Rigel và số đo tốc độ trên CPU | Mô hình ~118M tham số làm nặng web app; chưa có số đo |
| Tìm kiếm | BM25 tự viết trên chỉ mục cục bộ; không dùng RRF vì chỉ có một bảng xếp hạng | Đúng như proposal |
| Ngẫu nhiên | PRNG có seed (xoshiro128**) tự viết; hòa điểm xếp theo `question_id` | Tất định |
| Báo cáo PDF | In trang HTML ra PDF bằng trình duyệt | Không thêm thư viện |

## Thư viện mới cần duyệt

`typescript`, `vite`, `react`, `react-dom`, `vitest`, `@playwright/test`, `idb`, `papaparse` (đọc CSV), `fflate` (giải nén `.docx` có giới hạn dung lượng), `@xmldom/xmldom` (đọc OOXML trong Node khi kiểm thử), `qrcode-generator`.

Bổ sung, ZaMin duyệt 2026-12-23: `eslint`, `@eslint/js`, `typescript-eslint` (lint, chỉ dev), `@vitest/browser-playwright` (test core trên trình duyệt trong CI). Thêm thư viện ngoài danh sách này phải hỏi lại.

Bổ sung 23/12/2026: Kestrel đã thêm `eslint`, `@eslint/js`, `typescript-eslint` (chỉ devDependencies, phục vụ lint trong CI) ở bước 0.1 **trước khi hỏi**; ZaMin đã xác nhận giữ (xem dòng trên). TypeScript ghim 6.0.3 vì `typescript-eslint` chưa hỗ trợ 7.x. Đề xuất cho M2, ZaMin đã duyệt (xem dòng trên): `@vitest/browser-playwright` để chạy test core trên Chromium/WebKit trong CI.
- **23/12/2026 (Ada):** ZaMin duyệt `@types/react` và `@types/react-dom` (chỉ dev) để thay khai báo kiểu tự viết trong `apps/web`.
- **23/12/2026 (Ada):** ZaMin duyệt `antd@6.7.4` (dependency của `apps/web`, chỉ dùng cho phần giáo viên; màn học sinh không tải `antd`). `@ant-design/icons` **chưa** duyệt. Xem `docs/plans/2026-12-23-ant-design.md`.
