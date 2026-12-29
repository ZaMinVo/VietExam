# docx-import Specification

## Purpose

Đặc tả nền cho hành vi hiện tại của nhập đề từ Word.

## Requirements

### Requirement: Giới hạn và từ chối tệp
`importDocx` SHALL không ném lỗi mà trả rỗng kèm đúng một cảnh báo `error` khi tệp nguy hiểm hoặc không hỗ trợ.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Cách gọi: `importDocx(bytes, name)` → `{questions, warnings, media}`. Đầu vào không tin cậy. Văn bản được NFC, mọi khoảng trắng Unicode thành dấu cách.

- Tệp > 20 MB → `FILE_TOO_LARGE`. Giải nén > 100 MB, > 2000 mục, XML > 20 MB, > 600000 nút → `ZIP_BOMB`.
- `.doc` cũ hoặc có mật khẩu (chữ ký OLE) → `UNKNOWN_FORMAT`.
- Từ chối: `.doc/.docm/.dotm`, có macro (`vbaProject`, `vbaData`, kiểu macroEnabled), thiếu `word/document.xml`, có DOCTYPE, > 200 tiền tố namespace, sâu > 200, ≥ 31 dấu kết hợp liền nhau, đường dẫn quan hệ không an toàn, tên mục zip không an toàn (`\`, ký tự điều khiển, `/` đầu, ổ đĩa, `.`/`..`) hoặc trùng (không phân biệt hoa thường), mục mã hoá hoặc phương thức nén khác 0/8.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Tệp hợp lệ
- **WHEN** nhập tệp đề đúng mẫu
- **THEN** có câu hỏi

#### Scenario: Macro
- **WHEN** tệp chứa `word/vbaProject.bin`
- **THEN** không câu nào, một cảnh báo `error`

#### Scenario: Zip bomb
- **WHEN** tổng giải nén vượt 100 MB
- **THEN** `ZIP_BOMB`

### Requirement: Nhận câu và phương án
`importDocx` SHALL nhận câu bắt đầu bằng "Câu N." hoặc "Câu N:" với đúng bốn phương án A–D.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

- Câu: `^\s*câu\s*(\d{1,3})\s*(?:[([]([^)\]]{1,20})[)\]]\s*)?[.:]` (không phân biệt hoa thường).
- Mức ngay sau: `(NB|TH|VD|VDC|biết|hiểu|vận dụng( cao)?)` trong `()` hoặc `[]`.
- Phương án: `(?<=^|[\t\n]) *([A-F]) *[.)]`; khác đúng A, B, C, D → `OPTION_COUNT`. Phương án nằm trong bảng → `OPTION_COUNT`.
- Thân hoặc phương án rỗng → `BAD_ROW`. Số câu nhảy → `NUMBERING_GAP`. Đánh số tự động của Word → `AUTO_NUMBERING`.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Bốn phương án một dòng
- **WHEN** "A. 1<tab>B. 2<tab>C. 3<tab>D. 4"
- **THEN** nhận đủ bốn

#### Scenario: Thiếu D
- **WHEN** câu chỉ có A–C
- **THEN** bỏ câu, `OPTION_COUNT`

#### Scenario: Nhảy số
- **WHEN** Câu 1 rồi Câu 3
- **THEN** có `NUMBERING_GAP`

### Requirement: Nhận đáp án
Đáp án SHALL lấy từ phương án gạch chân hoặc bảng đáp án cuối tệp.

Bảng: hàng "Câu | 1 | 2…" + "Đáp án | B | D…", hoặc hai cột. Hai nguồn lệch → `ANSWER_TABLE_MISMATCH`; gạch chân > 1 → `UNSUPPORTED_TYPE`; đánh dấu bằng tô nền, in đậm, màu hoặc dòng "Đáp án: B" → `UNSUPPORTED_ANSWER_MARK`; không có gì → `MISSING_ANSWER`.

#### Scenario: Gạch chân
- **WHEN** chữ cái phương án C được gạch chân
- **THEN** `correct=["C"]`

#### Scenario: Bảng và gạch chân lệch
- **WHEN** gạch A, bảng ghi B
- **THEN** `ANSWER_TABLE_MISMATCH`

#### Scenario: Chỉ tô đậm
- **WHEN** đáp án chỉ được in đậm
- **THEN** `UNSUPPORTED_ANSWER_MARK`

### Requirement: Cấu trúc tài liệu
`importDocx` SHALL nhận chủ đề, chương, lời giải, mốc kết thúc và bản đề lặp.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

- Chủ đề từ "Môn:" / "Môn học:" trước câu đầu. Dòng "Chương …"/"Chủ đề …" giữa các câu đặt `chapter`.
- "(Bảng) đáp án" mở vùng đáp án; "hết" kết thúc. "Phần II/III/IV/2/3/4" hoặc "Tự luận" → `UNSUPPORTED_SECTION`, dừng.
- "Phần I/1", "Đáp án", "Hướng dẫn", "Lời giải" mở lại câu 1 là bản chép mới. Nhiều bản: giữ bản gạch chân nhiều nhất, `DUPLICATE_EXAM_COPY`. Nhiều "mã đề NNN": giữ bản đầu, `MULTIPLE_VARIANTS`.
- Sau bốn phương án, đoạn bắt đầu "Lời giải", "Hướng dẫn giải", "Giải chi tiết", "Phương pháp giải" là lời giải.
- `keep_option_order` khi phương án khớp `(tất cả|cả (hai|ba|[a-d](?!\p{L}))|(đáp án|phương án|ý) (trên|khác)|(?<!\p{L})[a-d] (và|hoặc) [a-d](?!\p{L}))`.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Có chương
- **WHEN** "Chương 2: Hàm số" đứng trước Câu 5
- **THEN** các câu sau có `chapter` đó

#### Scenario: "Cả A và B"
- **WHEN** một phương án là "Cả A và B"
- **THEN** `keep_option_order=true`

#### Scenario: Phần tự luận
- **WHEN** gặp "Tự luận"
- **THEN** các câu sau đó không nhập, có `UNSUPPORTED_SECTION`

### Requirement: Nội dung giàu định dạng
Mỗi khối SHALL giữ OOXML đã làm sạch và danh sách media được tham chiếu.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Khối `{kind:"ooxml", text, ooxml, media?}`. Media chỉ nhận `word/media/*.(png|jpg|jpeg|gif|bmp|tif|tiff|emf|wmf|svg)` và `word/embeddings/*.bin`, đổi tên `word/<thư mục>/<độ dài>-<fnv1><fnv2>.<đuôi>` (seed FNV `0x811c9dc5`, `0x2b992ddf`). Liên kết ngoài, media thiếu hoặc loại khác → bỏ, `UNREADABLE_MEDIA`. Field code, thuộc tính `href/src/instr` bị gỡ. Công thức OMML được chép thành chữ (`(a)/(b)`, `_`, `^`, `√(x)`); không diễn được thì giữ chữ thô và cảnh báo `OLE_OBJECT`. Đối tượng OLE → `OLE_OBJECT`; ProgID `Equation.*` → `has_ole_equation`. `has_media` khi có drawing, pict, object, imagedata hoặc math.
`id` = hash nội dung (thân, phương án, `"độ dài:fnv"` của media) + `-{nth}`, hash như spec `spreadsheet-import`. `source.locator = "para N"`.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Câu có ảnh
- **WHEN** thân câu có ảnh PNG
- **THEN** `media` chứa một mục đã đổi tên, `has_media=true`

#### Scenario: Cùng ảnh hai câu
- **WHEN** hai câu dùng cùng byte ảnh
- **THEN** một tên media duy nhất

#### Scenario: Ảnh liên kết ngoài
- **WHEN** ảnh trỏ URL ngoài
- **THEN** không tải, có `UNREADABLE_MEDIA`
