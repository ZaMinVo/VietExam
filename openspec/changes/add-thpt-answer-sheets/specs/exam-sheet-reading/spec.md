## ADDED Requirements

### Requirement: API bố cục phiếu

Thư viện lõi SHALL cung cấp các chữ ký bố cục sau:

- `@vietexam/core/omr/layout`: `examSheetLayout(templateId: number): ExamSheetLayout`, `EXAM_TEMPLATE_IDS: readonly number[]`, `EXAM_TEMPLATES: readonly {id: number, name: string, part1: number, part2: number, part3: number, essay: boolean}[]` (số câu từng phần, `name` là tiêu đề in); `sheetLayout(questionCount)` giữ nguyên.

#### Scenario: Danh sách mẫu
- **WHEN** đọc `EXAM_TEMPLATE_IDS`
- **THEN** có 7 mã

### Requirement: Kiểu bố cục
Kiểu trả về của `examSheetLayout` SHALL như sau:

- `ExamSheetLayout`: `{templateId, page, markers, checkMarks, codeCells, studentCode, variantCode, part1: {position, bubbles}[], part2: {position, rows}[], part3: {position, columns: {chars, points}[]}[], essay: {whole, frac} | null, bubbleRadius, bubbleStroke, texts, boxes, writeBoxes: {student: Box[], variant: Box[]}}`.

#### Scenario: Gọi bố cục theo mã
- **WHEN** gọi `examSheetLayout(51)`
- **THEN** `templateId` là 51

### Requirement: Đơn vị và thứ tự điểm
Toạ độ của `ExamSheetLayout` SHALL theo mm và thứ tự sau:

- `Box = {x, y, width, height}` theo mm, `x`, `y` là góc trên trái. `page`, `markers`, `checkMarks`, `codeCells`, `texts` cùng kiểu với `SheetLayout`.
- `studentCode`, `variantCode`: `Point[][]` (cột, rồi chữ số 0–9). `part1[i].bubbles`: 4 điểm A–D. `part2[i].rows`: 4 ý a–d, mỗi ý `[Đ, S]`. `part3[i].columns`: 4 cột, `chars[k]` ứng với `points[k]`. `essay.whole`: 4 điểm 0–3; `essay.frac`: 4 điểm 00, 25, 50, 75.

#### Scenario: Thứ tự ô
- **WHEN** lấy `examSheetLayout(51)`
- **THEN** `x` tăng dần qua 4 điểm của `part1[0].bubbles` và ô Đ nằm bên trái ô S trong mỗi ý

### Requirement: Nội dung trang in
Trang in SHALL chỉ vẽ `markers`, `checkMarks`, ô `codeCells` có `filled`, `boxes`, `writeBoxes`, ô tròn và `texts`.

#### Scenario: Ô tròn rỗng
- **WHEN** vẽ phiếu trống từ `examSheetLayout`
- **THEN** không có chữ hay hình nào bên trong ô tròn

#### Scenario: Lấy được bố cục

- **WHEN** gọi `examSheetLayout` với một mã trong `EXAM_TEMPLATE_IDS`
- **THEN** nhận `ExamSheetLayout` đúng mã đó

### Requirement: Kiểu dữ liệu đọc được

Kết quả đọc SHALL có kiểu sau:

- `ScannedExamSheet`: `{templateId, studentCode: CodeRead, variantCode: CodeRead, part1: {position, value: "A"|"B"|"C"|"D"|null, uncertain, reason?}[], part2: {position, statements: {value: "D"|"S"|null, uncertain, reason?}[]}[], part3: {position, value: string|null, uncertain, reason?}[], essay: {points100: number|null, uncertain, reason?} | null, blocked, corners}`.

#### Scenario: Mẫu không có tự luận
- **WHEN** đọc phiếu mẫu 51
- **THEN** `essay` là `null`

### Requirement: Ý nghĩa trường đọc được
Các trường của `ScannedExamSheet` SHALL hiểu như sau:

- `position` đếm từ 1 trong từng phần; `CodeRead` như phiếu cũ; `reason` là `DoubtReason` hoặc `"format"`; `essay` là `null` với mẫu không có ô tự luận; `corners` là tâm 4 ô định vị theo điểm ảnh.

#### Scenario: Đủ trường

- **WHEN** `readExamSheet` trả `ok: true`
- **THEN** `sheet` có đủ các trường của `ScannedExamSheet`

### Requirement: API đọc phiếu

Thư viện lõi SHALL cung cấp các chữ ký đọc ảnh sau:

- `@vietexam/core/omr/read`: `readExamSheet(image: ImageLike): {ok: true, sheet: ScannedExamSheet} | {ok: false, error: {code, message}}`; `code` là `BAD_IMAGE`, `MARKERS_NOT_FOUND`, `SHEET_NOT_FLAT`, `MULTIPLE_SHEETS` (cùng điều kiện như `readSheet`) hoặc `WRONG_SHEET`; `message` là câu tiếng Việt.

#### Scenario: Gọi được
- **WHEN** import `examSheetLayout`, `EXAM_TEMPLATE_IDS`, `EXAM_TEMPLATES`, `readExamSheet` từ các đường dẫn trên
- **THEN** `EXAM_TEMPLATE_IDS` là 51–57 và `EXAM_TEMPLATES` có đúng các mã đó

### Requirement: Bảy mẫu phiếu
Hệ thống SHALL có đúng bảy mẫu với số câu (I / II / III / ô tự luận): 51 = 12/4/6/không; 52 = 18/4/6/không; 53 = 24/4/0/không; 54 = 12/2/4/có; 55 = 12/4/0/có; 56 = 0/8/0/không; 57 = 0/0/10/không. Mỗi mẫu MUST vừa một tờ A4, mọi ô nằm trong trang và không chồng lên nhau hay lên mốc.

#### Scenario: Đúng số câu
- **WHEN** gọi `examSheetLayout` với từng mã 51–57
- **THEN** độ dài `part1`, `part2`, `part3` và `essay` khớp bảng trên

#### Scenario: Tên mẫu 53
- **WHEN** đọc `EXAM_TEMPLATES` mã 53
- **THEN** `name` là "LỊCH SỬ - GDKT&PL - TIN HỌC - CÔNG NGHỆ (THPT)" và có trong `texts` của `examSheetLayout(53)`

#### Scenario: Mã mẫu không hợp lệ
- **WHEN** gọi `examSheetLayout(50)` hoặc `examSheetLayout(58)`
- **THEN** ném `RangeError`

### Requirement: Ô viết tay
Mỗi mẫu MUST có 6 ô viết tay cho số báo danh và 3 ô cho mã đề, mỗi ô nằm ngay trên cột tô tương ứng. Ô viết tay MUST không chồng lên ô tròn hay mốc. Chữ viết trong ô MUST không được đọc và không làm đổi kết quả.

#### Scenario: Đúng vị trí
- **WHEN** lấy `writeBoxes` của từng mẫu
- **THEN** `student` có 6 ô, `variant` có 3 ô; ô thứ i phủ hoành độ cột i, cạnh dưới nằm trên mép ô tròn đầu cột

#### Scenario: Viết tay không đổi kết quả
- **GIVEN** hai ảnh giả lập tô giống nhau, một ảnh có thêm nét bút trong cả 9 ô viết tay
- **WHEN** đọc cả hai
- **THEN** `studentCode`, `variantCode`, `part1`, `part2`, `part3`, `essay` giống nhau về `value` hoặc `points100` và `uncertain`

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

### Requirement: Lý do của ô tự luận
`essay.reason` SHALL là lý do của cột bị nghi (cột nguyên trước); nếu không cột nào bị nghi mà thiếu một hoặc cả hai cột thì là `"missing"`; nếu tổng quá 300 thì là `"format"`. Trong cả ba trường hợp thiếu hoặc quá trần, `points100` MUST là `null`.

#### Scenario: Chỉ tô một cột
- **WHEN** chỉ tô cột nguyên hoặc chỉ tô cột lẻ
- **THEN** `points100: null`, `uncertain: true`, `reason: "missing"`

#### Scenario: Quá trần
- **WHEN** tô nguyên 3 và lẻ 50
- **THEN** `points100: null`, `uncertain: true`, `reason: "format"`

### Requirement: Ký tự và giá trị câu trả lời ngắn
Cột 1 của phần III SHALL có "-" và 0–9, cột 2 và 3 có "," và 0–9, cột 4 chỉ có 0–9. Cột trống ở đầu và cuối được bỏ qua. `reason: "format"` dùng cho cột trống ở giữa hoặc chuỗi không phải số (kể cả hai dấu phẩy); khi có cột không đọc được thì `reason` là lý do của cột đó. `value` MUST là `null` khi chuỗi không phải số hoặc có cột không đọc được.

#### Scenario: Cột trống ở giữa
- **WHEN** tô cột 1 và cột 3, bỏ trống cột 2
- **THEN** `value: null`, `uncertain: true`, `reason: "format"`

### Requirement: SBD và mã đề
`blocked` MUST bằng `studentCode.uncertain || variantCode.uncertain`; nghi ngờ ở câu trả lời hay ô tự luận không chặn phiếu.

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
