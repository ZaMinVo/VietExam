# answer-sheet-omr Specification

## Purpose

Đặc tả nền cho hành vi hiện tại của phiếu trả lời và đọc ảnh.

## Requirements

### Requirement: Bố cục phiếu
`sheetLayout(n)` SHALL trả bố cục A4 (210×297 mm) cho `n` câu, `1 ≤ n ≤ 50`, ngược lại `RangeError` `question count must be 1–50`.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Cách gọi: `sheetLayout(n)`, `readSheet({width,height,data})` (data là RGBA), `confirmedFromScan(sheet)`, `toAttemptEvents(sheets, answerKey, variants, {answered_at})`; đường import và kiểu ở scenario "Kiểu bố cục" và "Kiểu đọc và xác nhận".

Toạ độ mm: 4 mốc góc 8 mm tại (12,12), (198,12), (198,285), (12,285); mốc kiểm phẳng 4 mm tại x = 12, 96, 198 × y = 80, 148, 216; ô mã 4 mm tại x = 20+6i, y = 42, 14 bit = `[1, số câu 6 bit MSB trước, đảo 6 bit đó, 1]`; số báo danh 6 cột x = 40+7c, y = 64+5.6d; mã đề 3 cột từ x = 130; câu trả lời 25 câu mỗi cột, x = 46+84·cột (+8 mỗi nhãn A–D), y = 130+5.9·hàng. Bán kính ô 2.2, nét 0.35. Chữ: "PHIẾU TRẢ LỜI TRẮC NGHIỆM", "SỐ BÁO DANH", "MÃ ĐỀ", "Tô kín một ô cho mỗi dòng bằng bút chì hoặc bút đậm. Tẩy sạch nếu đổi đáp án."

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: 40 câu
- **WHEN** `sheetLayout(40)`
- **THEN** câu 26 nằm đầu cột thứ hai

#### Scenario: Biên
- **WHEN** n = 1 và n = 50
- **THEN** đều tạo được

#### Scenario: Ngoài biên
- **WHEN** n = 0 hoặc 51
- **THEN** `RangeError`

#### Scenario: Kiểu bố cục
- **GIVEN** chữ ký công khai sau

`sheetLayout(questionCount: number): SheetLayout` từ `@vietexam/core/omr/layout`; đơn vị mm.

| Trường | Kiểu |
|---|---|
| `page` | `{width: 210, height: 297}` |
| `questionCount` | `number` |
| `markers`, `checkMarks` | `{x, y, size}[]` (tâm và cạnh ô vuông); `markers` theo thứ tự trên-trái, trên-phải, dưới-phải, dưới-trái |
| `codeCells` | `{x, y, size, filled: boolean}[]` |
| `studentCode`, `variantCode` | `{x, y}[][]`: 6 cột và 3 cột, mỗi cột 10 ô, chỉ số = chữ số |
| `answers` | `{position, bubbles: {label: "A"\|"B"\|"C"\|"D", x, y}[]}[]` |
| `bubbleRadius`, `bubbleStroke` | `2.2`, `0.35` |
| `texts` | `{x, y, text, size, align: "left"\|"center"\|"right"}[]` |

- **WHEN** người viết test gọi theo chữ ký này
- **THEN** nhận đúng kiểu kết quả đã nêu

### Requirement: Đọc ảnh phiếu
`readSheet` SHALL trả `{ok:true, sheet}` hoặc `{ok:false, error:{code,message}}`, không ném lỗi vì ảnh xấu.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

`sheet = {questionCount, studentCode, variantCode, answers[{position,selected,uncertain,reason?,fills[4]}], blocked, corners}`; mã đọc `{value, uncertain, digits[{digit,uncertain,reason?}]}`. Ảnh > 2200 px được thu nhỏ; thử 4 chiều xoay.

| code | Khi |
|---|---|
| `BAD_IMAGE` | kích thước không nguyên, cạnh ngắn < 300, > 50 triệu px, `data.length ≠ w·h·4` ("Ảnh không đọc được hoặc quá nhỏ. Hãy chụp lại.") |
| `MARKERS_NOT_FOUND` | không thấy mốc góc |
| `SHEET_NOT_FLAT` | mốc kiểm thiếu hoặc lệch > 6.5 mm |
| `MULTIPLE_SHEETS` | nhiều phiếu trong ảnh |

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Ảnh phiếu tô rõ
- **WHEN** ảnh dựng từ bố cục, tô một ô mỗi dòng
- **THEN** đọc đúng mã và đáp án, `uncertain=false`

#### Scenario: Ảnh xoay 180°
- **WHEN** xoay ảnh trên
- **THEN** kết quả như cũ

#### Scenario: Ảnh nhỏ
- **WHEN** 299×299
- **THEN** `BAD_IMAGE`

### Requirement: Phán định ô tô
Ô tô mơ hồ SHALL được đánh dấu `uncertain` kèm lý do thay vì đoán âm thầm.

Ngưỡng độ phủ: rỗng dưới 0.09, đầy từ 0.45; vùng đo 0.8 bán kính.

| Dòng | Kết quả |
|---|---|
| mất ô (ngoài ảnh) | `unaligned` |
| > 1 ô đầy | `null`, `multiple` |
| 1 đầy + ô tô một phần | `erased` |
| chỉ tô một phần | ô đậm nhất, `faint` |
| không ô nào | `null`, chắc chắn |

Cột mã không tô → `missing`. `blocked` khi số báo danh hoặc mã đề không chắc.

#### Scenario: Một ô
- **WHEN** chỉ B được tô đầy
- **THEN** `selected="B"`, chắc chắn

#### Scenario: Bỏ trống
- **WHEN** không ô nào tô
- **THEN** `selected=null`, `uncertain=false`

#### Scenario: Hai ô
- **WHEN** A và C tô đầy
- **THEN** `selected=null`, `multiple`

### Requirement: Xác nhận và đổi thành sự kiện
`toAttemptEvents` SHALL tạo cùng id và dạng sự kiện như nhập bài giấy, và bỏ phiếu không hợp lệ kèm `BAD_ROW`.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

`confirmedFromScan` trả `undefined` khi `blocked`, mã null hoặc còn ô không chắc. `studentCode`, `variantCode` MUST khớp `^\d{1,64}$`; nhãn A–D hoặc null. Cảnh báo (`locator` "sheet N"): "Số báo danh, mã đề hoặc đáp án không hợp lệ; bỏ qua phiếu.", "Phiếu in ít câu hơn mã đề; kiểm tra lại mã đề. Bỏ qua phiếu.", "Có câu trả lời vượt quá số câu của mã đề; kiểm tra lại mã đề. Bỏ qua phiếu.". Chấm lại cùng số báo danh thì phiếu sau thay, "Số báo danh X được chấm lại; dùng phiếu quét sau cùng."

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Cùng bài nhập hai đường
- **WHEN** cùng mã và đáp án qua quét và qua CSV
- **THEN** `attempt_id`, `session_id`, `selected` giống nhau

#### Scenario: Quét lại
- **WHEN** hai phiếu cùng số báo danh
- **THEN** dùng phiếu sau, có cảnh báo

#### Scenario: Còn ô không chắc
- **WHEN** một câu `uncertain`
- **THEN** `confirmedFromScan` trả `undefined`

#### Scenario: Kiểu đọc và xác nhận
- **GIVEN** chữ ký công khai sau

- `readSheet(image: {width, height, data: Uint8ClampedArray|Uint8Array})` từ `@vietexam/core/omr/read`.
- `confirmedFromScan(sheet: ScannedSheet): ConfirmedSheet | undefined` và `toAttemptEvents(sheets: ConfirmedSheet[], answerKey, variants: ExamVariant[], options?: {answered_at?: string}): {events: AttemptEvent[], warnings: ParseWarning[]}` từ `@vietexam/core/omr/events`.
- `ScannedSheet = {questionCount, studentCode: CodeRead, variantCode: CodeRead, answers: {position, selected: "A".."D"|null, uncertain, reason?, fills: [n,n,n,n]}[], blocked: boolean, corners: {x,y}[]}`; `CodeRead = {value: string|null, uncertain, digits: {digit: number|null, uncertain, reason?}[]}`.
- `ConfirmedSheet = {studentCode: string, variantCode: string, answers: ("A"|"B"|"C"|"D"|null)[]}`: chỉ ba trường, **không có** `questionCount`; `answers[0]` là câu 1, độ dài = số câu trên phiếu in.
- `answered_at` mặc định `1970-01-01T00:00:00.000Z`. `AttemptEvent` xem spec `item-analysis`; `ParseWarning = {code, severity, locator, message}`.

- **WHEN** người viết test gọi theo chữ ký này
- **THEN** nhận đúng kiểu kết quả đã nêu

### Requirement: Đóng phiên nhận ảnh khi xóa dữ liệu lớp
Ứng dụng SHALL ghi sổ mọi phiên nhận ảnh do trình duyệt tạo trước khi hiển thị mã QR, và khi xóa dữ liệu lớp SHALL đánh dấu và đóng mọi phiên đó, cảnh báo rõ nếu chưa đóng được.

#### Scenario: Ghi sổ trước khi hiển thị mã QR
- **WHEN** tạo phiên nhận ảnh trên relay thành công
- **THEN** ứng dụng ghi dòng `__omrScanSession__/<sessionId>` (không lưu khóa giải mã hay liên kết) và kiểm tra `__omrClearEpoch__` trong cùng giao dịch IndexedDB; nếu epoch đã đổi hoặc `join_url_base` khác origin thì đánh dấu `closeRequested: true`, không hiển thị mã QR và đóng phiên ngay.

#### Scenario: Xóa dữ liệu lớp nguyên tử
- **WHEN** giáo viên xác nhận xóa dữ liệu lớp
- **THEN** một giao dịch IndexedDB xóa `*/omrScans`, `*/omrRoster`, nhận khóa cũ `__omrActiveScanSession__` vào sổ rồi xóa khóa cũ, đánh dấu `closeRequested: true` cho mọi dòng sổ và tăng `__omrClearEpoch__`; nếu giao dịch lỗi thì dữ liệu lớp và phiên đang mở vẫn còn và hiển thị lỗi.

#### Scenario: Thẻ mở từ trước không ghi lại dữ liệu đã xóa
- **WHEN** thẻ B còn giữ phiếu hoặc danh sách lớp đọc từ trước lúc thẻ A xóa dữ liệu lớp, rồi thẻ B ghi (xóa một phiếu, thêm ảnh, nhận phiếu điện thoại, sửa danh sách SBD)
- **THEN** giao dịch ghi so `__omrClearEpoch__` với mốc thẻ B đã đọc và không ghi gì; thẻ B bỏ bản đang giữ, báo thay đổi vừa rồi chưa được lưu, và lần nhập sau đó lưu bình thường.

#### Scenario: Đóng song song và điều kiện gỡ sổ
- **WHEN** đóng các phiên cần đóng (hạn 4 giây mỗi phiên)
- **THEN** chỉ gỡ dòng sổ khi relay trả HTTP `200`, hoặc HTTP `404` với JSON `{"error":"not_found"}`; phản hồi lỗi khác (500, 404 HTML, mất mạng, quá giờ) giữ nguyên dòng trong sổ để thử lại khi mở app, khi có mạng lại, mỗi 30 giây và khi bấm "Thử đóng lại".

#### Scenario: Cảnh báo không tắt được ở mọi mục
- **WHEN** còn phiên đang đóng hoặc đóng lỗi sau khi xóa dữ liệu lớp
- **THEN** ứng dụng hiển thị banner không tắt được ở mọi mục, nêu số phiên chưa đóng và nút "Thử đóng lại", và không hiển thị thông báo thành công xanh (gồm cả `LiveView`). Khi mọi phiên đã đóng xong thì thông báo "Đã đóng mọi phiên nhận ảnh trên máy chủ.".

#### Scenario: Đóng hoặc xóa một phiên riêng lẻ
- **WHEN** giáo viên bấm "Đóng phiên" hoặc "Xóa phiên" ở một thẻ đang giữ S1 trong khi kho đang giữ S2
- **THEN** chỉ gỡ dòng sổ của S1 và chỉ xóa `__omrActiveScanSession__` nếu khóa này đang giữ S1; S2 vẫn còn sau khi tải lại.
