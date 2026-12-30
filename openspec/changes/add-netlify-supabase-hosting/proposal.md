# Thêm cách triển khai thi online bằng Netlify và Supabase

Trạng thái: ĐÃ DUYỆT Cổng 1 ngày 30/12/2026. Chưa tạo tài khoản, chưa triển khai.

## Quyết định của chủ dự án (30/12/2026)

1. Chấp nhận Netlify giữ IP và URL; ghi rõ trong trang quyền riêng tư.
2. Dùng hàm cổng ở Netlify.
3. Đếm trực tiếp theo đoạn, kèm sửa web và app để tự nối lại.
4. Gói Free; không dùng Supabase Pro; chưa có tên miền riêng (quay lui bằng cách tạo phiên và link mới trên máy chủ Docker).
5. Chỉ thêm hai thư viện: `supabase` 3.8.0 và `postgres` 4.4.0.
6. Vùng Singapore được dùng cho bản thử. **Bắt buộc hỏi tư vấn luật trước khi thi thật.**
7. Mã giáo viên để tạo phiên: change riêng.
8. Email liên hệ về quyền riêng tư để trống. **Bắt buộc điền trước khi thi thật.**

Phần cần tài khoản thật (thử trên project thử) làm sau; trước đó kiểm bằng Supabase chạy tại máy.

## Why

Thi online hiện cần một máy chủ do chủ dự án tự chạy (Node + SQLite trong Docker). Chủ dự án muốn bỏ phần tự chạy đó: web nằm trên Netlify, dữ liệu thi tạm nằm ở Supabase, mà mã hóa đầu cuối, các giới hạn và hạn xóa 24 giờ vẫn giữ.

## What Changes

- Thêm cách triển khai thứ hai cho web và `/v1`. Cách Docker hiện tại giữ nguyên để quay lui.
- Netlify phục vụ web tĩnh với đúng bộ header bảo mật đang có trong `deploy/Caddyfile`.
- Một hàm nhỏ ở Netlify ("cổng") nhận `/v1/*`, xác định IP, ký yêu cầu rồi chuyển sang Supabase.
- Một Supabase Edge Function cùng các hàm Postgres làm thay việc của relay. Trình duyệt không có quyền đọc hay ghi bảng.
- Cùng một bộ test hợp đồng chạy với relay hiện tại và với phần máy chủ mới.
- Web và app bản mới tự nối lại khi luồng đếm trực tiếp kết thúc êm. Bản cũ vẫn dùng được API.
- Trang quyền riêng tư nói rõ Netlify và Supabase giữ nhật ký truy cập gì.

### Những điểm không giữ y hệt

| Hiện nay | Khi dùng Netlify + Supabase |
|---|---|
| Không có nhật ký truy cập | Netlify giữ IP và URL (có mã phiên, mã lượt làm). Không tắt được theo tài liệu đã đọc. |
| Một luồng SSE kéo dài cả buổi | Luồng phía Supabase bị chia đoạn. Cổng nối các đoạn lại; vẫn có thể bị cắt và nối lại. |
| Sự kiện đếm phát ngay ở mỗi lần nộp | Chậm tối đa khoảng 2 giây; nhiều lần nộp sát nhau gộp thành một sự kiện. |
| SQLite ghi đè dữ liệu đã xóa (`secure_delete`) | Postgres chỉ đánh dấu xóa rồi dọn sau; WAL còn thêm một thời gian. Gói Supabase Pro còn sao lưu 7 ngày. |
| Chứa tối đa 1 GiB bản mã | Đề xuất 250 MB vì gói miễn phí chỉ có 500 MB. |
| Mọi lỗi đều là JSON của `/v1` | Lỗi do chính Netlify tạo ra (hết hạn mức, chặn tốc độ) có dạng khác. |

## Capabilities

### New Capabilities

- `online-hosting`: phục vụ web và cổng `/v1` trên Netlify, header, nhật ký, quay lui.
- `online-relay`: phần máy chủ thi trên Supabase, gồm quyền truy cập, giới hạn, đếm trực tiếp, xóa dữ liệu, tương thích với `/v1`.

### Modified Capabilities

Không có. `relay-api`, `stored-data` và `session-encryption` giữ nguyên cho bản Docker; `online-relay` nêu các điểm lệch của bản mới.

## Impact

- **Dữ liệu học sinh:** có. Bản mã bài làm nằm ở Supabase (đề xuất vùng Singapore) và đi qua Netlify. Khóa vẫn chỉ nằm sau dấu `#` trong link, không tới máy chủ. Netlify thấy IP, thời điểm và kích thước gói tin; Supabase chỉ nhận IP đã băm. Cả hai xử lý mã phiên, mã lượt làm và mã giáo viên của phiên khi chuyển yêu cầu, như relay hiện nay; mã giáo viên chỉ được lưu dạng băm.
- **Chấm điểm:** không.
- **Xuất tệp:** không.
- **API `/v1`:** không đổi đường dẫn, phương thức, thân, mã lỗi.
- **Mã dự kiến thêm:** `netlify.toml`, `netlify/edge-functions/`, `supabase/`, `tests/contract/`, `tools/hosting/`.
- **Mã dự kiến sửa:** `apps/web/src/teacher/live/relayTeacherClient.ts`, `apps/web/public/privacy.html`, `SECURITY.md`, `README.md`, cấu hình lint/typecheck, `.github/workflows/`.
- **Thư viện cần duyệt:** `supabase` 3.8.0 (công cụ dòng lệnh, chỉ lúc phát triển và triển khai) và `postgres` 4.4.0 (chỉ trong Supabase Edge Function). Không thêm thư viện vào web, desktop hay mobile.

## Phần không làm

- Không sửa hay gỡ `apps/relay`, `deploy/` và cách chạy Docker.
- Không thêm tài khoản người dùng, Supabase Auth, Realtime hay Storage.
- Không chuyển ngân hàng câu hỏi hoặc kết quả đã chấm lên mạng.
- Không chuyển phiên đang mở từ máy chủ này sang máy chủ kia.
- Không thêm mã giáo viên để tạo phiên; việc này đổi API nên cần change riêng.
- Không đưa lên chạy thật trong change này khi chưa có xác nhận riêng của chủ dự án.
