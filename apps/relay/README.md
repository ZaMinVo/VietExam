# VietExam relay

Máy chủ trung gian chỉ giữ bản mã (ADR 0002 §3). Chạy: `npm --workspace=apps/relay start` (Node ≥ 24).

| Biến | Mặc định | Ý nghĩa |
| --- | --- | --- |
| `PORT`, `HOST` | `8787`, `127.0.0.1` | Địa chỉ nghe. TLS do reverse proxy lo. |
| `RELAY_DB` | `relay.sqlite` | Tệp dữ liệu tạm; không sao lưu. |
| `PUBLIC_WEB_URL` | `http://localhost:4173` | `join_url_base` = giá trị này + `/s`. Link QR: `<join_url_base>/<session_id>#k=<khóa>`. |
| `ALLOWED_ORIGINS` | (trống) | Origin được gọi chéo, so khớp chính xác, ngăn bằng dấu phẩy. App desktop: `app://vietexam`; app iOS: `capacitor://localhost` (mọi app Capacitor iOS dùng chung origin này). `null` và `*` bị bỏ qua. |
| `TRUST_PROXY` | (tắt) | `1` chỉ khi đứng sau đúng một reverse proxy có thêm `X-Forwarded-For`. |

- Phiên đóng nhận bài khi giáo viên đóng hoặc tới `ends_at`; bị xóa cứng sau 24 giờ.
- Ack xóa bản mã của bài đã nộp. Relay giữ `attempt_id`, `seq`, cờ nộp tới khi phiên bị xóa, để đếm đúng và để bài gửi lại muộn không sống lại.
- `/live` là SSE cần header `Authorization`, nên phía web đọc bằng `fetch` (không dùng `EventSource`).
- Giới hạn: đề và đáp án 2 MB, mỗi bài 64 KB, 200 bài mỗi phiên, 500 phiên; tần suất 120 PUT/phút mỗi `(session_id, attempt_id)`, 6.000/phút mỗi phiên, 10.000/phút mỗi IP (giới hạn thô cho NAT trường), 20 phiên mới/giờ mỗi IP.
