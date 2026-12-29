# spreadsheet-import Specification

## Purpose

Đặc tả nền cho hành vi hiện tại của nhập ngân hàng và bài giấy từ CSV.

## Requirements

### Requirement: Từ chối tệp CSV không đọc được
Khi tệp hỏng, `importCsv` SHALL trả không câu nào và đúng một cảnh báo `error` với `locator` là tên tệp.

| Tình huống | code |
|---|---|
| > 10 MB | `FILE_TOO_LARGE` |
| không phải UTF-8 hoặc có NUL | `UNKNOWN_FORMAT` |
| một cột xuất hiện hai lần | `UNKNOWN_FORMAT` |
| thiếu `question`, `A`, `B` hoặc `answer` | `UNKNOWN_FORMAT` |

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Cách gọi: `importCsv(bytes, name)` → `{questions, warnings}`; `importPaperAnswers(bytes, answerKey, variants, {answered_at?})` → `{events, warnings}`. Đầu vào không tin cậy. Cảnh báo `{code, severity: info|warning|error, locator, message}`.

Chung: tối đa 10 MB; UTF-8 (BOM bị bỏ); có NUL là từ chối; dấu phân tách là ký tự xuất hiện nhiều nhất ở dòng đầu trong `,` `;` tab (hoà thì `,`). Tên cột được "gấp": trim, chữ thường, bỏ dấu, `đ`→`d`, gộp khoảng trắng. Ô được trim và NFC; dòng rỗng bỏ qua; `row N` tính cả dòng tiêu đề.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Tệp hợp lệ
- **WHEN** nhập `mau.csv`
- **THEN** ba câu, `warnings` rỗng

#### Scenario: Đúng 10 MB
- **WHEN** tệp đúng 10·1024·1024 byte hợp lệ
- **THEN** không bị từ chối vì cỡ

#### Scenario: Thiếu cột
- **WHEN** không có cột `answer`
- **THEN** một lỗi `UNKNOWN_FORMAT`, không câu nào

### Requirement: Nhận cột
`importCsv` SHALL nhận các cột sau (đã gấp) và báo `info` `UNKNOWN_FORMAT` ở `row 1` cho cột lạ.

`question|cau hoi`, `a`–`f`, `answer|dap an`, `topic|chu de`, `tags|nhan`, `keep_order|giu thu tu`, `explanation|loi giai`, `type|loai`, `chapter|chuong`, `level|muc do`.

#### Scenario: Tiêu đề tiếng Việt
- **WHEN** tiêu đề là "Câu hỏi;A;B;Đáp án"
- **THEN** nhập được

#### Scenario: Cột lạ
- **WHEN** có cột "ghi chú"
- **THEN** vẫn nhập, có cảnh báo `info`

#### Scenario: Cột trùng nghĩa
- **WHEN** có cả "question" và "Câu hỏi"
- **THEN** từ chối tệp

### Requirement: Bỏ dòng sai, giữ dòng đúng
`importCsv` SHALL bỏ từng dòng sai với cảnh báo `warning` ở `row N` và vẫn nhập các dòng khác.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

| Tình huống | code |
|---|---|
| ngoặc kép hỏng; nhiều ô hơn số cột; thiếu nội dung; dưới 2 phương án hoặc không liên tục từ A | `BAD_ROW` |
| `type` khác rỗng/`single` | `UNSUPPORTED_TYPE` |
| đáp án trống | `MISSING_ANSWER` |
| nhiều đáp án (`^[A-F](\s*[,;]?\s*[A-F])+$`) | `UNSUPPORTED_TYPE` |
| đáp án không khớp phương án | `BAD_ROW` |
| `keep_order` ngoài `x,1,true,yes,co` và rỗng,`0,false,no,khong` | `BAD_ROW` |

Đáp án không phân biệt hoa thường. `level`: `nb|biet|nhan biet` → `nhan_biet`; `th|hieu|thong hieu` → `thong_hieu`; `vd|vdc|van dung|van dung cao` → `van_dung` (`_` như dấu cách); giá trị lạ thì cảnh báo `info`, câu vẫn nhập không có mức.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Dòng đúng và sai lẫn nhau
- **WHEN** dòng 3 thiếu đáp án
- **THEN** các dòng khác được nhập, có `MISSING_ANSWER` ở `row 3`

#### Scenario: Đủ sáu phương án
- **WHEN** dòng có A–F, đáp án "f"
- **THEN** nhập, `correct=["F"]`

#### Scenario: Hổng phương án
- **WHEN** có A, B, D mà thiếu C
- **THEN** `BAD_ROW`

### Requirement: Dạng câu hỏi và id ổn định
Mỗi câu nhập SHALL có id `{hash}-{nth}` suy từ nội dung, `nth` đếm câu trùng từ 1.

`hash` = hai `nextUint32` (hex 8) của `createRng(JSON.stringify([stem, ...options]))`. Thứ tự khoá: `id, type:"single", stem, options:[{id,content}], correct, keep_option_order, topic, tags, source:{file,locator}, simhash, low_confidence_hash, has_media:false, has_ole_equation:false, explanation?, chapter?, level?`. Khối chữ là `{kind:"text",text}`. `tags` tách theo `;` hoặc `,`.

#### Scenario: Vector
- **WHEN** nhập `mau.csv`
- **THEN** ba id đúng như spec `exam-mixing`; `low_confidence_hash` là false, true, true

#### Scenario: Hai câu giống hệt
- **WHEN** hai dòng cùng nội dung khác `topic`
- **THEN** id kết thúc `-1` và `-2` cùng hash

#### Scenario: Không tuỳ chọn
- **WHEN** không có lời giải, chương, mức
- **THEN** đối tượng không có ba khoá đó

### Requirement: Nhập bài giấy
`importPaperAnswers` SHALL đổi mỗi dòng thành một lượt với một sự kiện cho mỗi câu của mã đề.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Cột: `student_code|ma hoc sinh|ma hs|sbd|so bao danh`, `variant_code|ma de`, và vị trí `^(?:q|cau ?)?([1-9]\d{0,3})$`; phải đủ 1..độ dài mã đề dài nhất, nếu không thì từ chối tệp (`locator` "file"). Khoá đáp án sai thì ném lỗi (spec `item-analysis`).
Ô là nhãn in trên mã đề, đổi ra id phương án gốc; rỗng hoặc `-` là bỏ trống; nhãn sai → bỏ trống kèm `BAD_ROW`.
`attempt_id`: 4 `nextUint32` hex `h` của `createRng(JSON.stringify(["paper",exam_id,student_code]))`, dạng `h[0..8]-h[8..12]-4h[13..16]-8h[17..20]-h[20..32]`. `session_id="paper-{exam_id}"`, `time_spent_ms=null`, `answered_at` mặc định `1970-01-01T00:00:00.000Z`. Thứ tự khoá sự kiện: `attempt_id, session_id, student_code, variant_code, question_id, position, selected, time_spent_ms, answered_at`. Có sự kiện thì thêm `info` `UNKNOWN_FORMAT` "Bài giấy: không có dữ liệu thời gian."

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Vector
- **GIVEN** đề mẫu `exam_id` `f38707d7643baf3f`
- **WHEN** nhập `student_code,variant_code,1,2,3\nHS01,101,A,B,C\n`
- **THEN** ba sự kiện, `attempt_id` `3099d1b7-97f5-42a6-8d1b-12547cdfb57c`, `session_id` `paper-f38707d7643baf3f`

#### Scenario: Mã trùng
- **WHEN** hai dòng cùng `student_code`
- **THEN** giữ dòng đầu, dòng sau có `BAD_ROW`

#### Scenario: Dòng không dùng được
- **WHEN** mã đề lạ, mã học sinh trống hoặc > 64 ký tự, hoặc trả lời quá số câu của mã đề
- **THEN** bỏ dòng với `BAD_ROW`
