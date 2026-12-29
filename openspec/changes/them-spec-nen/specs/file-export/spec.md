## ADDED Requirements

### Requirement: CSV an toàn
Mọi CSV xuất SHALL trung hoà công thức, luôn bọc ngoặc kép và kết thúc dòng bằng CRLF.

- Ô bắt đầu bằng `= + - @`, tab, CR, LF: thêm `'` đầu ô.
- Trong ô, sau `;`, tab, CR, LF mà phần tiếp (bỏ qua dấu cách và `"`) bắt đầu bằng `= + - @`: chèn `'`, trừ số có dấu đứng ngay trước `) ] } ;` (mẫu: `([;\t\r\n])(?=[ "]*[=+\-@])(?![ ]*[+-]\s*\d+(?:[.,]\d+)?\s*[)\]};])`).
- `"` nhân đôi; ô nối bằng `,`. `encodeCsv` là UTF-8 có BOM.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Cách gọi: `toCsv(rows)`, `encodeCsv(rows)`, `escapeCsvCell(v)`, `exportExam(variant, bank, format, {media})`, `exportReport(report, "csv", {table:"items"|"attempts"})`, `writeExamDocx(variantCode, items, media)`, `exportAnswerKey(answerKey)`.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Ô thường
- **WHEN** `toCsv([["a","b\"c"]])`
- **THEN** `"a","b""c"` + CRLF

#### Scenario: Công thức
- **WHEN** ô là `=1+1`
- **THEN** `"'=1+1"`

#### Scenario: Toán học
- **WHEN** ô là `A(1; -2)`
- **THEN** giữ nguyên nội dung

### Requirement: Xuất đề
`exportExam` SHALL xuất câu theo `position` và phương án theo `option_order`, không kèm đáp án hay lời giải.

CSV: tiêu đề `variant_code,position,question,A,B…` tới số phương án lớn nhất; nhiều khối chữ nối `\n`. Chỉ hỗ trợ `docx`, `csv`; khác → `Error` `export format "x" is not supported`. Câu hoặc phương án thiếu trong ngân hàng → `RangeError`.

#### Scenario: CSV
- **WHEN** xuất mã 101 của đề mẫu
- **THEN** ba dòng, phương án theo nhãn trên mã

#### Scenario: Số phương án khác nhau
- **WHEN** câu 4 và câu 2 phương án trong một đề
- **THEN** tiêu đề tới D, ô thừa rỗng

#### Scenario: Định dạng lạ
- **WHEN** `format` là "pdf"
- **THEN** ném lỗi

### Requirement: Xuất báo cáo
`exportReport` SHALL xuất bảng câu hoặc bảng lượt dạng CSV (BOM, CRLF), số đo 4 chữ số thập phân.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Số đo null viết "không đủ dữ liệu" (`INSUFFICIENT_N`), "không phân biệt được" (`ZERO_VARIANCE`), "không có thời gian" (`NO_TIMING`).
- items: `Câu, Số trả lời, Bỏ trống, Số đúng, Chọn X…, p, p thấp, p cao, r_pb, Tạm ổn định ("có"/rỗng), Cờ (nối "; "), Lý do (nối " ")`.
- attempts: `student_code, Mã đề, Điểm (số câu đúng), Số câu trả lời, H^T, Tỉ lệ trả lời quá nhanh, Cần xem lại, Lý do`. Mọi lượt `NO_TIMING` thì thêm dòng "Ghi chú: không có dữ liệu thời gian (bài giấy), không xét trả lời quá nhanh." đệm ô rỗng.

Định dạng khác `csv` → `RangeError`.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Bảng câu
- **WHEN** `table:"items"` với đủ dữ liệu
- **THEN** `p` dạng `0.6000`

#### Scenario: Lớp nhỏ
- **WHEN** dưới 20 lượt
- **THEN** ô số đo là "không đủ dữ liệu"

#### Scenario: Định dạng khác
- **WHEN** `format` là "html"
- **THEN** `RangeError`

### Requirement: Đề DOCX
`writeExamDocx` SHALL tạo tệp Word của một mã đề không chứa đáp án, lời giải hay dấu hiệu lộ đáp án.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

- "Mã đề: X"; "Môn: …" chỉ khi mọi câu cùng chủ đề khác rỗng; "Câu N (NB|TH|VD|VDC). " khi có tag khớp; phương án "A. "…"F. "; kết "----- HẾT -----".
- Gạch chân, đậm, màu chỉ bị gỡ khi mọi đoạn chữ của phương án đều có; tô nền và `shd` luôn gỡ ở phương án.
- OOXML được kiểm lại (gốc `w:p` hoặc `w:tbl`, không DOCTYPE, ≤ 20 MB); gỡ `sectPr, numPr, altChunk, subDoc, bookmark*, comment*, footnoteReference, endnoteReference`. Bảng được thêm đoạn rỗng phía sau. Ký tự XML không hợp lệ bị bỏ; tab → `w:tab`, xuống dòng → `w:br`.
- Gói zip: `[Content_Types].xml, _rels/.rels, word/document.xml, word/_rels/document.xml.rels` và media; mtime mỗi mục là 02/01/1980 00:00 giờ máy.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Xuất rồi đọc lại
- **WHEN** xuất đề mẫu
- **THEN** văn bản có "Mã đề: 101", "Câu 1.", không có lời giải

#### Scenario: Môn khác nhau
- **WHEN** các câu khác chủ đề
- **THEN** không có dòng "Môn:"

#### Scenario: Nội dung cấm hoặc thiếu
- **WHEN** có đối tượng nhúng `ProgID` khớp `^(package|htmlfile|mhtmlfile|shell)` hoặc `Type=Link`, media thiếu, hoặc OOXML lưu không hợp lệ
- **THEN** `Error` tiếng Việt nêu tệp và vị trí, không tạo tệp

### Requirement: Đáp án DOCX
`exportAnswerKey` SHALL tạo tệp Word gồm mỗi mã đề một "Mã đề: X" và bảng "Câu | Đáp án".

#### Scenario: Hai mã
- **WHEN** khoá có 101 và 102
- **THEN** hai tiêu đề, mỗi bảng đủ số câu theo thứ tự vị trí

#### Scenario: Một câu
- **WHEN** đề một câu
- **THEN** bảng có một hàng dữ liệu

#### Scenario: Không chứa đề
- **WHEN** mở tệp đáp án
- **THEN** không có nội dung câu hỏi
