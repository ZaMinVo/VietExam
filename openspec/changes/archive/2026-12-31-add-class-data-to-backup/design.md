# Thiết kế: dữ liệu lớp trong tệp sao lưu

## Định dạng

Thêm một trường tùy chọn ở gốc tệp, chỉ có khi `includeResults` và có dữ liệu:

```
class_data: [{ bank_id, scans?: ScannedItem[], roster?: string, exam_id?: string }]
```

Không đưa vào `meta`, vì bản 0.2.0 từ chối cả tệp khi gặp tên `meta` lạ (`backup.ts`, `backupCheck`). Trường lạ ở gốc thì được bỏ qua.

| Chọn | Được | Mất |
|---|---|---|
| Giữ `version: 1` (đề xuất) | Test hiện có giữ nguyên; 0.2.0 vẫn khôi phục được kho và đề | 0.2.0 bỏ phần dữ liệu lớp mà không báo |
| Lên `version: 2` | 0.2.0 báo tệp không dùng được | Phải sửa `tests/scenario/stored-data-pure.test.ts:76`; 0.2.0 không cứu được cả kho |

PR #97 cũng muốn dùng `version: 2` cho đề phiếu giấy. Khi #97 được làm tiếp, nó phải giữ `class_data` và sửa phần spec đang ghi "Không gồm dữ liệu quét phiếu".

## Đọc tệp

Tệp là đầu vào không tin cậy, nên kiểm toàn bộ trước khi ghi:

- `bank_id` có trong `banks` và không lặp trong `class_data`.
- Mỗi phiếu đúng kiểu `ScannedItem` và `ScannedSheet`; `id` không lặp trong cùng kho.
- `thumbnailUrl` rỗng hoặc bắt đầu bằng `data:image/jpeg;base64,` và phần sau là base64 hợp lệ.
- Trường lạ trong phiếu bị bỏ, không ghi vào máy.

`summary` chỉ có `scans` và `rosters` khi tệp có `class_data`. Test hiện có so `summary` của tệp cũ bằng `toEqual`.

## Khôi phục

Hai chế độ xử lý dữ liệu lớp như nhau, vì quy tắc hiện có là không xóa kết quả đang có trên máy:

- Phiếu: thêm phiếu chưa có; trùng `id` hoặc `phoneKey` thì giữ bản trên máy.
- Danh sách lớp: chỉ ghi khi danh sách của kho đó trên máy đang trống.
- Đề đang chọn: chỉ ghi khi máy chưa chọn và đề đó tồn tại sau khôi phục.
- Đề trên máy cùng mã nhưng khác nội dung đề trong tệp: phiếu của đề đó thành `needs_review`, `needsManualReconfirm: true`, `manualConfirmed: false`, bỏ `examId`. Đây là trạng thái app đang dùng khi đổi đề (`ScanView.ts:865-885`).

`replace` có thể xóa kho mà vẫn để lại phiếu của kho đó, như hiện nay. Không đổi hành vi này trong change; nút "Xóa dữ liệu lớp" vẫn xóa được.

## Lượt ghi đang chạy và thẻ khác

`handleRestored` chờ hàng đợi ghi sau khi `restoreBackup` đã xong (`TeacherApp.ts:398-404`). Lượt ghi dùng bộ nhớ đệm cũ có thể đè phiếu vừa khôi phục. Thứ tự mới:

1. Chặn nhận lượt ghi phiếu mới và chờ hàng đợi ghi xong.
2. Khôi phục trong một giao dịch. Nếu có ghi dữ liệu lớp thì tăng `__omrClearEpoch__` ngay trong giao dịch đó.
3. Thẻ này nhận mốc mới, bỏ bộ nhớ đệm, đọc lại rồi mới nhận lượt ghi tiếp.

Thẻ khác giữ mốc cũ sẽ bị từ chối ghi, nạp lại dữ liệu và báo cho giáo viên. Câu báo hiện nói "đã được xóa ở thẻ khác", phải đổi thành câu đúng cho cả hai trường hợp. Nếu bước 2 lỗi thì bộ nhớ đệm và mốc giữ nguyên, hàng đợi chạy tiếp.

Không tăng mốc khi tệp không có dữ liệu lớp. Phiên quét điện thoại đang mở không bị đóng; phiên đang tạo dở đúng lúc khôi phục có thể bị đánh dấu cần đóng và giáo viên phải tạo lại.

## Dung lượng

Giữ giới hạn 200 MB trước và sau nén. Vượt thì báo lỗi, không cắt bớt. Chưa đo dung lượng với lớp thật; phải đo bằng ảnh giả trước khi merge.

## Quay lui

Revert PR. Không đổi phiên bản IndexedDB. Tệp tạo bằng bản mới vẫn mở được ở bản cũ nhưng thiếu dữ liệu lớp.
