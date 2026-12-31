## MODIFIED Requirements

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
- `meta`: `<bank>/lastImport` `{fileName, importedAt, questionCount, warningCount, rejected, mode?, addedCount?}`, `<bank>/duplicateDecisions`, `<bank>/mixConfig`, `<bank>/omrScans`, `<bank>/omrRoster`, `<bank>/omrExamId`, `__omrActiveScanSession__` (khóa kiểu cũ, được nhận vào sổ khi mở ứng dụng và khi xóa dữ liệu lớp; bị bỏ khi hết hạn), `__omrScanSession__/<sessionId>` (`{sessionId, relayBase, teacherToken, endsAt?, createdAt, closeRequested}`; không chứa khóa giải mã hay liên kết; không đưa vào sao lưu; tự bỏ khi quá 25 giờ), `__omrClearEpoch__` (số nguyên tăng trong giao dịch xóa dữ liệu lớp).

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
