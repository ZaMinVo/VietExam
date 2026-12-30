## ADDED Requirements

### Requirement: Kiểu dữ liệu chấm điểm

Đầu vào và đầu ra của việc chấm SHALL có kiểu sau:

- `ExamKey = {part1: ("A"|"B"|"C"|"D")[], part2: ("D"|"S")[][], part3: string[]}`.
- `ConfirmedExamSheet = {studentCode, variantCode, part1: (label|null)[], part2: ("D"|"S"|null)[][], part3: (string|null)[], essayPoints100: number|null}`.
- `ExamScore = {part1, part2, part3, essay, total}`, đều là số nguyên phần trăm điểm (1000 = 10 điểm).

#### Scenario: Điểm là số nguyên

- **WHEN** `gradeExamSheet` chấm một phiếu
- **THEN** mọi trường của `ExamScore` là số nguyên

### Requirement: Quy tắc đầu vào chấm
`part2[i]` SHALL có đúng 4 ý. `total` MUST bằng `part1 + part2 + part3 + essay`. Phần không có trong mẫu cho 0. `essayPoints100: null` cho 0 điểm tự luận. Mẫu 56 đặt `part2` bằng giá trị đã quy đổi.

#### Scenario: Mẫu 56 làm tròn nửa lên
- **WHEN** điểm thô của mẫu 56 là 110 (một câu đúng 4 ý, một câu đúng 1 ý)
- **THEN** `part2` và `total` là 138

### Requirement: API chấm điểm

Hệ thống SHALL cung cấp các chữ ký chấm điểm sau:

- `@vietexam/core/omr/grade` (kiểu `ExamKey`, `ConfirmedExamSheet`, `ExamScore` xuất từ đây): `gradeExamSheet(templateId, key: ExamKey, sheet: ConfirmedExamSheet): ExamScore`; `normalizeShortAnswer(text: string): string | null`.

#### Scenario: Gọi được
- **WHEN** import `gradeExamSheet`, `normalizeShortAnswer`, `paperScoresCsv` từ các đường dẫn trên
- **THEN** đều là hàm

### Requirement: API xuất và lưu

Hệ thống SHALL cung cấp các chữ ký xuất và lưu sau:

- `@vietexam/core/export/paper-csv`: `paperScoresCsv(rows: {studentCode, variantCode, score: ExamScore}[]): string`.

#### Scenario: Xuất CSV là chuỗi
- **WHEN** gọi `paperScoresCsv([])`
- **THEN** trả một chuỗi

### Requirement: API lưu đề phiếu giấy
Ứng dụng giáo viên SHALL cung cấp các chữ ký lưu sau:

- `apps/web/src/teacher/storage`: `savePaperExam(bankId: string, exam: PaperExam): Promise<void>` (thêm hoặc thay theo `id`; kho không tồn tại thì từ chối), `listPaperExams(bankId): Promise<PaperExam[]>`, `deletePaperExam(bankId, id): Promise<void>`;

#### Scenario: Thay theo id
- **WHEN** gọi `savePaperExam` hai lần cùng `id`
- **THEN** `listPaperExams` chỉ có một đề, là bản sau

### Requirement: Kiểu đề phiếu giấy
Đề phiếu giấy SHALL có kiểu và chỗ lưu sau:

- `PaperExam = {id, title, templateId, createdAt, keys: {variantCode, key: ExamKey}[], results: (ConfirmedExamSheet & {scannedAt})[]}`; lưu ở store meta, khoá `<bankId>/paperExams`, không tăng `DB_VERSION`.

#### Scenario: Không đổi phiên bản kho dữ liệu
- **WHEN** lưu một đề phiếu giấy
- **THEN** `DB_VERSION` không tăng

### Requirement: Định dạng thời điểm
`createdAt` và `scannedAt` của đề phiếu giấy SHALL là chuỗi ISO 8601.

#### Scenario: Lưu rồi đọc lại

- **WHEN** gọi `savePaperExam` rồi `listPaperExams` cho cùng `bankId`
- **THEN** nhận lại đúng bài kiểm tra đã lưu

### Requirement: Thang điểm
Hệ thống SHALL tính bằng số nguyên theo bảng (phần trăm điểm): phần I 25 mỗi câu; phần II theo số ý đúng trong một câu 0/1/2/3/4 = 0/10/25/50/100; phần III 50 (mẫu 51, 54), 25 (mẫu 52), 100 (mẫu 57); tự luận 0–300 bước 25 (mẫu 54, 55). Phần II của bài định kỳ (54, 55) MUST dùng cùng bậc điểm này. Mẫu 56 MUST quy về thang 10: tổng = làm tròn nửa lên (điểm thô × 1000 / 800).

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
`gradeExamSheet` MUST ném `RangeError` khi mã mẫu không hợp lệ, số câu trong `key` hoặc `sheet` không khớp mẫu, đáp án ngắn trong `key` không phải số, điểm tự luận ngoài 0–300 hay không chia hết cho 25, hoặc mẫu không có ô tự luận mà `essayPoints100` khác `null`.

#### Scenario: Thiếu đáp án
- **WHEN** `key.part1` ngắn hơn số câu của mẫu
- **THEN** ném `RangeError`

### Requirement: CSV điểm
`paperScoresCsv` SHALL trả đúng chuỗi của `toCsv` (không BOM) với dòng tiêu đề SBD, Mã đề, Phần I, Phần II, Phần III, Tự luận, Tổng và một dòng cho mỗi phần tử theo thứ tự đầu vào; điểm bằng phần trăm điểm chia 100, dấu chấm, bỏ số 0 cuối (1000 → "10", 725 → "7.25", 50 → "0.5", 0 → "0"). Giao diện SHALL tải tệp UTF-8 có BOM.

#### Scenario: Giữ số 0 đầu và chống công thức
- **WHEN** SBD "001209"
- **THEN** ô SBD được bọc theo `escapeCsvCell` và giữ đủ 6 chữ số

#### Scenario: Chưa có bài
- **WHEN** `rows` rỗng
- **THEN** chỉ có dòng tiêu đề

### Requirement: Lưu và xoá
Đề phiếu giấy SHALL thuộc một kho đề; xoá kho MUST xoá cả khoá `paperExams` của kho. "Xoá dữ liệu lớp" (`clearAllOmrClassData`) MUST xoá `results` của mọi đề phiếu giấy, giữ đề và đáp án.

#### Scenario: Xoá dữ liệu lớp
- **WHEN** gọi `clearAllOmrClassData` khi một đề phiếu giấy có kết quả
- **THEN** đề và đáp án còn, `results` rỗng

#### Scenario: Xoá kho
- **WHEN** xoá kho có đề phiếu giấy
- **THEN** `listPaperExams` của kho đó trả mảng rỗng

### Requirement: Sao lưu
Bản sao lưu có đề phiếu giấy MUST ghi `version` 2 và khôi phục đủ đề, đáp án, kết quả; không có thì ghi version 1. App mới MUST đọc được cả hai. Kết quả học sinh trong đề phiếu giấy chỉ được đưa vào khi người dùng chọn sao lưu kèm kết quả (không chọn thì `results: []`). 
#### Scenario: Có đề phiếu giấy thì là version 2
- **WHEN** sao lưu khi có một đề phiếu giấy
- **THEN** tệp ghi `version` 2

### Requirement: Dạng đề phiếu giấy trong tệp sao lưu
Trong tệp, mỗi kho có đề phiếu giấy là một mục `meta` `{bank_id, name: "paperExams", value: PaperExam[]}`. `BackupSummary` SHALL thêm `paperExams: number` (số đề).

#### Scenario: Tóm tắt
- **WHEN** `readBackup` một tệp có hai đề phiếu giấy
- **THEN** `summary.paperExams` là 2

### Requirement: Khôi phục từ tệp version 1
Tệp version 1 không chứa được đề phiếu giấy, nên khôi phục nó ở cả hai chế độ MUST không xoá hay sửa đề phiếu giấy nào trên máy, kể cả đề chưa có kết quả. Kho đang có đề phiếu giấy được giữ lại (ở chế độ thay thế, câu hỏi của kho vẫn theo cách thay thế hiện có). Tệp version 1 có mục `paperExams`, tệp có hai mục cho một kho hoặc hai đề trùng `id` trong một kho MUST bị từ chối.

#### Scenario: Thay thế bằng tệp version 1
- **WHEN** khôi phục thay thế một tệp version 1 lên máy có đề phiếu giấy ở một kho không có trong tệp
- **THEN** đề, đáp án, kết quả và kho đó còn nguyên

### Requirement: Không lưu đề không khôi phục được
`savePaperExam` MUST từ chối đề không đạt đúng các điều kiện mà tệp sao lưu version 2 đòi hỏi (mã mẫu, đáp án, mã đề, SBD), để bản sao lưu của giáo viên luôn khôi phục được.

#### Scenario: SBD thiếu số
- **WHEN** lưu đề có một kết quả với SBD không đủ 6 chữ số
- **THEN** báo lỗi và không ghi gì

### Requirement: Đếm dữ liệu lớp
`countAllOmrClassData().scanCount` SHALL gồm cả số kết quả của đề phiếu giấy, để hộp xác nhận xoá không báo thiếu.

#### Scenario: Chỉ có bài phiếu giấy
- **WHEN** máy chỉ có một kết quả trong đề phiếu giấy
- **THEN** `scanCount` là 1

### Requirement: Gộp giữ đáp án trên máy
Khôi phục kiểu gộp MUST không thay mẫu hay đáp án của đề phiếu giấy đã có trên máy, kể cả đề chưa có kết quả. Khi đề cùng `id` trong tệp có mẫu hoặc đáp án khác, cả đề trên máy MUST được giữ nguyên và kết quả của đề đó trong tệp không được nhập.

#### Scenario: Gộp khi đáp án khác
- **WHEN** gộp một tệp có kết quả cho đề đang có trên máy, nhưng đáp án, mã đề hoặc mẫu khác
- **THEN** đề trên máy còn nguyên, không có kết quả nào được nhập cho đề đó, và `skippedPaperExams` có tên đề

#### Scenario: Gộp khi đáp án trùng
- **WHEN** đề trên máy chưa có kết quả, bản trong tệp có kết quả và trùng mẫu, trùng đáp án
- **THEN** đề nhận bản trong tệp gồm cả kết quả, `skippedPaperExams` rỗng

### Requirement: So đáp án khi gộp
Hai bản của một đề SHALL được coi là trùng đáp án khi có cùng các mã đề và mỗi mã đề có cùng đáp án; đáp án ngắn so theo giá trị.

#### Scenario: Khác thứ tự và cách viết
- **WHEN** hai bản khác thứ tự mã đề, và một bản ghi "0,50" chỗ bản kia ghi "0,5"
- **THEN** hai bản trùng đáp án

### Requirement: Báo đề không được nhập
`restoreBackup` SHALL trả `{skippedPaperExams: string[]}`: tên trên máy của các đề có kết quả trong tệp không được nhập vì mẫu hoặc đáp án khác, khi gộp, hoặc khi thay thế mà đề trên máy đã có kết quả. Tệp không có kết quả của đề đó, hoặc thay thế đề chưa có kết quả trên máy, thì không báo.

#### Scenario: Tệp không kèm kết quả
- **WHEN** gộp một tệp có đáp án khác nhưng không có kết quả cho đề đó
- **THEN** đề trên máy còn nguyên, `skippedPaperExams` rỗng

#### Scenario: Thay thế không báo
- **WHEN** khôi phục thay thế một tệp có đáp án khác với đề chưa có kết quả trên máy
- **THEN** đề lấy bản trong tệp, `skippedPaperExams` rỗng

#### Scenario: Thay thế đề đã có bài chấm, đáp án khác
- **WHEN** khôi phục thay thế một tệp có kết quả, đáp án khác với đề đã có kết quả trên máy
- **THEN** đề trên máy còn nguyên, `skippedPaperExams` có tên đề

### Requirement: Báo số bài không được nhập
Ở cả hai chế độ, khi đề trùng mẫu, trùng đáp án và trên máy đã có kết quả, kết quả trong tệp MUST không được trộn vào. `restoreBackup` SHALL trả thêm `skippedPaperResults: {title, count}[]`: tên trên máy của đề và số kết quả trong tệp không có bản giống hệt trên máy. Giống hệt là bằng nhau ở mọi trường, kể cả `scannedAt`. Không có bài nào như vậy thì không có trường này.

#### Scenario: Tệp có bài khác
- **WHEN** đề trên máy có một kết quả, bản trong tệp trùng đáp án và có kết quả đó cùng hai kết quả khác
- **THEN** đề trên máy còn nguyên, `skippedPaperResults` có tên đề với `count` là 2, `skippedPaperExams` rỗng

#### Scenario: Thay thế, tệp có bài khác
- **WHEN** khôi phục thay thế một tệp trùng đáp án, có hai kết quả khác, lên đề đã có kết quả
- **THEN** đề trên máy còn nguyên, `skippedPaperResults` có tên đề với `count` là 2

#### Scenario: Mọi bài giống hệt
- **WHEN** gộp hoặc thay thế mà mọi kết quả của đề trong tệp (trùng đáp án) đều giống hệt kết quả trên máy
- **THEN** báo cáo không có `skippedPaperResults`

### Requirement: Khôi phục giữ kết quả trên máy
Khôi phục ở cả hai chế độ MUST không làm mất kết quả đã có trên máy: đề có kết quả trên máy giữ nguyên, kể cả khi tệp không có đề hoặc kho đó (kho được giữ lại); đề chỉ có trong tệp được thêm; đề trên máy chưa có kết quả được thay bằng bản trong tệp khi chế độ là thay thế, hoặc khi gộp mà bản trong tệp có kết quả và trùng mẫu, trùng đáp án; chế độ thay thế xoá đề chưa có kết quả mà tệp không có.

#### Scenario: Không kèm kết quả
- **WHEN** `createBackup({includeResults: false})` khi một đề phiếu giấy có kết quả
- **THEN** tệp là version 2, đề và đáp án còn, `results` rỗng

#### Scenario: Thay thế không làm mất kết quả
- **WHEN** khôi phục thay thế một tệp không kèm kết quả lên máy đang có kết quả cho đề đó
- **THEN** kết quả trên máy còn nguyên

#### Scenario: Khôi phục version 1
- **WHEN** khôi phục tệp version 1
- **THEN** thành công như hiện tại

#### Scenario: Tệp version 2 sai dạng
- **WHEN** một đề có `templateId` ngoài 51–57, đáp án không đúng `ExamKey` của mẫu, mã đề không phải 3 chữ số hay bị trùng, hoặc SBD không phải 6 chữ số
- **THEN** từ chối cả tệp, không ghi gì vào kho
