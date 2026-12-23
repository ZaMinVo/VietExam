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
  options: { id: OptionId; content: RichBlock[] }[];   // schema cho 2–6; importDocx MVP chỉ nhận đúng 4 (khác 4 → OPTION_COUNT)
  correct: OptionId[];                           // MVP: đúng 1 phần tử
  keep_option_order: boolean;                    // true: không đảo (ngày tháng, "Tất cả đều đúng")
  topic: string; tags: string[];
  source: { file: string; locator: string };     // "row 12" hoặc "para 87"
  simhash: string;                               // 16 ký tự hex
  low_confidence_hash: boolean;
  has_media: boolean;
  has_ole_equation: boolean;                     // có MathType/Equation OLE giữ dạng khối mờ
  explanation?: RichBlock[];                     // lời giải (tùy chọn), không ảnh hưởng chấm điểm
}

interface ParseWarning { code: "BAD_ROW" | "MISSING_ANSWER" | "UNSUPPORTED_TYPE" | "UNREADABLE_MEDIA"
  | "FILE_TOO_LARGE" | "ZIP_BOMB" | "UNKNOWN_FORMAT"
  // mã cho .docx (xem docs/research/docx-mau-de.md, mục 3–4):
  | "OPTION_COUNT"             // không đúng 4 phương án A–D
  | "NUMBERING_GAP"            // số câu trùng hoặc nhảy
  | "AUTO_NUMBERING"           // đánh số tự động w:numPr
  | "UNSUPPORTED_SECTION"      // gặp PHẦN II/III, TỰ LUẬN… → dừng nhận câu
  | "UNSUPPORTED_ANSWER_MARK"  // đáp án đánh dấu kiểu khác gạch chân/bảng ĐÁP ÁN (highlight, in đậm, màu…)
  | "ANSWER_TABLE_MISMATCH"    // bảng đáp án có số câu không có trong đề, hoặc mâu thuẫn gạch chân
  | "FLOATING_MEDIA"           // ảnh floating/textbox, không gắn chắc được với câu
  | "OLE_OBJECT"               // OLE không phải công thức (ChemDraw, Visio…): mức thông tin
  | "DUPLICATE_EXAM_COPY"      // đề lặp lại trong phần đáp án, đã dùng bản có gạch chân
  | "MULTIPLE_VARIANTS";       // nhiều mã đề trong một file, chưa hỗ trợ
  severity: "info" | "warning" | "error";   // error = từ chối cả file
  locator: string; message: string }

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
Kiểu phần tử của `items[]`, `attempts[]`, `warnings[]` **chưa chốt** (tạm `unknown[]`); Ada chốt trước bước 3.1 và trước khi Pixel làm màn báo cáo.

## 2. API của lõi (gọi trực tiếp trong trình duyệt, không qua mạng)

| Hàm | Vào | Ra |
| --- | --- | --- |
| `importCsv(bytes, name)` | `Uint8Array` ≤ 10 MB | `{ questions, warnings }` |
| `importDocx(bytes, name)` | `Uint8Array` ≤ 20 MB, giải nén ≤ 100 MB, ≤ 2.000 mục; từ chối `.doc`/`.docm`/có macro | `{ questions, warnings }` |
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

## Sửa đổi

- **23/12/2026 (Ada), sau PR #1 của Lin:** `.docx` tối đa 20 MB (đề nhiều MathType có ảnh WMF lớn; CSV giữ 10 MB), giải nén ≤ 100 MB. Schema giữ 2–6 phương án, importer `.docx` MVP chỉ nhận đúng 4. Thêm `has_ole_equation`, `explanation?`, `ParseWarning.severity` và các mã cảnh báo `.docx`. Tên `Metric`/`NullReason` và `createRng(seed)` (`nextUint32`, `nextInt`, seed chuẩn hóa NFC) được chấp nhận vào hợp đồng.
- **23/12/2026 (Ada), sau PR #2/#3 của Lin:** `answerKey` dùng nhãn hiển thị trong từng mã đề (A = phương án in đầu tiên), không dùng id gốc. Câu trong `locked_tail` luôn nằm cuối, kể cả khi không có trong `question_ids`. CSV bắt buộc cột `question, A, B, answer`, các cột khác tùy chọn. `exportExam` xuất đề không kèm đáp án; `docx` chưa hỗ trợ ở M1. **Mở, phải chốt trước bước 3.2:** `importPaperAnswers` cần nhận thêm `variants` để đổi nhãn về `question_id`. **Bước 1.9 (Kestrel):** xét rủi ro Excel dùng dấu phân cách `;` với ô xuất CSV.

### 2026-12-23 — đợt 2 M1 (PR #8, #9, #10, đã merge)
- **Dedup:** `findDuplicates` dùng SimHash, ngưỡng Hamming là tham số, mặc định 3 (trên 215 cặp: precision 0,977, recall 1,0; bộ mẫu thiên về cặp trùng nên số này lạc quan). Câu có phần dẫn dưới 8 từ được đánh dấu `low_confidence_hash`. `findDuplicates` tự tính lại hash từ nội dung; `simhash` đã lưu trong kho chưa được cập nhật lại.
- **Tìm kiếm:** BM25, phân biệt dấu ("song" không khớp "sóng"). Query rỗng kèm chủ đề thì liệt kê cả chủ đề.
- **Xuất CSV:** ngoài ký tự đầu ô, phần sau `;`, tab, xuống dòng bắt đầu bằng `= + - @` cũng được thêm `'` (chặn Excel tách ô theo `;`). Ví dụ `(x; -y)` → `(x; '-y)`.
- **Còn mở:** `importPaperAnswers` cần thêm `variants` (chốt trước bước 3.2); `index.html` lấy cache trước nên bản mới không tới người dùng cũ (xử lý trước release).
- **Cập nhật:** `index.html` network-first đã xử lý ở PR #11 (người dùng bản cũ cần tải lại hai lần; chưa có timeout khi mạng chập chờn).

### 2026-12-23 — bước 1.5 nhập `.docx` (PR #13, đã merge, `b9441cf`)
- **Thư viện:** `fflate` 0.8.4 và `@xmldom/xmldom` 0.9.12 (ADR 0001). `@xmldom/xmldom` được dùng cả lúc chạy, không chỉ khi kiểm thử, để core không phụ thuộc DOM. Ada chấp nhận.
- **Giới hạn:** tệp ≤ 20 MB, giải nén ≤ 100 MB (đếm theo dữ liệu giải nén thật), ≤ 2.000 mục; mỗi phần XML ≤ 20 MB, lồng ≤ 200 cấp, ≤ 600.000 thẻ+thuộc tính, ≤ 200 tiền tố namespace; ≤ 30 dấu tổ hợp liền nhau. Từ chối macro, `.doc`/`.docm`, DTD, đường dẫn bất thường; không mở liên kết ngoài; zip lồng zip không mở. OOXML giữ lại bị gỡ mã trường (DDE) và địa chỉ VML.
- **MathType:** phát `OLE_OBJECT` mức `info` và đặt `has_ole_equation`. Mã này nay áp dụng cho cả công thức, không chỉ OLE khác.
- Phương án kiểu "Cả A và B" tự đặt `keep_option_order`.
- **Mở, chốt trước xuất `.docx` hoặc hiện hình:** kết quả nhập mới có tên tệp trong `media`, chưa có nội dung. Đề xuất thêm `media: Record<tên, bytes>`.
- **Chưa kiểm:** file Word thật, MathType thật; so trùng chỉ xét phần chữ nên câu chỉ khác công thức có thể bị báo trùng. Tệp sát giới hạn có thể tốn tới ~1 GB bộ nhớ: web phải chạy `importDocx` trong Web Worker và đọc tối đa 20 MB + 1 byte.

### 2026-12-23 11:15 — tăng tốc
- **Chốt:** kết quả `importDocx` có thêm `media: Record<string, Uint8Array>` (tên tệp trong `word/media` → bytes, vẫn trong giới hạn giải nén). Dùng cho xuất `.docx` và hiện hình.
- Bước 2.2 (`crypto`) chuyển từ Lin sang Kestrel; định dạng không đổi: `base64(iv || AES-GCM)`, IV 12 byte ngẫu nhiên, khóa trong `#k=`.

### 2026-12-23 — đợt song song (PR #15, #16, #18 đã merge, `main` `946d45c`)
- `importDocx` trả thêm `media: Record<string, Uint8Array>`, gồm `word/media` và `word/embeddings` (OLE/MathType). Tên tệp đổi theo nội dung để gộp hai đề không lẫn hình. Vẫn nằm trong giới hạn giải nén của bước 1.5.
- API lõi thêm: `exportExam(..., "docx", { media })` (mỗi mã đề một tệp, không kèm đáp án, không đưa lại mã trường DDE hay link ngoài) và `exportAnswerKey(answerKey)`.
- Relay: phiên đóng khi tới `ends_at`; `join_url_base` = địa chỉ web + `/s`; `session_id` lấy từ link (`/s/<session_id>#k=<key>`), không lấy từ trong đề mã hóa. Ack xóa bản mã nhưng giữ `attempt_id`, `seq` và cờ đã nộp tới khi xóa phiên.
- **Mã hóa ràng ngữ cảnh (AAD), quyết định của Ada theo đề xuất của Kestrel:** mỗi `*_ciphertext` dùng AES-GCM với `additionalData` = UTF-8 của `"vietexam/v1|" + session_id + "|" + field + "|" + (attempt_id ?? "")`, trong đó `field` ∈ `exam`, `attempt`, `reveal`. Lý do: không có AAD thì relay có thể tráo bản mã giữa hai học sinh hoặc hai phiên mà vẫn giải mã được. Đổi ngay vì chưa có dữ liệu thật nào dùng định dạng cũ. Định dạng thân giữ nguyên `base64(iv || ciphertext)`.
- `@xmldom/xmldom` dùng cả lúc chạy (đã ghi ở bước 1.5).

### 2026-12-23 — đợt 3 (PR #17, #22–#29 đã merge, `main` `db5cc61`)
- **AAD thay mục trên:** `exam` dùng `session_id` rỗng (đề mã hóa trước khi relay cấp mã phiên), nên **mỗi phiên bắt buộc một khóa mới**. `attempt` thêm `seq`: `vietexam/v1|<session>|attempt|<attempt>|<seq>`. API: `encryptBody/decryptBody(key, x, context)`, `context` ∈ `{field:"exam"}`, `{field:"reveal", sessionId}`, `{field:"attempt", sessionId, attemptId, seq}`. Relay vẫn phát lại được bản cũ kèm đúng `seq` cũ: bên giáo viên phải bỏ qua `seq` ≤ `seq` đã nhận của cùng `attempt_id`.
- **Dedup (PR #22):** giữ ký hiệu toán (`· : ! '`, dấu trừ trước biến) khi tạo chữ ký; hai câu khác ký hiệu toán không bị báo trùng ở mọi ngưỡng. Ngưỡng 3: precision 0,971, recall 0,869 trên 278 cặp (ADR 0003).
- **Phân tích (PR #23, #28):** chốt kiểu `ItemReport`, `AttemptReport`, `AnalysisWarning`; đổi thì báo Ada trước. `analyze(..., { variants })` chấm theo đáp án từng mã đề; nhiều mã đề mà thiếu hoặc lệch `variants` thì ném `RangeError`. Ngưỡng H^T tạm là 0, hiệu chỉnh ở ADR 0004 với lớp thật.
- **Bài giấy (PR #28):** `importPaperAnswers(bytes, answerKey, variants, { answered_at? })`; CSV `student_code, variant_code, 1..n`, ≤ 10 MB, cảnh báo theo dòng; báo cáo ghi "không có dữ liệu thời gian". `attempt_id` cố định theo đề + mã học sinh.
- **Xuất báo cáo (PR #33, đã merge `4d935ff`):** `exportReport(report, "csv", { table: "items" | "attempts" })`, export `./export/report`. Mỗi bảng một tệp; bảng học sinh chỉ định danh bằng `student_code` (không xuất `attempt_id`); bài giấy thêm dòng ghi chú "không có dữ liệu thời gian" ở cuối bảng học sinh. Số do lõi tính ghi thẳng (không thêm `'` cho `r_pb` âm), chỉ chuỗi đi qua `escapeCsvCell`. Định dạng `"html"` chưa làm.
- **Giới hạn tần suất relay (PR #37, đã merge `6b9f13d`):** thêm `perAttemptPerMinute: 120` theo khóa `(session_id, attempt_id)` cho `PUT /v1/sessions/:id/attempts/:attempt_id` (kiểm tra trước `perSessionPerMinute` và trước `readBody`). Nâng `perSessionPerMinute` `3_000 → 6_000`, `perIpPerMinute` `1_200 → 10_000` (đủ cho 2–3 lớp 60 HS chung NAT trường); giữ nguyên `sessionsPerIpPerHour: 20`, `attemptsPerSession: 200`, `sessions: 500`, `liveStreamsPerSession: 5`. Chưa đo trên lớp học thật sau NAT trường.
