# Thêm phiếu đã quét và danh sách lớp vào tệp sao lưu

Trạng thái: chờ ZaMin duyệt.

## Why

Giáo viên đổi máy sẽ mất kết quả phiếu giấy đã quét và danh sách lớp: `createBackup` chỉ lấy ba loại `meta`, bỏ `omrScans`, `omrRoster`, `omrExamId` (`apps/web/src/teacher/backup.ts:86`). Ảnh trong câu hỏi thì đã có trong tệp (`backup.ts:80-83`).

## What Changes

- Khi giáo viên chọn kèm kết quả, tệp có thêm phiếu đã quét (gồm ảnh thu nhỏ của phiếu), danh sách lớp và đề đang chọn để chấm của từng kho.
- Khôi phục đưa các dữ liệu này về máy, không ghi đè và không xóa phiếu hay danh sách đang có.
- Phiếu có mã đề trỏ tới đề trên máy khác nội dung đề trong tệp phải được giáo viên xác nhận lại, không tự chấm.
- Phần xem trước ghi số phiếu và số lớp; màn hình nhắc rằng tệp không mã hóa.
- Tệp sao lưu cũ vẫn đọc được. `version` giữ là 1.

Không làm:

- Không có ảnh gốc của phiếu: app chỉ lưu ảnh thu nhỏ rộng tối đa 520 px (`apps/web/src/teacher/omr/omrClient.ts:71-79`).
- Không sao lưu khóa phiên thi hay phiên quét đang mở.
- Không mã hóa hay đặt mật khẩu cho tệp.
- Không sao lưu dữ liệu ở máy học sinh hoặc điện thoại quét.
- Không sửa PR #97.

## Capabilities

### Modified Capabilities

- `stored-data`: "Tệp sao lưu" và "Đọc và khôi phục".

## Impact

- Mã: `apps/web/src/teacher/backup.ts`, `storage.ts`, `TeacherApp.ts`, `bank/BackupModal.ts`.
- Dữ liệu học sinh: có. Tệp kèm kết quả chứa thêm danh sách lớp, mã học sinh, câu trả lời và ảnh phiếu, không mã hóa. Mặc định vẫn tắt.
- Chấm điểm: thuật toán không đổi. Phiếu khôi phục có đề không khớp phải xác nhận lại.
- Xuất tệp: `.vietexam` có thêm trường tùy chọn `class_data`; các tệp xuất khác không đổi.
- Trùng tệp với PR #97 đang nháp: bên merge sau phải giải xung đột.
- Thư viện mới: không.
