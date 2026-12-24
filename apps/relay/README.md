# VietExam relay

Máy chủ trung gian chỉ giữ bản mã (ADR 0002 §3). Chạy: `npm --workspace=apps/relay start` (Node ≥ 24).

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `PORT`, `HOST` | `8787`, `127.0.0.1` | Địa chỉ nghe. TLS do reverse proxy lo. |
| `RELAY_DB` | `relay.sqlite` | Tệp dữ liệu tạm; không sao lưu. |
| `PUBLIC_WEB_URL` | `http://localhost:4173` | `join_url_base` = giá trị này + `/s`. Link QR: `<join_url_base>/<session_id>#k=<khóa>`. |
| `ALLOWED_ORIGINS` | (trống) | Origin được gọi chéo, so khớp chính xác, ngăn bằng dấu phẩy. App desktop: `app://vietexam`; app iOS: `capacitor://localhost` (mọi app Capacitor iOS dùng chung origin này). `null` và `*` bị bỏ qua. |
| `TRUST_PROXY` | (tắt) | `1` chỉ khi đứng sau đúng một reverse proxy có thêm `X-Forwarded-For`. |

## Phiên "chấm phiếu" (ADR 0006)

Cùng API với phiên thi; điện thoại chụp đóng vai học sinh, mỗi phiếu là một "bài".

| Việc | Request | Trả lời |
| --- | --- | --- |
| Máy tính tạo phiên | `POST /v1/sessions` `{kind:"scan", exam_ciphertext, ends_at}` | `200 {session_id, teacher_token, join_url_base:"<web>/c", expires_at}` |
| Điện thoại mở link `…/c/<session_id>#k=<khóa>` | `GET /v1/sessions/:id` | `200 {kind:"scan", status, exam_ciphertext, reveal_ciphertext}` |
| Gửi một phiếu | `PUT /v1/sessions/:id/attempts/:uuid` `{seq, submitted:true, ciphertext}` | `200 {stored_seq}` |
| Máy tính nhận | `GET …/live` (SSE `{joined, submitted}`), `GET …/attempts?after=<cursor>` | như phiên thi |
| Đã lưu trên máy tính | `POST …/ack` `{attempt_ids:[{attempt_id, seq}]}` | `200 {deleted}` |

- `exam_ciphertext` là thông tin phiên do máy tính mã hóa (ví dụ số câu trên phiếu); relay không đọc.
- Mỗi phiếu chụp có một `attempt_id` (UUID v4) riêng, tạo khi chụp và giữ trong hàng đợi. Gửi lại cùng `attempt_id` + `seq` không tạo bản thứ hai. Sửa phiếu đã gửi: cùng `attempt_id`, `seq` lớn hơn.
- Mã hóa như bài làm: `encryptBody` với ngữ cảnh `{field:"attempt", sessionId, attemptId, seq}`.

Lỗi (`{error}`), và điện thoại nên làm gì:

| Mã | Khi nào | Hàng đợi |
| --- | --- | --- |
| `400 invalid_request` | thân sai, `submitted` không phải `true` | bỏ phiếu, báo giáo viên |
| `404 not_found` | sai phiên hoặc phiên đã bị xóa | dừng, báo quét lại mã QR |
| `409 session_closed` | giáo viên đã đóng hoặc quá `ends_at` | dừng, giữ phiếu |
| `413 too_large` | thân quá 128 KB | nén ảnh nhỏ hơn rồi gửi lại |
| `429 rate_limited` | quá tần suất, hoặc đủ 200 phiếu trong phiên | chờ rồi thử lại |

## Giới hạn chung

- Phiên đóng nhận bài khi giáo viên đóng hoặc tới `ends_at`; bị xóa cứng sau 24 giờ.
- Ack xóa bản mã của bài đã nộp. Relay giữ `attempt_id`, `seq`, cờ nộp tới khi phiên bị xóa, để đếm đúng và để bài gửi lại muộn không sống lại.
- `/live` là SSE cần header `Authorization`, nên phía web đọc bằng `fetch` (không dùng `EventSource`).
- Giới hạn: đề và đáp án 2 MB, mỗi bài 64 KB (phiếu chấm 128 KB), 200 bài mỗi phiên, 500 phiên; tần suất 120 PUT/phút mỗi `(session_id, attempt_id)`, 6.000/phút mỗi phiên, 10.000/phút mỗi IP (giới hạn thô cho NAT trường), 20 phiên mới/giờ mỗi IP.
