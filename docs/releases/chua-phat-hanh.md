# Ghi chú cho bản phát hành tiếp theo (sau 0.2.0)

Chưa phát hành, chưa đặt số phiên bản.

## Sao lưu gồm cả dữ liệu lớp

- Khi chọn **Kèm kết quả bài làm của học sinh**, tệp `.vietexam` nay có thêm phiếu giấy đã quét (ảnh thu nhỏ, không có ảnh gốc), danh sách lớp và đề đang chọn để chấm của từng kho.
- Tệp này **có dữ liệu học sinh và không được mã hóa**. Ai có tệp đều đọc được.
- Khôi phục chỉ thêm phần máy chưa có, không ghi đè hay xóa phiếu và danh sách lớp đang có. Phiếu của đề mà trên máy khác đáp án phải được xác nhận lại.

## Lưu ý tương thích với 0.2.0

**App 0.2.0 mở tệp sao lưu của bản mới sẽ bỏ phiếu đã quét và danh sách lớp mà không báo gì.** Kho, câu hỏi và đề vẫn khôi phục. Muốn chuyển cả dữ liệu lớp thì cập nhật app ở máy nhận trước khi khôi phục.

Tệp sao lưu tạo bằng 0.2.0 vẫn mở được ở bản mới.

## Việc còn phải đưa vào hướng dẫn giáo viên

- Đưa đoạn "Lưu ý tương thích với 0.2.0" ở trên vào phần sao lưu của `docs/huong-dan-giao-vien.md`.
- Nhắc giữ kín tệp sao lưu có kèm kết quả.
