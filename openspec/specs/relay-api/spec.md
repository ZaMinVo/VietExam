# relay-api Specification

## Purpose

Đặc tả nền cho hành vi hiện tại của HTTP API của relay.

## Requirements

### Requirement: Cấu hình
Relay SHALL đọc cấu hình từ biến môi trường và đóng khi nhận SIGINT/SIGTERM.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Cách gọi: tiến trình `apps/relay` (HTTP) hoặc `startRelay({database,port,host,publicWebUrl,allowedOrigins,trustProxy,limits,now})` → `{port, sweep, close}`. Relay chỉ giữ bản mã (spec `session-encryption`), không có khoá.

| Biến | Mặc định |
|---|---|
| `RELAY_DB` | `relay.sqlite` |
| `PORT` / `HOST` | `8787` / `127.0.0.1` |
| `PUBLIC_WEB_URL` | `http://localhost:4173` (bỏ `/` cuối) |
| `ALLOWED_ORIGINS` | danh sách phân cách phẩy; bỏ `null`, `*`, rỗng |
| `TRUST_PROXY` | tắt; `1` là bật |
| `RELAY_MAX_STORED_BYTES` | 1 GiB; đặt thì MUST khớp `^[1-9]\d*$` và là số nguyên an toàn, nếu không: lỗi "RELAY_MAX_STORED_BYTES must be a whole number of bytes above zero" |

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Mặc định
- **WHEN** không đặt biến nào
- **THEN** nghe 127.0.0.1:8787

#### Scenario: Chuỗi rỗng
- **WHEN** `RELAY_MAX_STORED_BYTES=""`
- **THEN** dùng 1 GiB

#### Scenario: Giá trị sai
- **WHEN** `RELAY_MAX_STORED_BYTES=1GB`
- **THEN** không khởi động

#### Scenario: Gọi trong test
- **GIVEN** chữ ký công khai sau

Import từ `apps/relay/src/server.ts` (đường dẫn tương đối; Node ≥ 24):
`startRelay(options): Promise<{port: number, sweep(): void, close(): Promise<void>}>`,
`parseAllowedOrigins(value: string|undefined): string[]`, `parseStoredBytes(value: string|undefined): number|undefined`.

| `options` | Mặc định | Ghi chú |
|---|---|---|
| `database: string` | bắt buộc | đường dẫn tệp SQLite |
| `port` / `host` | `8787` / `127.0.0.1` | `port: 0` chọn cổng trống, đọc lại ở `relay.port` |
| `publicWebUrl` | `http://localhost:4173` | |
| `allowedOrigins: string[]` | không origin nào | |
| `trustProxy: boolean` | `false` | |
| `limits` | xem dưới | chỉ cần truyền khoá muốn đổi |
| `now: () => number` | `Date.now` | epoch ms; dùng cho hạn phiên, giờ làm và cửa sổ tốc độ |

`limits` và mặc định: `perIpPerMinute` 10000, `perSessionPerMinute` 6000, `perAttemptPerMinute` 120, `sessionsPerIpPerHour` 20, `attemptsPerSession` 200, `scanAttemptsTotal` 2000, `sessions` 500, `liveStreamsPerSession` 5, `storedBytes` 1073741824.
`sweep()` xoá ngay phiên đã hết hạn theo `now`. Cửa sổ tốc độ bắt đầu ở lần gọi đầu và đặt lại sau 60 s (tạo phiên: 1 giờ).

- **WHEN** người viết test gọi theo chữ ký này
- **THEN** nhận đúng kiểu kết quả đã nêu

### Requirement: Dạng phản hồi và CORS
Mọi phản hồi SHALL có `cache-control: no-store`, `x-content-type-options: nosniff`, `vary: origin`; lỗi là JSON `{"error": mã}`.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

| HTTP | mã |
|---|---|
| 400 | `invalid_request` |
| 401 | `unauthorized` |
| 404 | `not_found` |
| 409 | `session_closed` |
| 413 | `too_large` |
| 429 | `rate_limited` |
| 500 | `internal` |
| 503 | `relay_full` |
| 507 | `storage_full` |

Chỉ origin được liệt kê nhận `access-control-allow-origin`, `allow-methods "GET, POST, PUT, DELETE"`, `allow-headers "authorization, content-type"`, `max-age 600`. `OPTIONS` → 204. requestTimeout 30 s, headersTimeout 10 s, tối đa 1000 kết nối. Chỉ log `relay: request failed: <tên lỗi>` cho lỗi ngoài dự kiến và `storage_full` tối đa một lần mỗi phút.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Origin được phép
- **WHEN** preflight từ origin trong danh sách
- **THEN** 204 kèm các header CORS

#### Scenario: Origin gần giống
- **WHEN** origin chỉ khác cổng hoặc hậu tố
- **THEN** không có `access-control-allow-origin`

#### Scenario: Đường dẫn lạ
- **WHEN** `GET /v2/x`
- **THEN** 404 `not_found`

### Requirement: Hạn mức
Relay SHALL giới hạn tốc độ và dung lượng, vượt thì trả lỗi tương ứng.

Thân: bài 64 KiB, ảnh quét 128 KiB, đề/công bố 2 MiB. Theo phút: 10000 mỗi IP, 6000 mỗi phiên (giáo viên có hạn riêng; ẩn danh tính theo phiên+IP), 120 mỗi lượt. 20 phiên mỗi IP mỗi giờ; 500 phiên; 200 lượt mỗi phiên; phiên quét 2000 lượt tổng, 200 đang chờ; 5 luồng live mỗi phiên. IP là mục cuối `X-Forwarded-For` khi `TRUST_PROXY`, ngược lại địa chỉ socket. Hạn IP (hoặc hạn giáo viên) được tính trước khi định tuyến.

#### Scenario: Trong hạn
- **WHEN** 200 lượt khác nhau nộp vào một phiên thi
- **THEN** đều 200

#### Scenario: Lượt thứ 201
- **WHEN** thêm một lượt mới
- **THEN** 429 `rate_limited`; lượt cũ gửi tiếp vẫn được

#### Scenario: Thân quá lớn
- **WHEN** PUT bài > 64 KiB ở phiên thi
- **THEN** 413 `too_large`

### Requirement: Tạo phiên
`POST /v1/sessions` SHALL nhận `{exam_ciphertext, ends_at, kind?}` và trả 200 `{session_id, teacher_token, join_url_base, expires_at}`.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

`session_id` = base64url 16 byte; `teacher_token` = base64url 32 byte; `join_url_base` = web + `/s` (`quiz`, mặc định) hoặc `/c` (`scan`); `expires_at` ISO. Thân là object JSON UTF-8; bản mã có độ dài chia hết cho 4 và khớp `^[A-Za-z0-9+/]+={0,2}$`; `ends_at` phân tích được, `now < ends_at ≤ now+24h`. Thứ tự kiểm: hạn tạo → thân → bản mã → `ends_at` → `kind` → 503 → 507. Phương thức khác POST → 404.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Phiên thi
- **WHEN** gửi thân hợp lệ không có `kind`
- **THEN** 200, `join_url_base` kết thúc `/s`

#### Scenario: Biên thời gian
- **WHEN** `ends_at = now+24h`
- **THEN** 200; thêm 1 ms thì 400

#### Scenario: kind lạ
- **WHEN** `kind:"x"`
- **THEN** 400

### Requirement: Nộp và cập nhật bài
`PUT /v1/sessions/:id/attempts/:attemptId` với `{seq, submitted, ciphertext}` SHALL chỉ lưu khi `seq` lớn hơn đã thấy, không cần xác thực.

`id` khớp `^[A-Za-z0-9_-]{22}$`, `attemptId` là UUIDv4, `seq` nguyên an toàn ≥ 0. Phiên quét bắt buộc `submitted:true`. `seq ≤` đã lưu → 200 `{stored_seq: cũ}` (kể cả khi đã đóng). Phiên đóng (cờ đóng hoặc quá `ends_at`) → 409. Thành công → 200 `{stored_seq: seq}` và phát sự kiện live. Thứ tự "đã thấy" còn giữ sau khi ack xoá bài.

#### Scenario: Cập nhật
- **WHEN** gửi seq 1 rồi seq 2
- **THEN** `stored_seq` 2, giáo viên chỉ thấy bản mới

#### Scenario: Gửi lại sau mất mạng
- **WHEN** gửi lại cùng seq
- **THEN** 200 cùng `stored_seq`, không nhân đôi

#### Scenario: Đã đóng
- **WHEN** gửi seq mới sau khi đóng
- **THEN** 409 `session_closed`

### Requirement: Học sinh đọc phiên
`GET /v1/sessions/:id` SHALL trả `{status, exam_ciphertext, reveal_ciphertext|null}`, thêm `kind:"scan"` cho phiên quét.

`status` là `open` hoặc `closed`. Phiên không tồn tại hoặc quá `expires_at` → 404.

#### Scenario: Đang mở
- **WHEN** GET phiên vừa tạo
- **THEN** `open`, `reveal_ciphertext` null, không có `kind` với phiên thi

#### Scenario: Quá giờ làm
- **WHEN** quá `ends_at` nhưng chưa hết hạn
- **THEN** `closed`

#### Scenario: Hết hạn
- **WHEN** quá `expires_at`
- **THEN** 404

### Requirement: Thao tác của giáo viên
Các thao tác giáo viên SHALL đòi `Authorization: Bearer <teacher_token>`, sai thì 401.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Relay chỉ lưu SHA-256 hex của token và so sánh thời gian hằng.

| Cách gọi | Kết quả |
|---|---|
| `GET …/attempts?after=N` (`^\d{1,15}`) | `{items:[{attempt_id,seq,submitted,ciphertext,rev}], cursor}`; `cursor` là chuỗi `rev` cuối, hoặc `after` |
| `POST …/ack {attempt_ids:[{attempt_id,seq}]}` (≤64 KiB) | `{deleted}`; chỉ xoá bài đã nộp có seq lưu ≤ seq gửi |
| `POST …/reveal {reveal_ciphertext}` (≤2 MiB) | `{}` |
| `POST …/close` | `{status:"closed"}` |
| `DELETE /v1/sessions/:id` | 204, xoá mọi dữ liệu phiên |
| `GET …/live` | SSE (`text/event-stream`, `x-accel-buffering: no`), `data: {"joined":n,"submitted":m}` khi nối và mỗi lần có bài |

Luồng thứ 6 → 429; luồng đọc chậm (> 64 KiB chờ) bị ngắt. Thao tác khác → 404.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Kéo rồi xác nhận
- **WHEN** kéo với `after=0`, ack bài đã nộp
- **THEN** `deleted` 1; kéo lại không còn bài đó

#### Scenario: Ack seq cũ
- **WHEN** ack seq nhỏ hơn seq đang lưu
- **THEN** `deleted` 0

#### Scenario: Sai token
- **WHEN** token sai hoặc thiếu
- **THEN** 401 `unauthorized`

### Requirement: Lưu trữ và hết hạn
Relay SHALL xoá phiên sau 24 giờ, quét mỗi 60 s và lúc khởi động, và giữ tổng byte bản mã trong hạn mức.

Byte tính = độ dài byte của đề, công bố và bài; tính lại khi khởi động; vượt hạn → 507; ack, xoá, hết hạn giải phóng chỗ. SQLite: `foreign_keys`, `secure_delete`, WAL (checkpoint truncate khi quét). Lược đồ trong spec `stored-data`.

#### Scenario: Khởi động sau thời gian tắt
- **WHEN** mở lại sau khi phiên đã quá 24 giờ
- **THEN** phiên bị xoá

#### Scenario: Đầy
- **WHEN** bài mới làm vượt hạn byte
- **THEN** 507 `storage_full`

#### Scenario: Giải phóng
- **WHEN** xoá một phiên khi đang đầy
- **THEN** nộp lại được
