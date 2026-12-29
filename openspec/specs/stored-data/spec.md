# stored-data Specification

## Purpose

Đặc tả nền cho hành vi hiện tại của IndexedDB, tệp sao lưu, SQLite.

## Requirements

### Requirement: Cơ sở dữ liệu giáo viên
Ứng dụng SHALL dùng IndexedDB `vietexam-teacher-db` phiên bản 4.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Dữ liệu đã lưu trên máy người dùng và relay mà bản mới phải đọc được. Cách gọi: ứng dụng web (IndexedDB), tệp `.vietexam`, tệp SQLite của relay. Đường import và chữ ký ở các scenario "Gọi ...". Khi chạy trong bản desktop, IndexedDB thuộc origin `app://vietexam`.

| Store | Khoá | Chỉ mục |
|---|---|---|
| `banks` | `id` | |
| `bank_questions` | `[bank_id,id]` | `by-bank`; `by-bank-chapter-level` `[bank_id,chapter,level]` |
| `exams` | `id` | `by-bank` |
| `questions` (cũ v3, giữ làm đường lui) | `id` | `by-topic` |
| `warnings` | `id` = `bankId:tệp:locator:code:idx` | |
| `meta` `{key,value}` | `key` | |
| `media` | tên part → `Uint8Array` | |
| `sessions` | `session_id` | |
| `attempts` | `[session_id,attempt_id]` | `by-session` |

- `Bank = {id, subject, grade, school_year, name:"môn khối · năm", created_at, archived}`; môn, khối, năm 1–40 ký tự sau trim.
- `StoredExam = {id, bank_id, title, blueprint?, mix_config, variants, answer_key?, created_at}`.
- `StoredLiveSession = {session_id, teacher_token, key_string, relay_base, join_link, title, variant_code, ends_at, expires_at, created_at, status, revealed, question_count, question_order?, reveal_payload, cursor, bank_id?, exam_id?, restored?}`.
- `StoredLiveAttempt = {session_id, attempt_id, student_code, seq, submitted, answered_count, total_count, events}`.
- `meta`: `<bank>/lastImport` `{fileName, importedAt, questionCount, warningCount, rejected, mode?, addedCount?}`, `<bank>/duplicateDecisions`, `<bank>/mixConfig`, `<bank>/omrScans`, `<bank>/omrRoster`, `<bank>/omrExamId`, `__omrActiveScanSession__` (bị bỏ khi hết hạn).

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Máy mới
- **WHEN** mở lần đầu
- **THEN** đủ store, có ngân hàng `default` "Kho chung"

#### Scenario: Xoá ngân hàng mặc định
- **WHEN** xoá `default`
- **THEN** lỗi "Không thể xóa Kho chung."

#### Scenario: Tên quá dài
- **WHEN** môn 41 ký tự
- **THEN** lỗi "Môn, lớp và năm học phải có từ 1 đến 40 ký tự."

#### Scenario: Gọi cơ sở dữ liệu giáo viên
- **GIVEN** chữ ký công khai sau

Các module web không có tên gói: import bằng đường dẫn tương đối. Chúng dùng `indexedDB` toàn cục nên phải chạy **trong trình duyệt** (Playwright, đóng gói bằng Vite như `apps/web/e2e/bank-storage.entry.ts`); repo không có IndexedDB giả cho Vitest.

`apps/web/src/teacher/storage.ts` (mọi hàm đều async): `getDb()`, `DEFAULT_BANK_ID`, `listBanks()`, `createBank({subject, grade, school_year}): Bank`, `updateBank(bankId, changes)`, `deleteBank(bankId)`, `saveQuestions(questions, bankId?)`, `loadAllQuestions(bankId?)`, `saveExam(exam: StoredExam)`, `loadExams(bankId?)`, `saveLiveSession(session)`, `loadLiveSessions()`, `savePulledAttemptsAndCursor(sessionId, attempts, cursor)`, `loadAttemptsForSession(sessionId)`, `loadAllMedia()`, `mergeMedia(media)`.
`bankId` bỏ trống là `default`. Nâng cấp v3 chạy khi gọi `getDb()` lần đầu trên DB phiên bản 3 (store v3: `questions` keyPath `id` + index `by-topic`; `warnings` `id`; `meta` `key`; `media`; `sessions` `session_id`; `attempts` `[session_id, attempt_id]` + index `by-session`).

- **WHEN** người viết test gọi theo chữ ký này
- **THEN** nhận đúng kiểu kết quả đã nêu

### Requirement: Nâng cấp từ v3
Nâng cấp v3→v4 SHALL chuyển dữ liệu vào ngân hàng `default` mà không mất, hoặc giữ nguyên v3 khi lỗi.

Câu chép sang `bank_questions` với `bank_id:"default"`; cảnh báo thêm `bank_id`; `meta` `duplicateDecisions|lastImport|mixConfig` chép sang `default/<tên>`; có `sessions` thì tạo đề "Đề cũ" (`variants:[]`, `mix_config` cũ hoặc `{variant_count:1,seed:"",question_ids:tất cả,locked_tail:[],shuffle_options:true,balance_topics:false}`) và gắn `bank_id`, `exam_id`. Chạy lại không đổi.

#### Scenario: Có dữ liệu cũ
- **WHEN** mở DB v3 có câu và phiên
- **THEN** số câu giữ nguyên, phiên thuộc "Đề cũ"

#### Scenario: DB v3 rỗng
- **WHEN** không có câu
- **THEN** nâng cấp thành công

#### Scenario: Lỗi giữa chừng
- **WHEN** một bước ghi thất bại
- **THEN** DB vẫn là v3

### Requirement: Tệp sao lưu
Tệp `.vietexam` SHALL là gzip của JSON `format:"vietexam-backup", version:1`, không chứa khoá phiên hay token.

Trường: `created_at, banks, questions, exams, media{tên: base64}, meta[{bank_id,name,value}]` (`name` là `lastImport|duplicateDecisions|mixConfig`), `warnings, sessions, attempts`. `sessions` (đã bỏ `teacher_token, key_string, join_link`) và `attempts` chỉ có khi `includeResults` (mặc định false). Không gồm dữ liệu quét phiếu (`omr*`).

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
Khôi phục SHALL kiểm cả tệp trước, ghi nguyên tử, và không bao giờ xoá phiên, bài đang có trên máy.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

`readBackup` không ghi gì, trả `{backup, summary}` với `summary = {createdAt, banks, questions, exams, sessions, attempts}` (các số đếm); `bank_id` phải có trong `banks`, tên media đúng mẫu, base64 giải được, `version` đúng 1; trường thừa được bỏ qua lỗi. `merge` chỉ thêm cái thiếu. `replace` xoá ngân hàng, câu, đề, media, cảnh báo và ba loại `meta`, bảo đảm có `default`. Phiên khôi phục có `teacher_token/key_string/join_link` rỗng, `status:"closed"`, `expires_at` = lúc khôi phục, `restored:true`.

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

### Requirement: Dữ liệu học sinh và máy quét
Trình duyệt học sinh và máy quét SHALL giữ bài trên máy cho tới khi gửi được.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

- `vietexam-student-db` v1: `attempts`, `exams`, `reveals` khoá `session_id`; bản ghi bài `{session_id, attempt_id, student_code, variant_code, current_seq, last_acked_seq, submitted, events, pending_seq|null, pending_ciphertext|null, session_closed, last_error|null, updated_at}`.
- `vietexam-scanner-db` v1: store `queue` khoá `attempt_id`, chỉ mục `by-session`; `{attempt_id, session_id, seq, ciphertext, fileName, capturedAt, byteLength, status: pending|sent|failed|closed, attempts, lastError?}`; `ciphertext` bị xoá sau khi gửi.
- Khoá ở `sessionStorage` (`vietexam-key:<id>`, `vietexam-scan-key:<id>`); `#k=` bị gỡ khỏi URL.
- Giáo viên: phiên tạo từ 180 ngày trở lên được gắn cờ. Học sinh: bài bị xoá khi đã 7 ngày kể từ `updated_at`; ngoại lệ là bài còn chờ gửi, phiên chưa đóng và mới cập nhật dưới 24 giờ (đủ cả ba).

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Tải lại trang khi đang làm
- **WHEN** mở lại
- **THEN** câu đã chọn còn nguyên

#### Scenario: Bài cũ quá 7 ngày
- **WHEN** đã gửi xong và quá 7 ngày
- **THEN** bị xoá

#### Scenario: Gửi thất bại
- **WHEN** mất mạng khi nộp
- **THEN** bản chờ gửi còn lại để gửi lại

#### Scenario: Gọi dọn dữ liệu (retention)
- **GIVEN** chữ ký công khai sau

Hàm thuần, chạy được trong Node:

| Từ `apps/web/src/student/retention.ts` | Kết quả |
|---|---|
| `STUDENT_RETENTION_DAYS`, `STUDENT_PENDING_GRACE_HOURS` | 7, 24 |
| `shouldDeleteStudentAttempt(record, nowMs?): boolean` | đủ 7 ngày từ `updated_at` và không thuộc ngoại lệ |
| `shouldPreserveOtherSession(record, nowMs?): boolean` | `pending_seq !== null`, `session_closed` false, cập nhật dưới 24 giờ |
| `planExpiredStudentCleanup({attempts, examKeys: string[], revealKeys: string[], nowMs?, keepSessionId?})` | `{deleteAttemptIds, deleteExamKeys, deleteRevealKeys, deletedIds}`; khoá `exams`/`reveals` mồ côi bị xoá, trừ `keepSessionId` |

| Từ `apps/web/src/teacher/retention.ts` | Kết quả |
|---|---|
| `TEACHER_RETENTION_DAYS` | 180 |
| `findOldTeacherSessions(sessions, nowMs?)` | các phiên có `created_at` cách đây ≥ 180 ngày |
| `isSessionUnexpired({expires_at}, nowMs?): boolean` | `expires_at > now`; không đọc được ngày → `true` |

`nowMs` là epoch ms, mặc định `Date.now()`.

- **WHEN** người viết test gọi theo chữ ký này
- **THEN** nhận đúng kiểu kết quả đã nêu

#### Scenario: Gọi kho học sinh và máy quét
- **GIVEN** chữ ký công khai sau

Cần IndexedDB (trình duyệt), mọi hàm async.
- `apps/web/src/student/storage.ts`: `saveAttempt(record)`, `loadAttempt(sessionId)`, `saveCachedExam(sessionId, exam)`, `loadCachedExam(sessionId)`, `saveCachedReveal(sessionId, reveal)`, `loadCachedReveal(sessionId)`, `clearSessionData(sessionId)`, `clearExpiredStudentSessions(nowMs?, keepSessionId?): string[]`, `clearOtherSessions(keepSessionId, nowMs?)`, `clearAllStudentData()`.
- `apps/web/src/scanner/storage.ts`: `saveQueueItem(item)`, `loadQueueForSession(sessionId)` (mới nhất trước theo `capturedAt`), `deleteQueueItem(attempt_id)`.

Cần giao diện thật (GUI): tải lại trang khi đang làm, gửi thất bại khi mất mạng, khoá trong `sessionStorage`, gỡ `#k=`, xoá `ciphertext` sau khi gửi.

- **WHEN** người viết test gọi theo chữ ký này
- **THEN** nhận đúng kiểu kết quả đã nêu

### Requirement: Cơ sở dữ liệu relay
Relay mới SHALL mở được tệp SQLite hiện tại, gồm cả tệp cũ chưa có cột `kind`.

```sql
sessions(id TEXT PRIMARY KEY, teacher_hash TEXT NOT NULL, exam TEXT NOT NULL, reveal TEXT,
  ends_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, closed INTEGER NOT NULL DEFAULT 0,
  rev INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL DEFAULT 'quiz')
attempts(session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, attempt_id TEXT NOT NULL,
  seq INTEGER NOT NULL, submitted INTEGER NOT NULL, ciphertext TEXT NOT NULL, rev INTEGER NOT NULL,
  PRIMARY KEY (session_id, attempt_id))
seen(session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, attempt_id TEXT NOT NULL,
  seq INTEGER NOT NULL, submitted INTEGER NOT NULL, PRIMARY KEY (session_id, attempt_id))
```

#### Scenario: Khởi động lại
- **WHEN** tắt rồi mở relay
- **THEN** phiên và bài còn

#### Scenario: DB cũ
- **WHEN** bảng `sessions` thiếu `kind`
- **THEN** thêm cột, phiên cũ là `quiz`

#### Scenario: Xoá phiên
- **WHEN** xoá một phiên
- **THEN** `attempts`, `seen` của nó cũng mất
