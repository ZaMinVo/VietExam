## ADDED Requirements

### Requirement: Kiểu dữ liệu chấm điểm

Đầu vào và đầu ra của việc chấm SHALL có kiểu sau:

- `ExamKey = {part1: ("A"|"B"|"C"|"D")[], part2: ("D"|"S")[][], part3: string[]}`.
- `ConfirmedExamSheet = {studentCode, variantCode, part1: (label|null)[], part2: ("D"|"S"|null)[][], part3: (string|null)[], essayPoints100: number|null}`.
- `ExamScore = {part1, part2, part3, essay, total}`, đều là số nguyên phần trăm điểm (1000 = 10 điểm).

#### Scenario: Điểm là số nguyên

- **WHEN** `gradeExamSheet` chấm một phiếu
- **THEN** mọi trường của `ExamScore` là số nguyên

### Requirement: API chấm điểm

Hệ thống SHALL cung cấp các chữ ký chấm điểm sau:

- `@vietexam/core/omr/grade`: `gradeExamSheet(templateId, key: ExamKey, sheet: ConfirmedExamSheet): ExamScore`; `normalizeShortAnswer(text: string): string | null`.

#### Scenario: Gọi được
- **WHEN** import `gradeExamSheet`, `normalizeShortAnswer`, `paperScoresCsv` từ các đường dẫn trên
- **THEN** đều là hàm

### Requirement: API xuất và lưu

Hệ thống SHALL cung cấp các chữ ký xuất và lưu sau:

- `@vietexam/core/export/paper-csv`: `paperScoresCsv(rows: {studentCode, variantCode, score: ExamScore}[]): string`.
- `apps/web/src/storage`: `savePaperExam(bankId, exam: PaperExam)`, `listPaperExams(bankId)`, `deletePaperExam(bankId, id)`; `PaperExam = {id, title, templateId, createdAt, keys: {variantCode, key: ExamKey}[], results: (ConfirmedExamSheet & {scannedAt})[]}`; lưu ở store meta, khoá `<bankId>/paperExams`, không tăng `DB_VERSION`.

#### Scenario: Lưu rồi đọc lại

- **WHEN** gọi `savePaperExam` rồi `listPaperExams` cho cùng `bankId`
- **THEN** nhận lại đúng bài kiểm tra đã lưu

### Requirement: Thang điểm
Hệ thống SHALL tính bằng số nguyên theo bảng (phần trăm điểm): phần I 25 mỗi câu; phần II theo số ý đúng trong một câu 0/1/2/3/4 = 0/10/25/50/100; phần III 50 (mẫu 51, 54), 25 (mẫu 52), 100 (mẫu 57); tự luận 0–300 bước 25 (mẫu 54, 55). Mẫu 56 MUST quy về thang 10: tổng = làm tròn nửa lên (điểm thô × 1000 / 800).

#### Scenario: Điểm tối đa
- **WHEN** đúng hết (tự luận 300 với mẫu 54, 55)
- **THEN** `total` là 1000 ở cả bảy mẫu

#### Scenario: Bậc thang Đúng/Sai
- **WHEN** một câu phần II đúng 3 trên 4 ý
- **THEN** câu đó được 50

#### Scenario: Bỏ trống
- **WHEN** mọi ô trống và chưa có điểm tự luận
- **THEN** `total` là 0

### Requirement: So câu trả lời ngắn theo giá trị
Đáp án và bài làm SHALL được chuẩn hoá (bỏ số 0 thừa, "-0" thành "0") rồi so chuỗi; chuỗi không phải số MUST cho `null`.

#### Scenario: Cùng giá trị
- **WHEN** đáp án "0,5", bài làm "0,50"
- **THEN** được điểm

#### Scenario: Đáp án không phải số
- **WHEN** `normalizeShortAnswer("1,,2")`
- **THEN** `null`

### Requirement: Đầu vào sai
`gradeExamSheet` MUST ném lỗi khi số câu trong `key` hoặc `sheet` không khớp mẫu, hoặc điểm tự luận ngoài 0–300 hay không chia hết cho 25.

#### Scenario: Thiếu đáp án
- **WHEN** `key.part1` ngắn hơn số câu của mẫu
- **THEN** ném `RangeError`

### Requirement: CSV điểm
CSV SHALL có các cột SBD, Mã đề, Phần I, Phần II, Phần III, Tự luận, Tổng; điểm viết với dấu chấm, bỏ số 0 cuối; mọi ô MUST đi qua `escapeCsvCell`.

#### Scenario: Giữ số 0 đầu và chống công thức
- **WHEN** SBD "001209"
- **THEN** ô SBD được bọc theo `escapeCsvCell` và giữ đủ 6 chữ số

#### Scenario: Chưa có bài
- **WHEN** `rows` rỗng
- **THEN** chỉ có dòng tiêu đề

### Requirement: Lưu và xoá
Đề phiếu giấy SHALL thuộc một kho đề; xoá kho MUST xoá cả khoá `paperExams` của kho.

#### Scenario: Xoá kho
- **WHEN** xoá kho có đề phiếu giấy
- **THEN** `listPaperExams` của kho đó trả mảng rỗng

### Requirement: Sao lưu
Bản sao lưu có đề phiếu giấy MUST ghi `version` 2 và khôi phục đủ đề, đáp án, kết quả; không có thì ghi version 1. App mới MUST đọc được cả hai. Kết quả học sinh trong đề phiếu giấy chỉ được đưa vào khi người dùng chọn sao lưu kèm kết quả.

#### Scenario: Khôi phục version 1
- **WHEN** khôi phục tệp version 1
- **THEN** thành công như hiện tại

#### Scenario: Tệp version 2 sai dạng
- **WHEN** một đáp án trong tệp không đúng `ExamKey`
- **THEN** từ chối cả tệp, không ghi gì vào kho
