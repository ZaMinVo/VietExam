# exam-mixing Specification

## Purpose

Đặc tả nền cho hành vi hiện tại của trộn đề và rút câu theo ma trận.

## Requirements

### Requirement: Kiểm tra cấu hình trộn
`mixExam` SHALL từ chối cấu hình không hợp lệ bằng lỗi trước khi sinh mã đề.

- `variant_count` là số nguyên `1..899`, ngược lại `RangeError`.
- `question_ids` và `locked_tail` không lặp; mọi id có trong ngân hàng; ngân hàng không có id trùng.
- Câu được chọn phải `type="single"`, 2–6 phương án, đúng một đáp án và đáp án là một phương án.
- Tổng số câu chọn bằng 0 là lỗi.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Cách gọi: `mixExam(bank, config)` (`mix.ts`) và `drawByBlueprint(bank, cells, seed)` (`blueprint.ts`). `config = {variant_count, seed, question_ids, locked_tail, shuffle_options, balance_topics}`. Bộ số giả ngẫu nhiên theo spec `seeded-random`.

"Fisher-Yates" dưới đây: `i` chạy từ `len-1` về 1, `j = rng.nextInt(i+1)`, đổi chỗ `i` và `j`.

Ví dụ dùng trong spec ("ngân hàng mẫu") là kết quả `importCsv` (spec `spreadsheet-import`) của tệp `mau.csv`, xuống dòng LF:

```
question,A,B,C,D,answer,topic
"Thủ đô của Việt Nam là thành phố nào?",Huế,Hà Nội,Đà Nẵng,Cần Thơ,B,Địa
2 + 2 = ?,3,4,5,6,B,Toán
Màu của lá cây là gì?,Đỏ,Xanh,Vàng,Tím,B,Sinh
```

Id ba câu: Q1 `e005fbb402fa33db-1`, Q2 `20092d7c072988a1-1`, Q3 `6e3ed928754657cd-1`.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Cấu hình hợp lệ
- **WHEN** trộn ba câu mẫu với `variant_count` 2
- **THEN** trả `{variants, answerKey:{exam_id, variants}}`

#### Scenario: Biên số mã đề
- **WHEN** `variant_count` là 899
- **THEN** mã đề cuối là "999"; 0 hoặc 900 thì `RangeError`

#### Scenario: Câu không trộn được
- **WHEN** chọn id không tồn tại, câu `true_false`, hoặc câu có hai đáp án đúng
- **THEN** ném lỗi, không trả mã đề nào

#### Scenario: Kiểu dữ liệu
- **GIVEN** chữ ký công khai sau

- `mixExam(bank: Question[], config): {variants: ExamVariant[], answerKey: {exam_id: string, variants: Record<string,string[]>}}` từ `@vietexam/core/mix`.
- `drawByBlueprint(bank: Question[], cells: {chapter?, level?, count}[], seed: string)` từ `@vietexam/core/blueprint`.
- `ExamVariant = {variant_code: string, seed: string, items: {position: number, question_id: string, option_order: string[]}[]}`; `seed` bằng `config.seed` (giống nhau ở mọi mã đề).
- `Question` (`@vietexam/core/schema`, chỉ là kiểu) = `{id, type: "single"|"true_false"|"short", stem: RichBlock[], options: {id, content: RichBlock[]}[], correct: string[], keep_option_order: boolean, topic: string, tags: string[], source: {file, locator}, simhash: string, low_confidence_hash: boolean, has_media: boolean, has_ole_equation: boolean, explanation?: RichBlock[], bank_id?, chapter?, level?: "nhan_biet"|"thong_hieu"|"van_dung"}`.
- `RichBlock = {kind: "text"|"ooxml", text: string, ooxml?: string, media?: string[]}`.

- **WHEN** người viết test gọi theo chữ ký này
- **THEN** nhận đúng kiểu kết quả đã nêu

### Requirement: Trộn tất định theo seed
Mỗi mã đề SHALL dùng `rng = createRng(JSON.stringify([seed, code]))` với `code = String(101+v)`.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Câu "tự do" là `question_ids` trừ `locked_tail`; thứ tự câu trộn trước, sau đó trộn phương án từng câu theo thứ tự xuất hiện; `locked_tail` nối vào cuối giữ nguyên thứ tự. `items[{position, question_id, option_order}]`, `position` từ 1.
`option_order` là phương án đã Fisher-Yates khi `shuffle_options` và câu không `keep_option_order`, ngược lại giữ gốc. Nhãn đáp án là `"ABCDEF"[vị trí đáp án đúng trong option_order]`.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Vector cố định
- **WHEN** trộn ngân hàng mẫu với `{variant_count:2, seed:"2026", question_ids:[Q1,Q2,Q3], locked_tail:[], shuffle_options:true, balance_topics:false}`
- **THEN** mã 101: Q1 `CBAD`, Q3 `ADCB`, Q2 `DBCA`; mã 102: Q3 `ABDC`, Q1 `ADBC`, Q2 `ABDC`
- **AND** `answerKey.variants` là `{"101":["B","D","B"],"102":["B","C","B"]}`

#### Scenario: Câu khoá cuối và giữ thứ tự phương án
- **WHEN** một id ở `locked_tail` và một câu có `keep_option_order`
- **THEN** id khoá đứng cuối mọi mã đề; câu đó giữ `ABCD`

#### Scenario: Tắt trộn phương án
- **WHEN** `shuffle_options` là false
- **THEN** mọi `option_order` là thứ tự gốc

### Requirement: Mã nhận diện đề
`exam_id` SHALL là hai `nextUint32` (mỗi số 8 ký tự hex) của `createRng(JSON.stringify([variants, answers]))`.

`variants` là mảng mã đề trả về (giữ thứ tự khoá JSON), `answers` là map mã đề → nhãn.

#### Scenario: Vector
- **WHEN** dùng cấu hình vector ở trên
- **THEN** `exam_id` là `f38707d7643baf3f`

#### Scenario: Chạy lại
- **WHEN** trộn lại cùng đầu vào
- **THEN** toàn bộ kết quả giống hệt

#### Scenario: Đổi seed
- **WHEN** đổi seed làm đổi thứ tự
- **THEN** `exam_id` khác

### Requirement: Rải đều chủ đề
Khi `balance_topics` bật, thứ tự câu tự do SHALL được rải theo chủ đề thay cho Fisher-Yates toàn cục.

Nhóm theo `topic` theo thứ tự xuất hiện đầu. Với mỗi nhóm: rút `offset = nextUint32()/2^32` trước, rồi Fisher-Yates nhóm; câu thứ `k` (từ 0) trong nhóm `n` câu nhận vị trí `(k+offset)/n`. Sắp toàn bộ theo vị trí rồi id.

#### Scenario: Hai chủ đề đều nhau
- **WHEN** có 4 câu chủ đề X và 4 câu chủ đề Y
- **THEN** mỗi mã đề xen kẽ X và Y

#### Scenario: Một chủ đề
- **WHEN** mọi câu cùng chủ đề
- **THEN** vẫn đủ mọi câu, mỗi câu một lần

#### Scenario: Cấu hình lỗi
- **WHEN** `question_ids` lặp và `balance_topics` bật
- **THEN** ném lỗi như khi tắt

### Requirement: Rút câu theo ma trận
`drawByBlueprint` SHALL rút đúng số câu mỗi ô `{chapter?, level?, count}` từ câu `type="single"`, hoặc báo thiếu.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Pool của ô là các id khớp ô, đã sắp tăng. Mỗi ô: `rng = createRng(JSON.stringify([seed, JSON.stringify([chapter??null, level??null])]))`, Fisher-Yates một phần `j = i + nextInt(len-i)`. Đủ: `{ok:true, question_ids}` theo thứ tự ô. Thiếu ở bất kỳ ô nào: `{ok:false, shortfalls:[{chapter?,level?,requested,available}]}`.
`count` không nguyên hoặc âm, hai ô trùng `(chapter, level)`, hoặc mọi ô bằng 0 MUST là lỗi.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Vector
- **WHEN** `drawByBlueprint(ngânHàngMẫu, [{count:2}], "2026")`
- **THEN** `question_ids` là `[Q2, Q1]`

#### Scenario: Thiếu câu
- **WHEN** yêu cầu 5 câu trong pool 3
- **THEN** `ok:false`, shortfall `requested:5, available:3`

#### Scenario: Ô trùng
- **WHEN** hai ô cùng chương và mức
- **THEN** ném lỗi
