## ADDED Requirements

### Requirement: API bố cục phiếu

Thư viện lõi SHALL cung cấp các chữ ký bố cục sau:

- `@vietexam/core/omr/layout`: `examSheetLayout(templateId: number): ExamSheetLayout`, `EXAM_TEMPLATE_IDS: readonly number[]`; `sheetLayout(questionCount)` giữ nguyên.
- `ExamSheetLayout`: `{templateId, page, markers, checkMarks, codeCells, studentCode, variantCode, part1: {position, bubbles}[], part2: {position, rows}[], part3: {position, columns: {chars, points}[]}[], essay: {whole, frac} | null, bubbleRadius, bubbleStroke, texts, boxes}`.

#### Scenario: Lấy được bố cục

- **WHEN** gọi `examSheetLayout` với một mã trong `EXAM_TEMPLATE_IDS`
- **THEN** nhận `ExamSheetLayout` đúng mã đó

### Requirement: Kiểu dữ liệu đọc được

Kết quả đọc SHALL có kiểu sau:

- `ScannedExamSheet`: `{templateId, studentCode: CodeRead, variantCode: CodeRead, part1: AnswerRead[], part2: {position, statements: {value: "D"|"S"|null, uncertain, reason?}[]}[], part3: {position, value: string|null, uncertain, reason?}[], essay: {points100: number|null, uncertain, reason?} | null, blocked, corners}`.

#### Scenario: Đủ trường

- **WHEN** `readExamSheet` trả `ok: true`
- **THEN** `sheet` có đủ các trường của `ScannedExamSheet`

### Requirement: API đọc phiếu

Thư viện lõi SHALL cung cấp các chữ ký đọc ảnh sau:

- `@vietexam/core/omr/read`: `readExamSheet(image: ImageLike): {ok: true, sheet: ScannedExamSheet} | {ok: false, error: {code, message}}`; `code` là mã lỗi của `readSheet` hoặc `WRONG_SHEET`.

#### Scenario: Gọi được
- **WHEN** import `examSheetLayout`, `EXAM_TEMPLATE_IDS`, `readExamSheet` từ các đường dẫn trên
- **THEN** `EXAM_TEMPLATE_IDS` là 51–57

### Requirement: Bảy mẫu phiếu
Hệ thống SHALL có đúng bảy mẫu với số câu (I / II / III / ô tự luận): 51 = 12/4/6/không; 52 = 18/4/6/không; 53 = 24/4/0/không; 54 = 12/2/4/có; 55 = 12/4/0/có; 56 = 0/8/0/không; 57 = 0/0/10/không. Mỗi mẫu MUST vừa một tờ A4, mọi ô nằm trong trang và không chồng lên nhau hay lên mốc.

#### Scenario: Đúng số câu
- **WHEN** gọi `examSheetLayout` với từng mã 51–57
- **THEN** độ dài `part1`, `part2`, `part3` và `essay` khớp bảng trên

#### Scenario: Mã mẫu không hợp lệ
- **WHEN** gọi `examSheetLayout(50)` hoặc `examSheetLayout(58)`
- **THEN** ném `RangeError`

### Requirement: Đọc phiếu rõ
Với phiếu tô rõ, chụp đủ sáng và phẳng, `readExamSheet` MUST trả đúng mã mẫu, SBD, mã đề và mọi câu với `uncertain: false`; ô để trống trả `null`.

#### Scenario: Ba phần
- **GIVEN** ảnh giả lập mẫu 51 tô đủ, có câu trả lời ngắn "-1,5" và "2024"
- **WHEN** đọc
- **THEN** mọi giá trị đúng như đã tô

#### Scenario: Câu trả lời ngắn để trống
- **WHEN** không tô cột nào của một câu phần III
- **THEN** `value` là `null`, `uncertain` là `false`

### Requirement: Nghi ngờ thì hỏi, không sai âm thầm
Mọi giá trị khác với điều đã tô MUST có `uncertain: true`, kể cả trên ảnh nén không quá 68 KB. Tô mờ, hai ô, tẩy còn vết, gạch chéo, vết lạ quanh ô, cột trống ở giữa số, hoặc chuỗi không phải số (`^-?\d+(,\d+)?$`) MUST bị đánh dấu.

#### Scenario: Cả Đ và S
- **WHEN** một ý tô cả hai ô
- **THEN** `value: null`, `uncertain: true`, `reason: "multiple"`

#### Scenario: Khoanh quanh ô Sai, không tô ô nào
- **WHEN** đọc
- **THEN** ý đó có `uncertain: true`

#### Scenario: Loá trắng ruột ô đã tô
- **GIVEN** ảnh nén không quá 68 KB, một ô phần II đã tô bị loá trắng ruột, chỉ còn viền đậm
- **WHEN** đọc
- **THEN** ý đó có `uncertain: true`

#### Scenario: Số không hợp lệ
- **WHEN** tô "-" ở cột 1 và bỏ trống ba cột còn lại
- **THEN** `uncertain: true`, `reason: "format"`

#### Scenario: Điểm tự luận quá trần hoặc thiếu nửa
- **WHEN** tô nguyên 3 và lẻ 50, hoặc chỉ tô một trong hai cột
- **THEN** `essay.uncertain` là `true`

#### Scenario: Không tô gì ở ô tự luận
- **WHEN** giáo viên chưa tô điểm
- **THEN** `essay.points100` là `null`, `uncertain: true`, `reason: "missing"`

### Requirement: SBD và mã đề
`blocked` MUST là `true` khi SBD hoặc mã đề không chắc chắn.

#### Scenario: Thiếu một cột SBD
- **WHEN** một cột SBD để trống
- **THEN** `blocked: true`

### Requirement: Từ chối ảnh không dùng được
Hệ thống MUST trả lỗi, không đoán, khi thiếu ô định vị, mốc kiểm bị che hoặc phiếu quá cong, hoặc ảnh có hai phiếu.

#### Scenario: Che mốc giữa
- **WHEN** che mốc (105, 148)
- **THEN** lỗi `SHEET_NOT_FLAT`

### Requirement: Không lẫn với phiếu cũ
`sheetLayout(1..50)` và kết quả `readSheet` cho phiếu cũ MUST không đổi. `readSheet` trên mẫu 51–57 và `readExamSheet` trên phiếu cũ MUST trả `WRONG_SHEET`.

#### Scenario: Đưa nhầm phiếu
- **WHEN** đọc phiếu mẫu 51 bằng `readSheet`
- **THEN** `ok: false`, `error.code: "WRONG_SHEET"`, có câu báo tiếng Việt
