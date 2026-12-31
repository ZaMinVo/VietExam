# Tasks

- [x] Viết test relay cho `/close` lặp lại và phiên lạ (`apps/relay/test/relay.test.ts`).
- [x] Viết E2E ca 1–9 đỏ trên `main` (`apps/web/e2e/clear-scan-sessions.spec.ts`).
- [x] Viết sổ phiên `__omrScanSession__/<sessionId>`, `__omrClearEpoch__`, chuyển đổi khóa cũ và giao dịch xóa nguyên tử trong `storage.ts`.
- [x] Cập nhật `relayTeacherClient.ts` phân biệt HTTP 200 / 404 JSON `not_found` / lỗi khác.
- [x] Cập nhật `usePhoneScanSession.ts` ghi sổ trước khi hiện QR, đóng song song hạn 4 giây, thử lại khi mở app / có mạng / mỗi 30 giây / bấm nút, và chỉ gỡ đúng dòng của mình khi đóng/xóa phiên.
- [x] Cập nhật `TeacherApp.ts` và `LiveView.ts` hiển thị cảnh báo không tắt được ở mọi mục và không báo thành công xanh khi còn phiên chờ.
- [x] Cập nhật kỳ vọng test `apps/web/e2e/phone-scan-r13.spec.ts` ("r13 #3") theo thiết kế đã duyệt.
- [x] Chạy đủ kiểm tra (`typecheck`, `lint`, `test`, `spec:validate`, `test:e2e`) và kiểm tra CI trên PR.
  - Bằng chứng: PR #108 (commit f207677): CI `check` (typecheck, test, lint, spec:validate), `e2e` và `supabase` đều đạt.
- [x] Chặn thẻ cũ ghi lại phiếu và danh sách lớp đã xóa (`apps/web/e2e/clear-class-data-stale-tab.spec.ts`).
