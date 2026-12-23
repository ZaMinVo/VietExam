# ADR 0002 — Schema dùng chung và hợp đồng API

Trạng thái: **Đề xuất, chờ ZaMin duyệt (Cổng 1)** · 23/12/2026 · Ada
Đây là hợp đồng Lin và Pixel cùng dựa vào. Đổi file này cần Ada đồng ý và cập nhật cả hai phía trong cùng một PR.

## 1. Schema (TypeScript, đặt tại `packages/core/src/schema.ts`)

```ts
type QuestionId = string;   // ổn định: hash nội dung lúc nhập + số thứ tự, không đổi khi sửa chủ đề
type OptionId = string;     // "A".."F" theo thứ tự gốc trong kho đề

interface RichBlock { kind: "text" | "ooxml"; text: string; ooxml?: string; media?: string[] }

interface Question {
  id: QuestionId;
  type: "single" | "true_false" | "short";      // MVP: chỉ "single"
  stem: RichBlock[];
  options: { id: OptionId; content: RichBlock[] }[];   // 2–6 phương án
  correct: OptionId[];                           // MVP: đúng 1 phần tử
  keep_option_order: boolean;                    // true: không đảo (ngày tháng, "Tất cả đều đúng")
  topic: string; tags: string[];
  source: { file: string; locator: string };     // "row 12" hoặc "para 87"
  simhash: string;                               // 16 ký tự hex
  low_confidence_hash: boolean;
  has_media: boolean;
}

interface ParseWarning { code: "BAD_ROW" | "MISSING_ANSWER" | "UNSUPPORTED_TYPE" | "UNREADABLE_MEDIA"
  | "FILE_TOO_LARGE" | "ZIP_BOMB" | "UNKNOWN_FORMAT"; locator: string; message: string }

interface DuplicatePair { a: QuestionId; b: QuestionId; method: "simhash"; distance: number;
  low_confidence: boolean; decision: "pending" | "keep_both" | "drop_a" | "drop_b" }

interface SearchHit { question_id: QuestionId; score: number; matched_terms: string[] }

interface MixConfig { variant_count: number; seed: string; question_ids: QuestionId[];
  locked_tail: QuestionId[];      // giữ ở cuối đề, theo đúng thứ tự này
  shuffle_options: boolean; balance_topics: boolean }

interface ExamVariant { variant_code: string; seed: string;
  items: { position: number; question_id: QuestionId; option_order: OptionId[] }[] }

interface AnswerKey { exam_id: string; variants: Record<string, OptionId[]> }  // đáp án theo vị trí trong mã đề

interface AttemptEvent {
  attempt_id: string;            // UUID v4 sinh trên máy học sinh
  session_id: string; student_code: string; variant_code: string;
  question_id: QuestionId; position: number;
  selected: OptionId | null;     // theo id gốc, không theo nhãn hiển thị
  time_spent_ms: number | null;  // null với bài giấy
  answered_at: string;           // ISO, giờ máy học sinh
}

interface AttemptSnapshot { attempt_id: string; seq: number; submitted: boolean; events: AttemptEvent[] }
```

Báo cáo phân tích (`AnalysisReport`) có `items[]`, `attempts[]`, `warnings[]`. Mọi chỉ số đều có dạng
`{ value: number | null; reason_if_null?: "INSUFFICIENT_N" | "ZERO_VARIANCE" | "NO_TIMING" }` — **không bao giờ trả `NaN`**.

## 2. API của lõi (gọi trực tiếp trong trình duyệt, không qua mạng)

| Hàm | Vào | Ra |
| --- | --- | --- |
| `importCsv(bytes, name)` | `Uint8Array` ≤ 10 MB | `{ questions, warnings }` |
| `importDocx(bytes, name)` | `Uint8Array` ≤ 10 MB, giải nén ≤ 50 MB, ≤ 2.000 mục | `{ questions, warnings }` |
| `findDuplicates(questions, { maxHamming=3 })` | | `DuplicatePair[]`, sắp theo `(distance, a, b)` |
| `buildIndex(questions)` / `search(index, query, { topic? })` | | `SearchHit[]`, hòa điểm xếp theo `question_id` |
| `mixExam(bank, MixConfig)` | | `{ variants: ExamVariant[], answerKey }`, tất định theo `seed` |
| `exportExam(variant, bank, "docx" \| "csv")` | | `Uint8Array`; CSV chặn formula injection (`=`,`+`,`-`,`@`, tab, CR) |
| `importPaperAnswers(bytes, answerKey)` | CSV bài giấy | `{ events: AttemptEvent[], warnings }` |
| `analyze(events, answerKey, bank, opts)` | | `AnalysisReport` |
| `exportReport(report, "csv" \| "html")` | | `Uint8Array` (PDF = in HTML) |

## 3. API relay (HTTP JSON, tiền tố `/v1`)

Mọi thân `*_ciphertext` là `base64(iv || AES-GCM(ciphertext))` với khóa nằm trong `#k=` của link QR.

| Phương thức | Đường dẫn | Ai gọi | Vào → Ra |
| --- | --- | --- | --- |
| POST | `/sessions` | giáo viên | `{ exam_ciphertext, ends_at }` → `{ session_id, teacher_token, join_url_base, expires_at }` |
| GET | `/sessions/:id` | học sinh | → `{ status: "open"\|"closed", exam_ciphertext, reveal_ciphertext\|null }` |
| PUT | `/sessions/:id/attempts/:attempt_id` | học sinh | `{ seq, submitted, ciphertext }` (≤ 64 KB) → `200 { stored_seq }`. **Idempotent**: giữ bản `seq` lớn nhất; gửi lại cùng `seq` không tạo bản ghi mới. Phiên đã đóng → `409` |
| GET | `/sessions/:id/live` | giáo viên (SSE) | luồng `{ joined, submitted }` |
| GET | `/sessions/:id/attempts?after=cursor` | giáo viên | → `{ items: [{ attempt_id, seq, submitted, ciphertext }], cursor }` |
| POST | `/sessions/:id/ack` | giáo viên | `{ attempt_ids: [{ attempt_id, seq }] }` → xóa bản đã nộp có `seq` ≤ seq đã ack |
| POST | `/sessions/:id/reveal` | giáo viên | `{ reveal_ciphertext }` → học sinh thấy đáp án ở lần GET sau |
| POST | `/sessions/:id/close` · DELETE `/sessions/:id` | giáo viên | đóng nhận bài · xóa ngay toàn phiên |

Giáo viên xác thực bằng `Authorization: Bearer <teacher_token>`. Giới hạn tần suất theo IP và theo phiên. Relay không ghi log thân request. Phiên hết hạn sau 24 giờ thì xóa cứng.

## 4. Quy tắc phân tích (mặc định, Rigel chỉnh sau khi đo)

- Dưới **20** học sinh có trả lời một câu → chỉ hiện số đếm, không gắn cờ (`INSUFFICIENT_N`).
- Độ khó `p` kèm khoảng tin cậy Wilson 95%. Chỉ coi là tạm ổn định khi có ≥ 8 lượt đúng và ≥ 8 lượt sai. Không xếp hạng hai câu có khoảng chồng nhau.
- Cờ câu nghi lỗi, mỗi cờ có lý do bằng lời: `p < 1,25/k` (k = số phương án; bằng 0,25 khi k = 5, 0,3125 khi k = 4) · `r_pb` hiệu chỉnh (item-rest) < 0 · một phương án sai được chọn nhiều hơn đáp án.
- Cờ bài làm "cần xem lại": H^T thấp (cần ≥ 20 học sinh và ≥ 10 câu) hoặc ≥ 30% câu có thời gian < 10% thời gian trung bình của câu đó. Không dùng chữ "gian lận".
- Cột phương sai 0 → bỏ qua kèm cảnh báo `ZERO_VARIANCE`.
