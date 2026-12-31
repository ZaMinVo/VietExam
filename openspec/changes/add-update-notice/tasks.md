# Tasks

- [x] Người kiểm thử: viết test hàm thuần (so phiên bản, bỏ bản nháp và tag lạ, chọn đúng hệ điều hành, hạn 24 giờ, phản hồi hỏng) và test Electron với phản hồi giả.
- [x] Viết `apps/desktop/src/updateCheck.ts`.
- [x] Nối vào `main.ts`: tự kiểm sau khi mở cửa sổ, menu "Trợ giúp", hộp thoại.
- [x] Cập nhật `apps/web/public/privacy.html`; không điền email liên hệ.
- [ ] Đóng gói tại máy với phiên bản giả thấp hơn 0.2.0 và kiểm hộp thoại mở đúng trang; không commit phiên bản giả. (Đã đóng gói macOS `0.1.0` và xác nhận tự kiểm ghi `update-check.json`; chưa tự bấm kiểm hộp thoại gốc/mở trình duyệt vì `osascript` không có quyền Accessibility và lượt này không có điều khiển màn hình.)
- [x] Chạy `npm run typecheck`, `npm run lint`, `npm test`, `npm run spec:validate` và e2e của `apps/desktop`.

## Vì sao change còn mở (31/12/2026)

Hộp thoại gốc và việc mở trình duyệt chưa được bấm kiểm trên máy thật.
