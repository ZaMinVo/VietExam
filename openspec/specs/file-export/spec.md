# file-export Specification

## Purpose

Đặc tả nền cho hành vi hiện tại của xuất CSV và Word.

## Requirements

### Requirement: CSV an toàn
Mọi CSV xuất SHALL trung hoà công thức, luôn bọc ngoặc kép và kết thúc dòng bằng CRLF.

- Ô bắt đầu bằng `= + - @`, tab, CR, LF: thêm `'` đầu ô.
- Trong ô, sau `;`, tab, CR, LF mà phần tiếp (bỏ qua dấu cách và `"`) bắt đầu bằng `= + - @`: chèn `'`, trừ số có dấu đứng ngay trước `) ] } ;` (mẫu: `([;\t\r\n])(?=[ "]*[=+\-@])(?![ ]*[+-]\s*\d+(?:[.,]\d+)?\s*[)\]};])`).
- `"` nhân đôi; ô nối bằng `,`. `encodeCsv` là UTF-8 có BOM.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

| Import | Chữ ký |
|---|---|
| `@vietexam/core/export/csv` | `escapeCsvCell(value: string): string` — trả ô **đã bọc ngoặc kép** (vd `=1+1` → `"'=1+1"`, gồm cả hai dấu `"`) |
| `@vietexam/core/export/csv` | `toCsv(rows: string[][]): string`; `encodeCsv(rows: string[][]): Uint8Array` |
| `@vietexam/core/export/exam` | `exportExam(variant: ExamVariant, bank: Question[], format: "docx"\|"csv", options?: {media?: Record<string,Uint8Array>}): Uint8Array` |
| `@vietexam/core/export/report` | `exportReport(report: AnalysisReport, format: "csv", options: {table: "items"\|"attempts"}): Uint8Array` |
| `@vietexam/core/export/docx` | `writeExamDocx(variantCode: string, items: ExamItem[], media: Record<string,Uint8Array>): Uint8Array` |
| `@vietexam/core/export/docx` | `exportAnswerKey(answerKey: {exam_id: string, variants: Record<string,string[]>}): Uint8Array` |

`ExamItem = {position: number, question: Question, options: RichBlock[][]}`: `options` là **nội dung** phương án đã xếp theo thứ tự in (không phải `option_order`). `writeExamDocx` ghi `items` theo thứ tự mảng, không tự sắp. `ExamVariant`, `Question`, `RichBlock` xem spec `exam-mixing`; `AnalysisReport` xem spec `item-analysis`.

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
`exportReport` SHALL xuất bảng câu hoặc bảng lượt dạng CSV (BOM, CRLF), số đo làm tròn tối đa 4 chữ số thập phân và bỏ số 0 cuối.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Số đo null viết "không đủ dữ liệu" (`INSUFFICIENT_N`), "không phân biệt được" (`ZERO_VARIANCE`), "không có thời gian" (`NO_TIMING`).
- items: `Câu, Số trả lời, Bỏ trống, Số đúng, Chọn X…, p, p thấp, p cao, r_pb, Tạm ổn định ("có"/rỗng), Cờ (nối "; "), Lý do (nối " ")`.
- attempts: `student_code, Mã đề, Điểm (số câu đúng), Số câu trả lời, H^T, Tỉ lệ trả lời quá nhanh, Cần xem lại, Lý do`. Mọi lượt `NO_TIMING` thì thêm dòng "Ghi chú: không có dữ liệu thời gian (bài giấy), không xét trả lời quá nhanh." đệm ô rỗng.

Ô số (đếm và số đo) được bọc ngoặc kép và không trung hoà công thức, kể cả số âm; ô chữ đi qua `escapeCsvCell`. Định dạng khác `csv` → `RangeError`.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Bảng câu
- **WHEN** `table:"items"` với đủ dữ liệu
- **THEN** ô `p` là `"0.6"` khi giá trị là 0.6, và `"0.3866"` khi giá trị là 0.386580…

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
- **WHEN** xuất mã 101 của đề mẫu (vector trong spec `exam-mixing`) bằng `exportExam(variant, bank, "docx")`, rồi gọi `importDocx(bytes, "101.docx")` từ `@vietexam/core/import/docx`
- **THEN** `word/document.xml` trong gói zip có "Mã đề: 101", "Câu 1. ", không có lời giải
- **AND** vì tệp không chứa đáp án: `questions` là `[]`, `media` là `{}`, `warnings` gồm đúng 3 mục `code:"MISSING_ANSWER"`, `severity:"warning"`, `message` "Câu N: không xác định được đáp án đúng." với N = 1, 2, 3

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
