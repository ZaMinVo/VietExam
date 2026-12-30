# Design: Đóng phiên nhận ảnh khi xóa dữ liệu lớp (`main`)

Đối chiếu từ bản thiết kế `docs/plans/2026-12-30-dong-phien-quet-khi-xoa.md` (viết cho #97) sang `origin/main` (`f152cdc`):

- `main` không có `paper-exam-screens` hay `tests/e2e/paper-exam/playwright.config.ts`; thay vào đó đặt đặc tả ở `answer-sheet-omr` và `stored-data`.
- `TeacherApp.ts` trên `main` gọi `phoneScan.closeLocalOnly()` trước `clearAllOmrClassData()`, nên nếu giao dịch xóa lỗi thì khóa phiên đang mở đã bị mất trước khi báo lỗi.
- `usePhoneScanSession.ts` trên `main` có `closeRemoteInBackground` nuốt lỗi; `relayTeacherClient.ts` chưa phân biệt 404 JSON `{"error":"not_found"}` với 404 HTML.
- Dùng `__omrClearEpoch__` trong `meta` (ngoài `omrEpochRef` trong bộ nhớ) để chống race giữa hai thẻ A/B khi tạo phiên và xóa dữ liệu lớp.
- Khóa phiên để đóng được giữ trên máy cho tới khi relay xác nhận đã đóng, tối đa 25 giờ.
- Khi xóa lớp vẫn dùng `/close` (không đổi mã relay); bản mã chưa kéo về có thể còn trên relay tới 24 giờ.
- Mỗi thẻ nhớ `__omrClearEpoch__` đọc TRƯỚC dữ liệu lớp; `saveOmrScans` / `saveOmrRoster` so mốc này trong chính giao dịch ghi. Lệch thì không ghi, thẻ bỏ bản đang giữ (không tự áp lại thao tác vừa làm, vì có thể là việc chạy dở từ trước lúc xóa). `omrExamId` không thuộc dữ liệu bị xóa nên không chặn. Bài thi online không ghi lại từ bộ nhớ: mọi lượt ghi đều phải qua relay trước, mà phiên đã bị xóa trên relay.
