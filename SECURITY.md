# Chính sách bảo mật

## Secrets

- Không đưa khóa, token, mật khẩu, chứng chỉ vào mã, log, cấu hình hay fixture.
- Cục bộ: để trong `.env` (đã bị git bỏ qua). Chỉ commit `.env.example` với tên biến, không có giá trị.
- CI/triển khai: dùng GitHub Actions secrets hoặc kho secrets của máy chủ; chỉ cấp cho job cần dùng.
- Không chạy mã từ PR của fork với quyền truy cập secrets (không dùng `pull_request_target` để checkout mã PR).
- Lỡ commit secret: thu hồi và cấp lại ngay. Xóa khỏi lịch sử không thay cho thu hồi.

## Dữ liệu học sinh

- Không commit dữ liệu học sinh thật. Fixture phải tự soạn hoặc đã ẩn danh.
- Không log nội dung bài làm, `student_code`, khóa mã hóa hay link có `#k=`.

## Thư viện

- Chỉ dùng thư viện đã duyệt; luôn commit `package-lock.json`; CI cài bằng `npm ci --ignore-scripts`.

## Báo lỗ hổng

Không mở issue công khai. Báo riêng cho chủ repo (`@ZaMinVo`).
