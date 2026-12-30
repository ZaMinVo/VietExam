## MODIFIED Requirements

### Requirement: Tệp sao lưu
Tệp `.vietexam` SHALL là gzip của JSON `format:"vietexam-backup"`, không chứa khoá phiên hay token; `version` là 2 khi có đề phiếu giấy, ngược lại là 1.

#### Scenario: Các trường trong tệp
- **WHEN** tạo tệp sao lưu
- **THEN** tệp gồm `created_at, banks, questions, exams, media{tên: base64}, meta[{bank_id,name,value}]` (`name` là `lastImport|duplicateDecisions|mixConfig|paperExams`; `paperExams` chỉ có ở `version` 2), `warnings, sessions, attempts`. `sessions` (đã bỏ `teacher_token, key_string, join_link`) và `attempts` chỉ có khi `includeResults` (mặc định false); kết quả trong đề phiếu giấy cũng vậy. Không gồm dữ liệu quét phiếu (`omr*`).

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
- `restoreBackup(backup: Backup, mode: "merge"|"replace"): Promise<{skippedPaperExams: string[], skippedPaperResults?: {title, count}[]}>` — `backup` là `(await readBackup(file)).backup`; cần IndexedDB.

- **WHEN** người viết test gọi theo chữ ký này
- **THEN** nhận đúng kiểu kết quả đã nêu

### Requirement: Đọc và khôi phục
Khôi phục SHALL kiểm cả tệp trước, ghi nguyên tử, và không bao giờ xoá phiên, bài đang có trên máy.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

`readBackup` không ghi gì, trả `{backup, summary}` với `summary = {createdAt, banks, questions, exams, paperExams, sessions, attempts}` (các số đếm); `bank_id` phải có trong `banks`, tên media đúng mẫu, base64 giải được, `version` là 1 hoặc 2, `paperExams` chỉ ở tệp `version` 2; trường thừa được bỏ qua lỗi. `merge` chỉ thêm cái thiếu. `replace` xoá ngân hàng (trừ kho còn đề phiếu giấy, theo `paper-exam-grading`), câu, đề, media, cảnh báo và ba loại `meta`, bảo đảm có `default`. Phiên khôi phục có `teacher_token/key_string/join_link` rỗng, `status:"closed"`, `expires_at` = lúc khôi phục, `restored:true`.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Gộp
- **WHEN** `merge` tệp có câu trùng id
- **THEN** bản trên máy giữ nguyên

#### Scenario: Thay
- **WHEN** `replace`
- **THEN** ngân hàng cũ mất, phiên trên máy còn

#### Scenario: Tệp hỏng
- **WHEN** không phải gzip, sai `format` hoặc `version:3`
- **THEN** "Tệp sao lưu bị hỏng hoặc không phải của VietExam.", không ghi gì
