# ADR 0005 — Dữ liệu học sinh: nơi lưu, thời gian lưu, cách xóa

Trạng thái: **Đã duyệt** (ZaMinVo chốt mốc 7 ngày / 180 ngày ngày 23/12/2026) · Kestrel · Kế hoạch bước 3.5
Đọc mã gốc tại `main` `94031b0`; cập nhật trạng thái triển khai sau `main` `2cb6c9a` (PR #30, #34, #36). Mỗi mục ghi rõ **Hiện có** (đã thấy trong mã) hay **Đề xuất** (chưa có).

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
| Giáo viên | IndexedDB `vietexam-teacher-db` v2 / `questions`, `warnings`, `meta`, `media` | kho đề, **chưa có dữ liệu học sinh** | rõ |

Khóa phiên (`#k=`) không được ghi vào IndexedDB, cache hay storage, nhưng còn trên thanh địa chỉ và trong lịch sử trình duyệt của máy học sinh. Service worker chỉ cache vỏ ứng dụng.

Web giáo viên **chưa** tạo phiên, chưa kéo bài. Vì vậy phần lưu bài trên máy giáo viên dưới đây là đề xuất.

## 3. Đề xuất cho máy giáo viên (làm cùng luồng phiên thi)

Nâng `vietexam-teacher-db` lên v3, thêm hai store, mọi bản ghi gắn `session_id`:

- `sessions` (khóa `session_id`): `teacher_token`, khóa phiên, địa chỉ relay, `created_at`, `expires_at`.
- `attempts` (khóa `[session_id, attempt_id]`, index `session_id`): bài đã giải mã, `seq` lớn nhất đã nhận, `submitted`.

Không để dữ liệu học sinh trong `meta`, `localStorage` hay cache của service worker. Kết quả phân tích tính lại từ `attempts`, không lưu riêng; nếu sau này lưu thì phải vào danh sách xóa ở mục 5.

## 4. Thời gian lưu

| Nơi | Đề xuất | Hiện có |
| --- | --- | --- |
| Relay, bài đã nộp và đã ack | xóa ngay khi ack | đúng (`attempts`); dòng `seen` giữ tới khi xóa phiên |
| Relay, toàn phiên | tối đa 24 giờ; giáo viên xóa sớm được | đúng (quét mỗi 60 giây, `DELETE /v1/sessions/:id`, `secure_delete`) |
| Relay, sao lưu | không sao lưu `relay-data` | đúng theo `deploy/README.md` |
| Máy học sinh | xóa khi đã xem đáp án và rời trang, hoặc sau 7 ngày kể từ `updated_at`, tùy cái nào trước; **không xóa bài còn chờ gửi** trong 24 giờ của phiên | **chưa xóa bao giờ** (`clearSessionData` có nhưng không nơi nào gọi) |
| Máy giáo viên | tới khi giáo viên bấm xóa; nhắc sau 180 ngày | chưa có dữ liệu |

7 ngày và 180 ngày đã được ZaMinVo duyệt ngày 23/12/2026 ("Theo đề xuất").

Ghi nhận thêm quyết định cùng ngày của ZaMinVo: làm **web trước** (hoãn bản macOS sau khi bản web release); **chưa cần** tra phương án/giá thuê VPS và tên miền.

## 5. Cách xóa

### Nút "Xóa dữ liệu lớp" (máy giáo viên, đề xuất)

Khác nút "Xóa kho" hiện có (`clearAllData()` xóa `questions`, `warnings`, `meta`, `media`). "Xóa dữ liệu lớp" **không** đụng kho đề. Theo thứ tự:

1. Hỏi xác nhận, nêu số phiên và số bài sẽ mất; nhắc xuất báo cáo trước nếu cần.
2. Với mỗi phiên chưa hết hạn: gọi `DELETE /v1/sessions/:id` bằng `teacher_token`. `204` hoặc `404` là xong.
3. Xóa bản ghi trong `attempts`, rồi `sessions`.
4. Xóa trạng thái trong bộ nhớ của trang (bài, khóa, báo cáo).

Nếu bước 2 lỗi (mất mạng): vẫn xóa `attempts`, **giữ** `session_id` và `teacher_token` trong `sessions` để thử lại, và báo rõ "bản mã trên máy chủ tự xóa trước <expires_at>". Không báo "đã xóa hết" khi relay chưa xác nhận.

Nghiệm thu: sau khi bấm, DevTools thấy `attempts` và `sessions` rỗng, bốn store kho đề còn nguyên; `GET /v1/sessions/:id` trả `404`.

### Máy học sinh (đề xuất)

- Nút "Xóa bài trên máy này" gọi `clearSessionData(session_id)`; cảnh báo nếu còn bản chờ gửi.
- Tự xóa theo mục 4 khi mở trang.
- Máy dùng chung: nếu đã có bài của phiên đó, hỏi "Bạn có phải `<mã>` không?"; chọn không thì xóa rồi nhập mã mới.
- Sau khi nhập khóa, bỏ `#k=` khỏi thanh địa chỉ. Đánh đổi: khóa không được lưu, nên tải lại trang sẽ phải quét lại QR, và offline reload hỏng. **Chưa đề xuất làm**; chờ quyết định.

### Relay (hiện có)

Ack → xóa bản đã nộp; `DELETE` phiên → xóa dây chuyền `attempts`, `seen`; quá hạn → quét xóa. Không access log, không ghi thân, token, URL.

## 6. Ngoài tầm của ứng dụng

Tệp giáo viên đã tải xuống (báo cáo, CSV bài giấy), ảnh chụp màn hình, bản sao lưu hồ sơ trình duyệt: nút xóa không với tới. Giao diện phải nói rõ khi xóa.

## 7. Việc cần làm sau khi duyệt

| Việc | Người | Kiểm |
| --- | --- | --- |
| Store `sessions`, `attempts`; nút "Xóa dữ liệu lớp" | Pixel | Playwright đọc IndexedDB sau khi bấm; relay trả `404` |
| Tự xóa, nút xóa và hỏi lại mã trên web học sinh | Pixel | Playwright máy dùng chung |
| Test xóa phiên làm mất cả `attempts` và `seen` (nếu chưa có) | Lin | test tích hợp |
