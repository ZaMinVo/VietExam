# online-hosting Specification

## Purpose

Phục vụ web VietExam và cổng `/v1` trên Netlify, bên cạnh cách chạy Docker hiện có.

## ADDED Requirements

### Requirement: Phục vụ web tĩnh
Netlify SHALL phục vụ bản build của `apps/web` và trả `/index.html` với mã 200 cho đường dẫn trang không có tệp riêng.

#### Scenario: Mở link học sinh
- **WHEN** mở `/s/<mã phiên>`
- **THEN** nhận 200 và nội dung `index.html`

#### Scenario: Không chuyển hướng tệp HTML
- **WHEN** mở `/index.html` hoặc `/privacy.html`
- **THEN** nhận 200, không có chuyển hướng

#### Scenario: Thiếu tệp tài nguyên
- **WHEN** mở `/assets/khong-co.js`
- **THEN** nhận 404, không nhận `index.html`

### Requirement: Header bảo mật của web
Mọi phản hồi web tĩnh SHALL có `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options`, `Referrer-Policy` và `Permissions-Policy` giống giá trị trong `deploy/Caddyfile`.

#### Scenario: Giống bản Docker
- **WHEN** so các header này giữa `netlify.toml` và `deploy/Caddyfile`
- **THEN** giá trị giống hệt nhau

#### Scenario: Trang trả về qua đường dẫn dự phòng
- **WHEN** mở `/s/<mã phiên>`
- **THEN** phản hồi vẫn đủ các header trên

#### Scenario: Script lạ
- **WHEN** trang cố chạy script từ origin khác
- **THEN** trình duyệt chặn theo CSP

### Requirement: Cổng chuyển tiếp /v1
Cổng SHALL chuyển mọi yêu cầu `/v1/*` tới Supabase kèm chữ ký có hạn 60 giây và SHALL NOT chuyển header lạ của khách.

#### Scenario: Yêu cầu hợp lệ
- **WHEN** khách gọi `GET /v1/sessions/<mã>`
- **THEN** nhận đúng mã và thân mà phần máy chủ trả về

#### Scenario: Khách tự khai IP
- **WHEN** khách gửi `X-Forwarded-For` hoặc header nội bộ của cổng
- **THEN** cổng bỏ các giá trị đó và dùng IP do Netlify xác định

#### Scenario: Supabase không phục vụ được
- **WHEN** Supabase trả 402, 540, 544, 546 hoặc không trả lời
- **THEN** khách nhận 500 `{"error":"internal"}` đủ header CORS và `cache-control: no-store`

#### Scenario: Preflight
- **WHEN** khách gửi `OPTIONS`
- **THEN** cổng trả 204 mà không gọi Supabase

### Requirement: Nối các đoạn đếm trực tiếp
Cổng SHALL giữ một luồng SSE tới khách qua nhiều đoạn của phần máy chủ, và khi không nối tiếp được SHALL cắt luồng bằng lỗi thay vì kết thúc êm.

#### Scenario: Hết một đoạn
- **WHEN** đoạn phía Supabase kết thúc do hết giờ
- **THEN** cổng mở đoạn kế tiếp và luồng tới khách không đóng

#### Scenario: Không mở được đoạn kế tiếp
- **WHEN** đoạn kế tiếp lỗi
- **THEN** khách nhận lỗi đọc và tự nối lại

#### Scenario: Phiên bị xóa
- **WHEN** giáo viên xóa phiên
- **THEN** luồng kết thúc êm

### Requirement: Khách tự nối lại khi luồng kết thúc
Web và app bản mới SHALL nối lại luồng đếm khi luồng kết thúc êm mà người dùng chưa dừng theo dõi.

#### Scenario: Kết thúc êm giữa buổi
- **WHEN** luồng kết thúc êm và phiên còn tồn tại
- **THEN** trạng thái là đang nối lại, rồi có số đếm mới

#### Scenario: Người dùng dừng theo dõi
- **WHEN** giáo viên rời màn hình ngay lúc đang chờ nối lại
- **THEN** không có kết nối mới

#### Scenario: Phiên không còn
- **WHEN** lần nối lại nhận 401 hoặc 404
- **THEN** trạng thái là đã đóng và không thử nữa

### Requirement: Nhật ký và thông báo quyền riêng tư
Mã của cổng SHALL NOT ghi IP, URL, thân, mã giáo viên hay mã học sinh, và trang quyền riêng tư SHALL nêu nhật ký do Netlify và Supabase tự giữ.

#### Scenario: Yêu cầu thành công
- **WHEN** học sinh nộp bài
- **THEN** mã của cổng không ghi dòng nào

#### Scenario: Lỗi ngoài dự kiến
- **WHEN** cổng gặp lỗi có thông điệp chứa dữ liệu của yêu cầu
- **THEN** chỉ tên loại lỗi được ghi

#### Scenario: Đọc trang quyền riêng tư
- **WHEN** mở `/privacy.html`
- **THEN** thấy nơi lưu, loại dữ liệu nhật ký và thời hạn giữ của từng nhà cung cấp

### Requirement: Cô lập khóa theo môi trường
Khóa của cổng SHALL chỉ nằm trong biến môi trường của Netlify và SHALL NOT có trong bản build web hay bản xem trước.

#### Scenario: Quét bản build
- **WHEN** quét `apps/web/dist` sau khi build với khóa giả
- **THEN** không thấy giá trị khóa

#### Scenario: Bản xem trước
- **WHEN** bản xem trước gọi `/v1/*`
- **THEN** không chạm được phần máy chủ thật

#### Scenario: Thiếu khóa
- **WHEN** cổng chạy mà thiếu một biến bắt buộc
- **THEN** trả 500 `internal` và không chuyển yêu cầu đi

### Requirement: Giữ đường quay lui Docker
Cách chạy Docker trong `deploy/` và `apps/relay` SHALL tiếp tục chạy độc lập với Netlify và Supabase.

#### Scenario: Chạy lại bằng Docker
- **WHEN** dựng bản Docker theo hướng dẫn hiện có, không có tài khoản Netlify hay Supabase
- **THEN** tạo phiên, nộp bài và nhận bài được

#### Scenario: Phiên đang mở lúc chuyển
- **WHEN** chuyển sang bản Docker, ở một địa chỉ mới, khi còn phiên ở Supabase
- **THEN** giáo viên tạo phiên mới và gửi link mới; bài chưa gửi vẫn nằm trong trình duyệt dưới địa chỉ cũ và không chuyển sang phiên mới

#### Scenario: Test của relay
- **WHEN** chạy bộ test hiện có của `apps/relay`
- **THEN** đạt mà không sửa test
