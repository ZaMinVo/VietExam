# item-analysis Specification

## Purpose

Đặc tả nền cho hành vi hiện tại của phân tích câu và lượt làm bài.

## Requirements

### Requirement: Đối chiếu khoá đáp án
`analyze` SHALL suy phương án đúng gốc của mỗi câu từ khoá và mã đề, và từ chối khoá không nhất quán bằng `RangeError`.

Mỗi mã trong khoá phải có trong `opts.variants`; vị trí đúng là `1..n` với `n` bằng số nhãn; nhãn ánh xạ qua `option_order`; hai mã cho cùng câu hai đáp án khác nhau là lỗi; khoá nhiều mã mà thiếu `opts.variants` là lỗi. Khi không đưa `variants` (một mã), dùng `bank.correct[0]`.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Cách gọi: `analyze(events: AttemptEvent[], answerKey: {exam_id, variants: Record<string,string[]>}, bank: Question[], opts?): AnalysisReport`, import từ `@vietexam/core/analyze`. `opts = {variants?: ExamVariant[], minStudents?, htThreshold?, minItemsForHt?, rapidTimeRatio?, rapidShare?, lowPFactor?}`. `ExamVariant = {variant_code: string, seed: string, items: {position, question_id, option_order: string[]}[]}` (`seed` bắt buộc theo kiểu). `toAttemptEvents` (spec `answer-sheet-omr`) tạo đầu vào `events`. `AttemptEvent = {attempt_id, session_id, student_code, variant_code, question_id, position, selected|null, time_spent_ms|null, answered_at}`; `selected` là **id phương án gốc**, không phải nhãn trên đề.

Ngưỡng mặc định (đổi được qua `opts`): `minStudents=20, htThreshold=0, minItemsForHt=15, rapidTimeRatio=0.1, rapidShare=0.3, lowPFactor=1.25`; Wilson dùng `z=1.959964`.

Đầu ra `{items, attempts, warnings}`. Số đo là `{value|null, reason_if_null?}`, lý do `INSUFFICIENT_N | ZERO_VARIANCE | NO_TIMING`.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Đề trộn
- **WHEN** phương án đúng bị đổi nhãn ở mã 102
- **THEN** học sinh chọn đúng id gốc vẫn được tính đúng

#### Scenario: Một mã, không có variants
- **WHEN** khoá có một mã và không đưa `variants`
- **THEN** chấm theo đáp án trong ngân hàng

#### Scenario: Khoá lệch
- **WHEN** số nhãn khác số vị trí của mã đề
- **THEN** `RangeError`

#### Scenario: Dạng kết quả
- **GIVEN** chữ ký công khai sau

| Kiểu (`@vietexam/core/schema`) | Trường |
|---|---|
| `AnalysisReport` | `items: ItemReport[]`, `attempts: AttemptReport[]`, `warnings: AnalysisWarning[]` |
| `ItemReport` | `question_id, n, blank_count, correct_count, option_counts: Record<id,number>, p, p_low, p_high, r_pb, stable: boolean, flags: {code, reason}[]` |
| `AttemptReport` | `attempt_id, student_code, variant_code, score, answered, h_t, rapid_share, needs_review: boolean, reasons: {code, reason}[]` |
| `AnalysisWarning` | `code, question_id?, attempt_id?, message` |

`p, p_low, p_high, r_pb, h_t, rapid_share` là `{value: number\|null, reason_if_null?}`. `flags` và `reasons` dùng trường **`reason`** (câu tiếng Việt); chỉ `warnings` dùng `message`. `flags[].code`: `LOW_P | NEGATIVE_RPB | DISTRACTOR_OVER_KEY`; `reasons[].code`: `LOW_HT | RAPID_ANSWERS`.

- **WHEN** người viết test gọi theo chữ ký này
- **THEN** nhận đúng kiểu kết quả đã nêu

### Requirement: Làm sạch sự kiện
`analyze` SHALL bỏ hoặc chuẩn hoá sự kiện sai và ghi cảnh báo, không dừng.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

| Tình huống | Mã | Xử lý |
|---|---|---|
| Câu không có trong ngân hàng | `UNKNOWN_QUESTION` | bỏ ("Câu hỏi không có trong ngân hàng đề; bỏ qua câu trả lời.") |
| Mã đề lạ | `UNKNOWN_VARIANT` | bỏ |
| Câu không thuộc mã đề | `UNKNOWN_QUESTION` | bỏ ("Câu hỏi không có trong mã đề này; bỏ qua câu trả lời.") |
| Cùng lượt, cùng câu lặp | `DUPLICATE_ANSWER` | lấy sự kiện sau |
| `selected` không phải phương án | `INVALID_SELECTION` | coi là bỏ trống |

`time_spent_ms` không hữu hạn hoặc âm thành null. `student_code`, `variant_code` của lượt lấy từ sự kiện được nhận đầu tiên. Lượt sắp theo `attempt_id`, câu theo id; cảnh báo sắp theo "mã câu lượt".

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Gửi lại câu trả lời
- **WHEN** một lượt có hai sự kiện cùng câu
- **THEN** sự kiện sau được dùng, có cảnh báo `DUPLICATE_ANSWER`

#### Scenario: Thời gian âm
- **WHEN** `time_spent_ms` là -1
- **THEN** coi như không có thời gian

#### Scenario: Phương án lạ
- **WHEN** `selected` là "Z"
- **THEN** tính là bỏ trống, có `INVALID_SELECTION`

### Requirement: Chỉ số từng câu
Với câu có ít nhất `minStudents` câu trả lời, `analyze` SHALL tính `p`, khoảng Wilson, `r_pb` và cờ.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

- `n` = số lựa chọn khác null; `blank_count` = tổng số lượt − `n`.
- `n < minStudents`: mọi số đo null `INSUFFICIENT_N`, `stable=false`, không cờ.
- `p` = số đúng / tổng số lượt (bỏ trống là sai); `p_low`, `p_high` là Wilson.
- `r_pb` = Pearson(điểm câu, tổng điểm trừ câu đó); phương sai 0 → `ZERO_VARIANCE`.
- `stable` khi số đúng ≥8 và số sai ≥8.
- Cả lớp cùng đúng hoặc cùng sai: cảnh báo `ZERO_VARIANCE` "Mọi học sinh cùng đúng hoặc cùng sai; không tính được độ phân biệt."
- Cờ: `LOW_P` khi `p < lowPFactor/số phương án`; `NEGATIVE_RPB` khi `r<0`; `DISTRACTOR_OVER_KEY` khi một phương án sai được chọn nhiều hơn đáp án.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Đủ lớp
- **GIVEN** 20 lượt, 12 đúng
- **THEN** `p=0.6`, có khoảng Wilson, `stable=true`

#### Scenario: 19 lượt
- **WHEN** chỉ có 19 lượt trả lời
- **THEN** `p`, `r_pb` null với `INSUFFICIENT_N`

#### Scenario: Cả lớp cùng đúng
- **WHEN** mọi lượt đúng
- **THEN** `r_pb` null `ZERO_VARIANCE` và có cảnh báo

### Requirement: Chỉ số từng lượt
`analyze` SHALL trả `score`, `answered`, `h_t`, `rapid_share`, `needs_review`, `reasons` cho mỗi lượt.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

- `score` = số câu đúng; `answered` = số lựa chọn khác null.
- `h_t` (Sijtsma) chỉ khi số lượt ≥ `minStudents` và số câu ≥ `minItemsForHt`. Tử cộng `both_ij − b_i·b_j`, mẫu cộng `min(b_i,b_j) − b_i·b_j`; mẫu `<1e-12` → `ZERO_VARIANCE`.
- Trả lời nhanh: thời gian `< rapidTimeRatio × trung bình thời gian câu đó`; `rapid_share` = số nhanh / tổng số câu của đề. Không câu nào có thời gian → `NO_TIMING`.
- Lý do `LOW_HT` khi `h_t < htThreshold`; `RAPID_ANSWERS` khi số lượt ≥ `minStudents` và `rapid_share ≥ rapidShare`. `needs_review` khi có lý do.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Lượt đáng xem
- **GIVEN** 20 lượt, một lượt trả lời rất nhanh ở ≥30% số câu
- **THEN** lượt đó có `RAPID_ANSWERS`, `needs_review=true`

#### Scenario: Đề ngắn
- **WHEN** đề có 14 câu
- **THEN** `h_t` null

#### Scenario: Bài giấy
- **WHEN** mọi `time_spent_ms` null
- **THEN** `rapid_share` null `NO_TIMING`, không có `RAPID_ANSWERS`
