# Tasks

- [x] Người kiểm thử: viết test khôi phục đỏ trước, gồm đi trọn vòng (tạo, sao lưu, mở máy trống, khôi phục, so từng phiếu), tệp cũ, tệp hỏng, trùng phiếu, đề khác nội dung và hai thẻ.
- [x] Thêm hàm kiểm và làm sạch `class_data` trong `backup.ts`.
- [x] Ghi `class_data` khi chọn kèm kết quả.
- [x] Khôi phục `class_data` trong cùng giao dịch, theo quy tắc trong design.
- [x] Đổi thứ tự hàng đợi, bộ nhớ đệm và mốc trong `TeacherApp.ts`.
- [x] Đặt cảnh báo tên học sinh, không mã hóa ngay cạnh nút xuất tệp.
- [ ] Ghi vào ghi chú phát hành (`docs/releases/`) và hướng dẫn giáo viên: app 0.2.0 mở tệp mới sẽ bỏ phiếu và danh sách lớp mà không báo.
  - Đã ghi ở `docs/releases/chua-phat-hanh.md`. Còn lại: `docs/huong-dan-giao-vien.md` chưa có, PR 5 đưa mục này vào.
- [x] Cập nhật chữ, phần xem trước và lời nhắc riêng tư trong `BackupModal.ts`.
- [x] Đo dung lượng và thời gian với 500 phiếu giả; ghi số vào PR.
- [x] Kiểm một tệp tạo bằng bản 0.2.0 khôi phục được.
- [x] Chạy `npm run typecheck`, `npm run lint`, `npm test`, `npm run test:e2e`, `npm run spec:validate`.
