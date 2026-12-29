# duplicate-search Specification

## Purpose

Đặc tả nền cho hành vi hiện tại của phát hiện câu trùng và tìm kiếm.

## Requirements

### Requirement: Chữ ký SimHash 64 bit
`simhash` SHALL trả 16 ký tự hex tính từ thân câu và phương án, không phụ thuộc thứ tự phương án.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Cách gọi: `simhash({stem,options})`, `isLowConfidence({stem})`, `findDuplicates(questions,{maxHamming})`, `buildIndex(questions)`, `search(index, query, {topic})`.

Văn bản của một phần = `text` các khối nối bằng dấu cách.

**Tách token cho SimHash**: chuẩn hoá NFC, chữ thường, đổi `−` thành `-`, `′’` thành `'`, rồi lấy mọi khớp của hợp (theo đúng thứ tự) các mẫu dưới, cờ `gu`. `VARIABLE = (?<![\p{L}\p{M}])\p{L}`, `VALUE = (?:\p{N}|[)\]}|]|VARIABLE)`, `OPERAND = (?=\p{N}|[(\[{|√π]|(?:sin|cos|tan|cot|log|ln|lim|sqrt|\p{L})(?![\p{L}\p{M}]))`.

```
(?<![\p{L}\p{M}\p{N}])-\p{N}+(?:[.,]\p{N}+)*                        số âm
\p{N}+(?:[.,]\p{N}+)*                                               số
[\p{L}\p{M}]+                                                       chữ
[\p{S}*/%\\^·]                                                      ký hiệu
(?<=VALUE\s+)-(?=\s)|(?<=\s)-(?=\s+[\p{N}(√])                       trừ có khoảng trắng
(?<![\p{L}\p{M}\p{N}])-OPERAND                                      trừ một ngôi
(?<=VALUE)-OPERAND                                                  x-a
(?<=VALUE\s*):(?=\s*(?:\p{N}|\(|\p{L}(?![\p{L}\p{M}])))             phép chia
(?<=(?:\p{N}|\)|VARIABLE))!                                         giai thừa
(?<=(?<![\p{L}\p{M}'‘])\p{L}'*)'                                    đạo hàm
```

- Phần = token thân câu, rồi các danh sách token phương án đã sắp.
- Đặc trưng của mỗi phần = từng token và từng cặp liền kề `"t1 t2"`.
- Hash 32 bit: FNV-1a trên đơn vị mã UTF-16 (`h = imul(h ^ c, 0x01000193)`), rồi `h = imul(h^(h>>>16), 0x85ebca6b); h = imul(h^(h>>>13), 0xc2b2ae35); h ^= h>>>16`. Seed `0x811c9dc5` cho bit 0–31, `0x01234567` cho bit 32–63.
- Mỗi bit cộng +1/−1 theo từng đặc trưng; bit bật khi tổng > 0. Kết quả là hex (8 ký tự) của word 0 rồi word 1.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Vector
- **WHEN** tính cho ba câu mẫu (spec `exam-mixing`)
- **THEN** Q1 `6725ec55b2106874`, Q2 `3c8e25791561f933`, Q3 `dd32254df321f268`

#### Scenario: Đổi thứ tự phương án, hoa thường, dấu câu
- **WHEN** hai câu chỉ khác các điểm đó
- **THEN** cùng chữ ký

#### Scenario: Câu rỗng
- **WHEN** thân và phương án không có token nào
- **THEN** trả `0000000000000000`

### Requirement: Đánh dấu độ tin cậy thấp
`isLowConfidence` SHALL trả true khi thân câu có dưới 8 từ (tách theo khoảng trắng).

#### Scenario: Câu dài
- **WHEN** Q1 mẫu (10 từ)
- **THEN** false

#### Scenario: Biên
- **WHEN** thân đúng 8 từ, rồi 7 từ
- **THEN** false, rồi true

#### Scenario: Thân rỗng
- **WHEN** thân rỗng
- **THEN** true

### Requirement: Báo cặp trùng
`findDuplicates` SHALL báo các cặp cách nhau tối đa `maxHamming` bit (mặc định 3) và có cùng tập số và ký hiệu toán.

Chữ ký được tính lại từ nội dung. "Khoá toán" = các token không thuần chữ của thân và phương án, sắp xếp; khác khoá thì không báo. Mỗi cặp `{a, b, method:"simhash", distance, low_confidence, decision:"pending"}` với `a<b`; sắp theo `(distance, a, b)`; `low_confidence` khi một trong hai câu yếu. `maxHamming` MUST là số nguyên `0..64`, ngược lại `RangeError`. So mọi cặp.

#### Scenario: Câu trùng
- **WHEN** hai câu giống hệt nội dung, khác id
- **THEN** một cặp `distance` 0

#### Scenario: Khác một dấu
- **WHEN** hai câu chỉ khác `x-1` và `x+1`
- **THEN** không báo

#### Scenario: Ngưỡng sai
- **WHEN** `maxHamming` là -1, 65 hoặc 1.5
- **THEN** `RangeError`

### Requirement: Tìm kiếm BM25
`search` SHALL xếp hạng câu theo BM25 (`k1=1.2`, `b=0.75`) trên thân, phương án và tags; dấu tiếng Việt có phân biệt.

Token: NFC, chữ thường, `[\p{L}\p{M}\p{N}]+`. Từ truy vấn được khử trùng. `idf = ln(1 + (N − df + 0.5)/(df + 0.5))` tính trên toàn ngân hàng. Điểm một từ: `idf·tf·(k1+1)/(tf + k1·(1 − b + b·len/avgLen))`. Lọc `topic` (NFC, trim, chữ thường). Sắp điểm giảm rồi `question_id`. Hit `{question_id, score, matched_terms}`.

#### Scenario: Tìm theo từ có dấu
- **WHEN** truy vấn "đỏ" trên ngân hàng mẫu
- **THEN** chỉ Q3; truy vấn "do" không trúng Q3

#### Scenario: Truy vấn rỗng có chủ đề
- **WHEN** truy vấn "" với `topic` "toán"
- **THEN** mọi câu chủ đề đó, điểm 0

#### Scenario: Truy vấn rỗng không chủ đề
- **WHEN** truy vấn ""
- **THEN** mảng rỗng
