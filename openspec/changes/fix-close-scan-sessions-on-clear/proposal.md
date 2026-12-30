# fix-close-scan-sessions-on-clear

## Why
Khi giáo viên bấm "Xóa dữ liệu lớp", ứng dụng chỉ nhớ và đóng một phiên nhận ảnh đang nằm trong bộ nhớ của thẻ hiện tại (`__omrActiveScanSession__`). Các phiên tạo từ thẻ khác (hoặc đã bị phiên mới ghi đè) không được đóng; lỗi `/close` bị nuốt và khóa đã bị xóa nên không thể thử lại.

Ngoài ra, lối thoát sớm trước khi đóng, `join_url_base` sai origin làm mất token phiên vừa tạo, thao tác đóng S1 ở một thẻ có thể xóa khóa đang giữ S2, và xóa dữ liệu lớp gọi `closeLocalOnly()` trước khi giao dịch IndexedDB hoàn tất (nếu giao dịch lỗi thì khóa đã mất).

## What Changes
- Ghi sổ **mọi** phiên nhận ảnh do trình duyệt tạo trong store `meta` theo từng dòng `__omrScanSession__/<sessionId>` (không lưu khóa giải mã hay liên kết; không tăng `DB_VERSION`; không đưa vào tệp sao lưu).
- Lưu `__omrClearEpoch__` trong `meta` để phát hiện thao tác xóa diễn ra đồng thời giữa các thẻ khi đang tạo phiên.
- Chuyển đổi khóa cũ `__omrActiveScanSession__` vào sổ khi mở ứng dụng và khi xóa dữ liệu lớp.
- Khi xóa dữ liệu lớp: một giao dịch IndexedDB duy nhất xóa ảnh phiếu và danh sách lớp, nhận khóa cũ vào sổ, đánh dấu mọi dòng cần đóng, tăng `__omrClearEpoch__`; nếu giao dịch lỗi thì giữ nguyên dữ liệu và phiên.
- Đóng các phiên song song (hạn 4 giây mỗi phiên), chỉ gỡ khỏi sổ khi relay trả HTTP `200` hoặc `404` JSON `{"error":"not_found"}`. Tự thử lại khi mở app, khi có mạng lại, mỗi 30 giây, và bằng nút "Thử đóng lại".
- Hiển thị banner cảnh báo không tắt được ở mọi mục khi đang đóng hoặc còn phiên chưa đóng được; không báo thành công xanh (gồm cả `LiveView`) khi còn phiên chờ.
- Thao tác "Đóng phiên" / "Xóa phiên" chỉ gỡ đúng dòng của mình và chỉ xóa `__omrActiveScanSession__` nếu khớp `sessionId`.
- Bỏ qua / dọn dòng sổ cũ hơn 25 giờ (relay giữ phiên 24 giờ).
- Thêm test `/close` lặp lại và phiên lạ trong `apps/relay/test/relay.test.ts` (không đổi mã nguồn relay).

## Capabilities

### Modified Capabilities
- `stored-data`: bổ sung sổ phiên `__omrScanSession__/<sessionId>` và `__omrClearEpoch__` trong store `meta` của `vietexam-teacher-db` (giữ `DB_VERSION` 4).
- `answer-sheet-omr`: thêm yêu cầu đóng mọi phiên nhận ảnh khi xóa dữ liệu lớp, cảnh báo không tắt được và cơ chế thử lại.

## Impact
- `apps/web/src/teacher/storage.ts`
- `apps/web/src/teacher/live/relayTeacherClient.ts`
- `apps/web/src/teacher/omr/usePhoneScanSession.ts`
- `apps/web/src/teacher/TeacherApp.ts`
- `apps/web/src/teacher/live/LiveView.ts`
- `apps/web/e2e/clear-scan-sessions.spec.ts`, `apps/web/e2e/phone-scan-r13.spec.ts`
- `apps/relay/test/relay.test.ts`
