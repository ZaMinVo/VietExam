## MODIFIED Requirements

### Requirement: Tệp sao lưu
Tệp `.vietexam` SHALL là gzip của JSON `format:"vietexam-backup", version:1`, không chứa khoá phiên hay token.

Trường: `created_at, banks, questions, exams, media{tên: base64}, meta[{bank_id,name,value}]` (`name` là `lastImport|duplicateDecisions|mixConfig`), `warnings, sessions, attempts`. `sessions` (đã bỏ `teacher_token, key_string, join_link`) và `attempts` chỉ có khi `includeResults` (mặc định false). Dữ liệu lớp theo "Dữ liệu lớp trong tệp sao lưu".

#### Scenario: Không kèm kết quả
- **WHEN** `createBackup()`
- **THEN** không có phiên và bài

#### Scenario: Kèm kết quả
- **WHEN** `includeResults:true`
- **THEN** có phiên nhưng không trường bí mật nào

#### Scenario: Quá lớn
- **WHEN** dữ liệu vượt 200 MB trước hoặc sau nén
- **THEN** `BackupError` "Dữ liệu vượt quá 200 MB, không sao lưu hoặc khôi phục được."

#### Scenario: Gọi sao lưu và khôi phục
- **GIVEN** chữ ký công khai sau

Từ `apps/web/src/teacher/backup.ts`:
- `BACKUP_FILE_EXTENSION = ".vietexam"`, `MAX_BACKUP_BYTES = 209715200`, `class BackupError extends Error` (`name` "BackupError").
- `createBackup(options?: {includeResults?: boolean}): Promise<Blob>` — cần IndexedDB.
- `readBackup(file: Blob): Promise<{backup: Backup, summary}>` — không cần IndexedDB, chạy được trong Node (dựng tệp bằng gzip JSON).
- `restoreBackup(backup: Backup, mode: "merge"|"replace"): Promise<void>` — `backup` là `(await readBackup(file)).backup`; cần IndexedDB.

- **WHEN** người viết test gọi theo chữ ký này
- **THEN** nhận đúng kiểu kết quả đã nêu

### Requirement: Đọc và khôi phục
Khôi phục SHALL kiểm cả tệp trước, ghi nguyên tử, và không bao giờ xoá phiên, bài, phiếu đã quét hay danh sách lớp đang có trên máy.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

`readBackup` không ghi gì, trả `{backup, summary}` với `summary = {createdAt, banks, questions, exams, sessions, attempts}` (các số đếm), thêm `scans` và `rosters` chỉ khi tệp có `class_data`; `bank_id` phải có trong `banks`, tên media đúng mẫu, base64 giải được, `version` đúng 1; trường thừa được bỏ qua lỗi. `merge` chỉ thêm cái thiếu. `replace` xoá ngân hàng, câu, đề, media, cảnh báo và ba loại `meta`, bảo đảm có `default`. Phiên khôi phục có `teacher_token/key_string/join_link` rỗng, `status:"closed"`, `expires_at` = lúc khôi phục, `restored:true`.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Gộp
- **WHEN** `merge` tệp có câu trùng id
- **THEN** bản trên máy giữ nguyên

#### Scenario: Thay
- **WHEN** `replace`
- **THEN** ngân hàng cũ mất, phiên trên máy còn

#### Scenario: Tệp hỏng
- **WHEN** không phải gzip, sai `format` hoặc `version:2`
- **THEN** "Tệp sao lưu bị hỏng hoặc không phải của VietExam.", không ghi gì

#### Scenario: Tệp sao lưu cũ
- **WHEN** khôi phục tệp `version:1` không có `class_data`
- **THEN** khôi phục thành công, phiếu và danh sách lớp trên máy giữ nguyên

## ADDED Requirements

### Requirement: Dữ liệu lớp trong tệp sao lưu
Tệp tạo với `includeResults:true` SHALL có trường tuỳ chọn `class_data[{bank_id, scans?, roster?, exam_id?}]` chứa phiếu đã quét kèm ảnh thu nhỏ, danh sách lớp và đề đang chọn để chấm của từng kho.

#### Scenario: Kèm dữ liệu lớp
- **WHEN** `includeResults:true` và một kho có phiếu đã quét cùng danh sách lớp
- **THEN** `class_data` có đủ phiếu, ảnh thu nhỏ, danh sách lớp và đề đang chọn của kho đó

#### Scenario: Chưa có dữ liệu lớp
- **WHEN** `includeResults:true` và không kho nào có phiếu, danh sách lớp hay đề đang chọn
- **THEN** tệp không có trường `class_data`

#### Scenario: Không chọn kèm kết quả
- **WHEN** `createBackup()` và máy có phiếu cùng danh sách lớp
- **THEN** tệp không có `class_data`

#### Scenario: Đang mở phiên quét
- **WHEN** `includeResults:true` trong lúc có phiên quét điện thoại
- **THEN** tệp không chứa khoá, token, sổ phiên quét hay mốc xoá

### Requirement: Khôi phục dữ liệu lớp
Khôi phục tệp có `class_data` SHALL đưa phiếu đã quét, danh sách lớp và đề đang chọn về đúng kho ở cả hai chế độ `merge` và `replace`, và chỉ thêm phần máy chưa có.

#### Scenario: Khôi phục sang máy trống
- **WHEN** khôi phục tệp có phiếu và danh sách lớp vào máy chưa có dữ liệu
- **THEN** từng phiếu, ảnh thu nhỏ, phần giáo viên đã sửa, danh sách lớp và đề đang chọn giống máy cũ

#### Scenario: Khôi phục cùng một tệp hai lần
- **WHEN** khôi phục lại tệp đã khôi phục
- **THEN** số phiếu không tăng

#### Scenario: Phiếu trùng
- **WHEN** tệp có phiếu trùng `id` hoặc `phoneKey` với phiếu trên máy
- **THEN** phiếu trên máy giữ nguyên, các phiếu khác trong tệp được thêm

#### Scenario: Máy đã có danh sách lớp
- **WHEN** kho trên máy đã có danh sách lớp không trống
- **THEN** danh sách trên máy giữ nguyên

#### Scenario: Đề đang chọn không còn
- **WHEN** `exam_id` không trỏ tới đề nào sau khôi phục
- **THEN** app không đặt đề đang chọn cho kho đó, các phần khác vẫn được khôi phục

### Requirement: Phiếu khôi phục có đề không khớp
Khi đề trên máy trùng mã nhưng khác nội dung với đề trong tệp, phiếu khôi phục của đề đó MUST chờ giáo viên xác nhận lại và không được tự chấm.

#### Scenario: Đề khác nội dung
- **WHEN** `merge` tệp có phiếu của đề `E1`, và `E1` trên máy có đáp án khác
- **THEN** phiếu ở trạng thái cần xem lại, không tính vào kết quả cho tới khi giáo viên xác nhận

#### Scenario: Đề giống nhau
- **WHEN** `E1` trên máy giống hệt `E1` trong tệp
- **THEN** trạng thái đã xác nhận của phiếu được giữ

### Requirement: Kiểm dữ liệu lớp trong tệp
`readBackup` SHALL từ chối cả tệp khi `class_data` sai định dạng, trước khi ghi bất kỳ dữ liệu nào.

#### Scenario: Ảnh không hợp lệ
- **WHEN** `thumbnailUrl` không rỗng và không phải ảnh JPEG dạng `data:image/jpeg;base64,`
- **THEN** "Tệp sao lưu bị hỏng hoặc không phải của VietExam.", không ghi gì

#### Scenario: Kho không tồn tại hoặc lặp
- **WHEN** một `bank_id` trong `class_data` không có trong `banks` hoặc xuất hiện hai lần
- **THEN** "Tệp sao lưu bị hỏng hoặc không phải của VietExam.", không ghi gì

#### Scenario: Trường lạ trong phiếu
- **WHEN** một phiếu hợp lệ có thêm trường app không biết
- **THEN** phiếu được khôi phục, trường lạ không được lưu

### Requirement: Khôi phục khi còn lượt ghi phiếu
Dữ liệu lớp vừa khôi phục SHALL không bị lượt ghi cũ của thẻ này hay thẻ khác ghi đè.

#### Scenario: Còn lượt ghi trong hàng đợi
- **WHEN** giáo viên khôi phục khi một phiếu vừa nhận đang chờ ghi
- **THEN** sau khôi phục có cả phiếu đó và các phiếu trong tệp

#### Scenario: Thẻ khác còn dữ liệu cũ
- **WHEN** thẻ A khôi phục phiếu, sau đó thẻ B mở từ trước lưu một thay đổi
- **THEN** phiếu vừa khôi phục vẫn còn, thẻ B nạp lại dữ liệu và báo thay đổi chưa được lưu

#### Scenario: Khôi phục lỗi giữa chừng
- **WHEN** một bước ghi khi khôi phục thất bại
- **THEN** dữ liệu trên máy như trước khi khôi phục, và thẻ này vẫn lưu được phiếu mới

### Requirement: Báo trước dữ liệu học sinh trong tệp
Màn hình sao lưu SHALL nói rõ khi nào tệp chứa dữ liệu học sinh.

#### Scenario: Chọn kèm kết quả
- **WHEN** giáo viên bật "Kèm kết quả bài làm của học sinh"
- **THEN** màn hình nêu tệp gồm bài làm, phiếu đã quét và danh sách lớp, không được mã hóa, và cần giữ kín
- **AND** cảnh báo nằm ngay cạnh nút xuất tệp và còn hiển thị khi giáo viên bấm xuất

#### Scenario: Xem trước khi khôi phục
- **WHEN** chọn tệp có `class_data`
- **THEN** phần xem trước ghi số phiếu và số danh sách lớp
