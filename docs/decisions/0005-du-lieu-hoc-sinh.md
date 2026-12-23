# ADR 0005 — Dữ liệu học sinh: nơi lưu, thời gian lưu, cách xóa

Trạng thái: **Đã duyệt** (ZaMinVo chốt mốc 7 ngày / 180 ngày ngày 23/12/2026) · Kestrel · Kế hoạch bước 3.5
Đọc mã gốc tại `main` `94031b0`; cập nhật khớp mã thực tế tại `main` `5b394ef` (PR #30, #34, #36, #41, #42, #43). Mỗi mục ghi rõ trạng thái triển khai thực tế.

## 1. Dữ liệu nào là dữ liệu học sinh

`student_code`, đáp án đã chọn, thời gian làm từng câu, `attempt_id`. `student_code` có thể truy ra người thật nếu giáo viên giữ danh sách, nên xử lý như dữ liệu cá nhân. Không thu họ tên, email, số điện thoại.

## 2. Nơi lưu (hiện có)

| Máy | Nơi | Nội dung | Dạng |
| --- | --- | --- | --- |
| Học sinh | IndexedDB `vietexam-student-db` v1 / `attempts` (khóa `session_id`) | `student_code`, đáp án, thời gian, bản chờ gửi | rõ |
| Học sinh | cùng DB / `exams` | đề của phiên | rõ |
| Học sinh | cùng DB / `reveals` | đáp án đúng, lời giải | rõ |
| Relay | SQLite `sessions` | đề và đáp án công bố | bản mã |
| Relay | SQLite `attempts` | bài làm | bản mã + `attempt_id`, `seq`, `submitted` |
| Relay | SQLite `seen` | không có nội dung bài | `attempt_id`, `seq`, `submitted` |
| Giáo viên | IndexedDB `vietexam-teacher-db` v3 / `questions`, `warnings`, `meta`, `media` | kho đề | rõ |
| Giáo viên | cùng DB / `sessions` (khóa `session_id`) | `teacher_token`, khóa phiên, địa chỉ relay, `created_at`, `expires_at` | rõ |
| Giáo viên | cùng DB / `attempts` (khóa `[session_id, attempt_id]`) | bài đã giải mã, `seq`, `submitted` | rõ |
| Học sinh | `window.sessionStorage` (`vietexam-key:<session_id>`) | khóa phiên theo tab để tải lại offline sau khi xóa `#k=` khỏi URL (xóa khi kết thúc/dọn phiên) | rõ (chỉ trong tab) |

Khóa phiên (`#k=`) không được ghi vào IndexedDB, cache, `localStorage` hay gửi lên server. Khi mở liên kết trên máy học sinh (`apps/web/src/student/StudentApp.ts`, PR #34), ứng dụng lưu khóa vào `sessionStorage` theo tab rồi gọi `history.replaceState` để xóa `#k=` khỏi thanh địa chỉ. Service worker chỉ cache vỏ ứng dụng.

## 3. Lưu trữ trên máy giáo viên (đã triển khai, PR #30)

`vietexam-teacher-db` đã nâng lên v3, thêm hai store, mọi bản ghi gắn `session_id`:

- `sessions` (khóa `session_id`): `teacher_token`, khóa phiên, địa chỉ relay, `created_at`, `expires_at`.
- `attempts` (khóa `[session_id, attempt_id]`, index `session_id`): bài đã giải mã, `seq` lớn nhất đã nhận, `submitted`.

Không để dữ liệu học sinh trong `meta`, `localStorage` hay cache của service worker. Kết quả phân tích tính lại từ `attempts`, không lưu riêng; nếu sau này lưu thì phải vào danh sách xóa ở mục 5.

## 4. Thời gian lưu

| Nơi | Quy định | Trạng thái trên `main` `5b394ef` |
| --- | --- | --- |
| Relay, bài đã nộp và đã ack | xóa ngay khi ack | đúng (`attempts`); dòng `seen` giữ tới khi xóa phiên; `-wal` thu gọn `0 B` nhờ `wal_checkpoint(TRUNCATE)` (PR #42) |
| Relay, toàn phiên | tối đa 24 giờ; giáo viên xóa sớm được | đúng (quét mỗi 60 giây, `DELETE /v1/sessions/:id`, `secure_delete`, `checkpoint(TRUNCATE)`) |
| Relay, sao lưu | không sao lưu `relay-data` | đúng theo `deploy/README.md` |
| Máy học sinh | xóa khi đã xem đáp án và rời trang, hoặc sau 7 ngày kể từ `updated_at`, tùy cái nào trước; **không xóa bài còn chờ gửi** trong 24 giờ của phiên | đã triển khai (`clearExpiredStudentSessions` chạy khi mở trang, dọn cả bản ghi mồ côi ở `exams`/`reveals` nhưng giữ `keepSessionId` hiện tại; `clearOtherSessions` giữ bài chờ gửi `< 24h`, PR #41, #43) |
| Máy giáo viên | tới khi giáo viên bấm xóa; nhắc sau 180 ngày | đã triển khai (banner nhắc 180 ngày + nút "Xóa dữ liệu lớp", PR #41) |

7 ngày và 180 ngày đã được ZaMinVo duyệt ngày 23/12/2026 ("Theo đề xuất").

Ghi nhận thêm quyết định cùng ngày của ZaMinVo: làm **web trước** (hoãn bản macOS sau khi bản web release); **chưa cần** tra phương án/giá thuê VPS và tên miền.

## 5. Cách xóa

### Nút "Xóa dữ liệu lớp" (máy giáo viên, đã triển khai — PR #41)

Khác nút "Xóa kho" hiện có (`clearAllData()` xóa `questions`, `warnings`, `meta`, `media`). "Xóa dữ liệu lớp" **không** đụng kho đề. Theo thứ tự:

1. Hỏi xác nhận, nêu số phiên và số bài sẽ mất; nhắc xuất báo cáo trước nếu cần.
2. Với mỗi phiên chưa hết hạn: gọi `DELETE /v1/sessions/:id` bằng `teacher_token`. `204` hoặc `404` là xong.
3. Xóa bản ghi trong `attempts`, rồi `sessions`.
4. Xóa trạng thái trong bộ nhớ của trang (bài, khóa, báo cáo).

Nếu bước 2 lỗi (mất mạng hoặc lỗi một phần): vẫn xóa `attempts`, **giữ** các phiên chưa xóa được (`session_id` và `teacher_token`) trong `sessions` để thử lại, và báo rõ "bản mã trên máy chủ tự xóa trước `<expires_at>`". Với phiên đang mở trên màn hình (`resolveClearAllClassResult`, PR #43): nếu phiên đó đã xóa xong trên relay thì hủy SSE và xóa trạng thái trong bộ nhớ; nếu chính nó lỗi thì giữ lại kèm thông báo thử lại. Không báo "đã xóa hết" khi relay chưa xác nhận.

Nghiệm thu: sau khi bấm, DevTools thấy `attempts` và `sessions` rỗng, bốn store kho đề còn nguyên; `GET /v1/sessions/:id` trả `404`.

### Máy học sinh (đã triển khai — PR #34, #41)

- Nút "Xóa dữ liệu trên máy này" gọi `clearSessionData(session_id)`; cảnh báo nếu còn bản chờ gửi.
- Tự xóa theo mục 4 khi mở trang (`clearExpiredStudentSessions(nowMs, keepSessionId)`): dùng `planExpiredStudentCleanup()` (PR #43) xóa các phiên `attempts` ≥ 7 ngày (trừ bài chờ gửi `< 24h`) và các bản ghi mồ côi ở `exams`/`reveals` không có `attempts` tương ứng (trừ `keepSessionId` đang mở để không mất đề vừa cache offline).
- Máy dùng chung: nếu đã có bài của phiên đó, hỏi "Bạn có phải `<mã>` không?"; chọn không thì xóa rồi nhập mã mới.
- **Xóa `#k=` khỏi thanh địa chỉ (khớp mã `StudentApp.ts:68-96`, PR #34):** ngay khi đọc được liên kết có `#k=`, ứng dụng lưu khóa vào `window.sessionStorage` (`vietexam-key:<session_id>`) theo từng tab rồi gọi `history.replaceState` xóa `#k=` khỏi URL. Tải lại **cùng tab** vẫn giữ được khóa và chạy offline bình thường; chỉ khi đóng tab hoặc mở lại URL không còn `#k=` ở tab khác thì mới cần quét lại QR. Khóa trong `sessionStorage` được xóa bằng `removeSavedSessionKey(sessionId)`.

### Relay (hiện có)

Ack → xóa bản đã nộp; `DELETE` phiên → xóa dây chuyền `attempts`, `seen`; quá hạn → quét xóa. Không access log, không ghi thân, token, URL.

## 6. Ngoài tầm của ứng dụng

Tệp giáo viên đã tải xuống (báo cáo, CSV bài giấy), ảnh chụp màn hình, bản sao lưu hồ sơ trình duyệt: nút xóa không với tới. Giao diện phải nói rõ khi xóa.

## 7. Trạng thái việc đã làm

| Việc | Người | Trạng thái |
| --- | --- | --- |
| Store `sessions`, `attempts`; nút "Xóa dữ liệu lớp"; nhắc 180 ngày; đồng bộ state khi xóa lỗi một phần | Pixel / Lin | Đã merge (PR #30, #41, #43) |
| Tự xóa 7 ngày, giữ bài chờ gửi `< 24h`, dọn mồ côi `exams`/`reveals`, nút xóa cảnh báo, hỏi lại mã, xóa `#k=` khỏi URL (lưu tạm `sessionStorage` theo tab) | Pixel / Lin | Đã merge (PR #34, #41, #43) |
| Test xóa phiên làm mất cả `attempts` và `seen` + `WAL` / `checkpoint(TRUNCATE)` | Lin | Đã có (`relay.test.ts:139-143`, PR #42) |
