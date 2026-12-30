# Chính sách bảo mật

## Secrets

- Không đưa khóa, token, mật khẩu, chứng chỉ vào mã, log, cấu hình hay fixture.
- Cục bộ: để trong `.env` (đã bị git bỏ qua). Chỉ commit `.env.example` với tên biến, không có giá trị.
- CI/triển khai: dùng GitHub Actions secrets hoặc kho secrets của máy chủ; chỉ cấp cho job cần dùng.
- Không chạy mã từ PR của fork với quyền truy cập secrets (không dùng `pull_request_target` để checkout mã PR).
- Lỡ commit secret: thu hồi và cấp lại ngay. Xóa khỏi lịch sử không thay cho thu hồi.

## Thi online (Netlify + Supabase)

Cách đặt biến, thay khóa và quay lui: [docs/ops/thi-online.md](docs/ops/thi-online.md).

- Trình duyệt chỉ gọi `/v1` ở Netlify, không giữ khóa nào của Supabase. Data API của project tắt.
- Hàm `relay` nối cơ sở dữ liệu bằng vai trò `relay_fn`, chỉ có `EXECUTE` trên các hàm liệt kê; không đọc khóa quản trị mà Supabase đặt sẵn. Ai sửa được mã hàm thì dùng được khóa đó, nên quyền triển khai phải giữ chặt.
- `verify_jwt` tắt cho hàm `relay`: chữ ký HMAC của cổng thay thế. Gọi thẳng hàm mà không có chữ ký nhận 404, nhưng vẫn tính vào hạn mức lượt gọi.
- Khóa của cổng chỉ nằm ở Netlify (ngữ cảnh Production) và Supabase; khóa triển khai chỉ nằm trong môi trường GitHub `online-production`.
- Máy chủ chỉ giữ bản mã, tối đa 24 giờ trong bảng. Netlify giữ IP và URL (có mã phiên, mã lượt làm); Supabase chỉ nhận IP đã băm.
- Trước khi thi thật (bắt buộc): điền email liên hệ về quyền riêng tư; hỏi tư vấn luật về dữ liệu đặt ở Singapore.

## Dữ liệu học sinh

- Không commit dữ liệu học sinh thật. Fixture phải tự soạn hoặc đã ẩn danh.
- Không log nội dung bài làm, `student_code`, khóa mã hóa hay link có `#k=`.

## Thư viện

- Chỉ dùng thư viện đã duyệt; luôn commit `package-lock.json`; CI cài bằng `npm ci --ignore-scripts`.

## Báo lỗ hổng

Không mở issue công khai. Báo riêng cho chủ repo (`@ZaMinVo`).
