# Khảo sát file .docx đề trắc nghiệm thực tế và đề xuất mẫu nhập cố định (MVP)

Ngày khảo sát: 2026-12-23. Phạm vi: câu hỏi trắc nghiệm **một đáp án đúng**.

> **Lưu ý pháp lý / quy trình**
> - Các file tải về chỉ dùng để **phân tích định dạng**. Chúng được lưu ngoài mọi repo, tại
>   `research-docx/<n>/f.docx`. **Không commit** các file này và không đưa nội dung của chúng vào repo.
> - Fixture kiểm thử của importer phải **tự soạn** (nội dung tự viết, tự tạo bằng Word/LibreOffice/python-docx).
>   Không sao chép câu hỏi từ các đề dưới đây.
> - Các file chỉ được kiểm tra bằng cách giải nén (`python3 -I` + `zipfile`, đọc `word/document.xml`). Không mở
>   bằng Word, không chạy macro. Không file nào có `vbaProject.bin`.
> - File 2, 3, 5, 6 được tải qua `docs.google.com/document/d/<id>/export?format=docx`. Google có thể đã ghi lại file
>   (serialize lại), nhưng các cấu trúc chính vẫn còn: OLE MathType, `w:numPr`, gạch chân, highlight.

## 1. Các file đã khảo sát

| # | Nguồn | Môn / lớp | Bắt đầu câu hỏi | Cách viết phương án | Đánh dấu đáp án đúng | Công thức | Ảnh (`w:drawing`) | Bảng | `w:numPr` | Header / phần đầu đề |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | https://cdn.thuvienphapluat.vn//uploads/Hoidapphapluat/2024/PVHM/Thang12/1219/Toan11-KNTT3.docx | Toán 11 (ôn cuối HK I, cấu trúc 2025: 3 phần) | `Câu 1:` (in đậm, màu đỏ). Có chỗ run bị tách: `Câu ` + `22` + `:` | Cùng 1 đoạn, ngăn bằng tab: `A. …⇥B. …⇥C. …⇥D. …`. Chữ A–D in đậm màu xanh `0000FF`. Một số câu: 2 phương án mỗi dòng | Đề được **lặp lại** trong phần “ĐÁP ÁN, HƯỚNG DẪN GIẢI”. Ở phần này chữ cái đúng được **gạch chân** (`[u]A`), kèm lời giải | **MathType OLE**: 389 `Equation.DSMT4` + 1 Visio (`o:OLEObject` + `v:imagedata`). 0 OMML | 4 | 4 | 0 | Tiêu đề trong body, không có header. Không có Mã đề |
| 2 | https://docs.google.com/document/d/1f_cFCOGzyWztpCF6ynb2motucD4bettz (thuvienhoclieu.com) | Hóa 12 (ôn cuối HK I) | `Câu 1. (biết)`: số, dấu chấm, rồi nhãn mức độ. Phần II/III dùng `Câu 1:`. **Một phần câu đánh số tự động** (`w:numPr`), không có chữ “Câu n” trong text | Tab đầu dòng + 2 phương án/dòng, hoặc 4/dòng, hoặc mỗi phương án 1 đoạn. Chữ cái in đậm | **Không có** đáp án | MathType 33 + **OLE hóa học** (ChemSketch 5, ChemDraw 4, ChemWindow 3). 7 OMML (trong phần Đ/S) | 18 (có textbox `mc:AlternateContent`) | 8 (bảng dữ liệu trong đề) | 15 | Header/footer: “thuvienhoclieu.com”, “Trang PAGE” |
| 3 | https://docs.google.com/document/d/1pWr_E-j5u_rWC0-xego-aBf9OJIvV161 | Giải tích 12, “Trường THPT Nguyễn Trãi”, KT 45 phút | `Câu 1:`, `Câu 9]:` (dấu `:` nằm ngoài vùng in đậm), `Câu 6.`. Có lỗi “Câu 18: Câu 20:” | **Căn bằng nhiều dấu cách** (không dùng tab): `A. …      B. …`. Có câu phương án là **ảnh đồ thị**, nhãn A/B/C/D nằm ở đoạn riêng dưới ảnh | **Bảng lưới ở cuối file** (Câu 1..20 × A/B/C/D, ô đúng đánh “x”), mỗi mã đề 1 bảng. Đầu mỗi đề có bảng trống để học sinh đánh X | MathType 247 (`Equation.DSMT4`), 0 OMML | 40 | 16 | 0 | **Nhiều mã đề trong 1 file** (123, 124, 125, 126…). Tên trường, tổ, “MÃ ĐỀ” trong body + textbox |
| 4 | https://cdn.thuvienphapluat.vn/uploads/Hoidapphapluat/2024/NTKL/30122024/li10.docx | Vật lí 10 CTST (ôn cuối HK I) | `Câu 1.` (đậm). Có câu không in đậm, có câu dùng `Câu 18:` | Tab đầu dòng, 1/2/4 phương án mỗi dòng. Có chỗ `A.⇥1,5.` (tab sau dấu chấm) | Trong phần đáp án, đề được lặp lại và **chữ cái đúng được gạch chân** (`[u,b]B.`). Phần Đ/S có dòng `Đ – Đ – S – Đ`. Tự luận có bảng thang điểm | **Trộn**: MathType `Equation.DSMT4` 44 + `Equation.3` 14 (Equation Editor cũ). **9 OMML** trong lời giải | 16 | 7 | 2 | Footer “Trang PAGE”. Không có Mã đề |
| 5 | https://docs.google.com/document/d/1CPwX684UaPXPPMNIFrdi4IQ2TxI4tgjY | Đề luyện ĐGNL ĐHQG-HCM 2022, đề 13 (đa môn, 120 câu, có Tiếng Anh) | `Câu 26 (NB):`. Run bị tách: `Câu` + ` 11` + `8` | Tab đầu dòng, mỗi phương án 1 đoạn hoặc 2–4/dòng | **Highlight** (`w:highlight`) trên chữ cái + nội dung phương án đúng, kèm “Phương pháp giải / Giải chi tiết”. Cuối file có **danh sách** `1. C`, `2. C`… (đoạn văn, không phải bảng) | MathType 289, 0 OMML | 23 | 4 | 0 | Footer “Trang PAGE” |
| 6 (bổ sung) | https://docs.google.com/document/d/1BMGpQ_D11jEjpK4eScNT2RNCo-uKaqSV | Toán 7, KT HK II (nhiều đề) | **Đánh số tự động hoàn toàn** (`w:numPr`): text không có “Câu 1” | Phương án A cũng là **list tự động**. B/C/D gõ tay trên cùng dòng, ngăn bằng tab | **Bảng đáp án ngang** cuối mỗi đề: hàng `Câu`: 1 2 3 4, hàng `Đáp án`: B D B A | Không có (file chuyển từ PDF: ký hiệu toán bị mất hoặc lỗi font) | 5 | 40 | 172 | 94 `w:sectPr`, tiêu đề đề nằm giữa list |

Đối chiếu yêu cầu về độ đa dạng:
- Có công thức: OMML ở #2 và #4, MathType ở cả 5 file.
- Có ảnh: #2, #3, #4.
- Đáp án dạng bảng ở cuối: #3 (lưới x) và #6 (bảng ngang).
- Đáp án gạch chân / highlight / màu: gạch chân ở #1, #4; highlight ở #5. #1 dùng màu cho **mọi** chữ cái, nên màu không mang nghĩa đáp án.

## 2. Mẫu chung rút ra

1. **Đánh dấu câu hỏi**: `Câu <n>` gần như là chuẩn chung. Sau số là `.` hoặc `:`. Có thể có khoảng trắng, nhãn mức độ `(NB)`/`(biết)`, hoặc ký tự lạ (`]`). Ký hiệu thường in đậm, nhưng định dạng in đậm/màu **không đáng tin**. Run thường bị tách (`Câu ` | `22` | `:`), nên **phải nối text cả đoạn rồi mới chạy regex**.
2. **Phương án**: `A.` … `D.` (in hoa, dấu chấm). Có 3 kiểu bố cục: (a) mỗi phương án 1 đoạn, (b) nhiều phương án trên một đoạn, ngăn bằng **tab**, (c) căn bằng **dấu cách** (#3). Thường có tab ở đầu dòng.
3. **Đáp án đúng**: không có chuẩn chung. Các cách đã gặp:
   - Gạch chân chữ cái (#1, #4). Hai file này lặp lại cả đề trong phần “ĐÁP ÁN”.
   - Highlight (#5).
   - Bảng đáp án ở cuối (#3, #6).
   - Danh sách `1. C` (#5).
   - Dòng `Câu n. Chọn đáp án B` trong phần lời giải (gặp ở các đề ĐGNL cùng bộ).
   - Không có đáp án (#2).

   **In đậm và màu chữ** dùng để trang trí cho mọi chữ cái A–D (#1: tất cả đều xanh và đậm), nên không thể dùng để đánh dấu đáp án.
4. **Công thức**: MathType OLE (`Equation.DSMT4`, đôi khi `Equation.3`) chiếm đa số tuyệt đối. Mỗi công thức là `w:object` gồm `v:shape/v:imagedata r:id` (ảnh xem trước WMF/EMF trong `word/media`) và `o:OLEObject r:id` (`word/embeddings/oleObjectN.bin`). OMML (`m:oMath`) ít gặp hơn và thường nằm trong lời giải. Có cả OLE không phải công thức (ChemDraw, ChemSketch, Visio).
5. **Gạch chân là nội dung** trong đề Tiếng Anh dạng “tìm lỗi sai” / “từ gạch chân” (#5, câu 26–39). Nếu đọc gạch chân ở **thân câu hoặc nội dung phương án** thì sẽ nhận sai đáp án.
6. **Phạm vi file**: đề 2025 trộn 3 phần (Phần I nhiều lựa chọn, Phần II Đúng/Sai `a) b) c) d)`, Phần III trả lời ngắn), thêm tự luận, lời giải, thang điểm, nhiều mã đề. Importer MVP chỉ được nhận Phần I.
7. **Header/footer** chỉ chứa thương hiệu hoặc số trang. Mã đề và tên trường nằm trong body, có khi trong textbox.

## 3. ĐỀ XUẤT: mẫu nhập cố định cho MVP (“VietExam-MCQ v1”)

Nguyên tắc: **chặt khi nhận, rõ khi từ chối**. Mẫu bám theo thói quen phổ biến nhất (`Câu n.` + `A.` … `D.` + gạch chân chữ cái), để giáo viên ít phải sửa file nhất.

### 3.1 Cấu trúc file
- Mỗi file chứa **một bộ câu hỏi, một mã đề**. Phần đầu (tiêu đề, tên trường, “Mã đề”, “Họ tên”) bị bỏ qua cho tới câu hỏi đầu tiên. Có thể ghi metadata tùy chọn bằng các dòng `Môn: …`, `Lớp: …`, `Mã đề: …` nằm trước câu 1.
- Chỉ chứa câu nhiều lựa chọn, một đáp án đúng. Gặp tiêu đề `PHẦN II`, `PHẦN III`, `TỰ LUẬN`, `HẾT` thì **dừng nhận câu hỏi** và cảnh báo “bỏ qua phần không hỗ trợ”.
- Tiền xử lý mỗi đoạn `w:p`:
  - Nối text mọi `w:r/w:t`. `w:tab` thành `\t`, `w:br` thành `\n`.
  - Thay các khoảng trắng đặc biệt (NBSP U+00A0, U+2002–U+200B) bằng dấu cách.
  - Chuẩn hóa Unicode NFC (tiếng Việt từ nhiều bộ gõ).
  - Bỏ qua đoạn rỗng.

### 3.2 Regex đánh dấu câu hỏi (áp dụng ở đầu đoạn, sau khi `strip`)
```
^Câu\s*(\d{1,3})\s*(?:\([^)]{1,20}\)\s*)?[.:]\s*
```
- Nhận: `Câu 1.`, `Câu 1:`, `Câu 12 :`, `Câu 3 (NB):`, `Câu 3. (biết)` (nhãn đứng sau dấu chấm được giữ làm text hoặc tách thành tag mức độ bằng regex phụ `^\((NB|TH|VD|VDC|biết|hiểu|vận dụng(?: cao)?)\)\s*`).
- Không phân biệt hoa thường cho `Câu`/`CÂU`. Không yêu cầu in đậm hay màu.
- Số câu phải **tăng dần liên tục**. Số trùng hoặc bị nhảy thì báo cảnh báo cho câu đó (không chặn cả file).

### 3.3 Regex đánh dấu phương án
Phương án bắt đầu ở đầu đoạn, hoặc ngay sau một ký tự **tab**:
```
(?:^|\t)\s*([A-D])\s*[.)]\s*
```
- Tách đoạn theo các vị trí khớp. Đoạn sau phương án `A.` cho tới đầu câu hỏi mới hoặc phương án kế tiếp thuộc về phương án đó. Phương án được phép kéo dài nhiều đoạn (ví dụ có ảnh hoặc công thức ở dòng sau).
- Yêu cầu **đúng 4 phương án A, B, C, D**, theo thứ tự.
- **Không** nhận phương án ngăn bằng dấu cách (chỉ tab hoặc xuống dòng), vì regex `\s{2,}[A-D]\.` dễ khớp nhầm với nội dung (ví dụ “điểm A. Tính…”).

### 3.4 Đánh dấu đáp án đúng: hỗ trợ 2 cách, không hỗ trợ cách khác
1. **(Khuyến nghị, mặc định) Gạch chân chữ cái phương án.** Run chứa ký tự `A`–`D` của nhãn phương án có `w:u` với `w:val ≠ none`. Chỉ xét run của **nhãn** (chữ cái và dấu chấm tùy chọn). **Không xét** gạch chân ở nội dung phương án hay thân câu (tránh lỗi của đề Tiếng Anh). Cách này khớp với thói quen ở #1 và #4.
2. **Bảng đáp án ở cuối file.** Sau đoạn tiêu đề khớp `^(BẢNG\s+)?ĐÁP ÁN\b` là **một** `w:tbl` dạng 2 hàng (`Câu` / `Đáp án`, như #6) hoặc 2 cột (`Câu | Đáp án`). Có thể nối nhiều bảng liên tiếp. Ô đáp án phải khớp `^[A-D]$`.

Quy tắc kết hợp:
- Mỗi câu phải có **đúng 1** đáp án.
- Nếu có cả gạch chân và bảng mà không khớp nhau thì **lỗi ở câu đó**.
- Bảng có số câu không tồn tại trong đề thì cảnh báo.

**Không hỗ trợ trong MVP** (phát hiện được thì cảnh báo, gợi ý chuyển sang gạch chân):
- In đậm / màu chữ: thường trang trí mọi chữ cái.
- Highlight (#5): có thể thêm ở bản sau, vì dễ phát hiện.
- Lưới “x” (#3).
- Danh sách `1. C` dạng đoạn văn.
- Dòng `Đáp án: B` / `Chọn đáp án B` (có thể thêm ở bản sau nếu cần).

### 3.5 Công thức, ảnh, OLE
- **OMML** (`m:oMath`, `m:oMathPara`): giữ nguyên XML trong nội dung câu. Khi hiển thị trên web thì chuyển OMML sang MathML (XSLT `OMML2MML` hoặc thư viện tương đương). Lưu kèm bản text fallback.
- **MathType / Equation Editor OLE** (`w:object` với `o:OLEObject ProgID="Equation.DSMT4|Equation.3"`): **giữ như khối mờ (opaque)**.
  - Lưu nguyên đoạn XML `w:object`.
  - Lưu kèm **mọi part được tham chiếu qua relationship**: `r:id` của `v:imagedata` (ảnh WMF/EMF xem trước trong `word/media`) và `r:id` của `o:OLEObject` (`word/embeddings/oleObjectN.bin`).
  - Ghi lại content-type của từng part và cấp lại rId khi xuất ra docx mới.
  - Web hiển thị ảnh xem trước (WMF/EMF chuyển sang PNG/SVG phía server, trong sandbox).
  - **Không bao giờ** phân tích hay thực thi `.bin`. Không cố chuyển sang MathML trong MVP. Đánh dấu câu có `hasOleEquation=true`.
- **OLE khác** (ChemDraw, ChemSketch, Visio…): xử lý giống MathType (opaque + ảnh xem trước), kèm cảnh báo mức thông tin.
- **Ảnh** (`w:drawing` inline `wp:inline` → `a:blip r:embed`): lấy part ảnh, giới hạn kích thước. Ảnh **floating** (`wp:anchor`) và **textbox** (`w:txbxContent`, `mc:AlternateContent`): cảnh báo, vì vị trí không gắn được chắc chắn với câu nào.
- Giới hạn an toàn:
  - File tối đa 20 MB, giới hạn tổng kích thước sau giải nén và số part (chống zip bomb).
  - Bỏ qua `vbaProject.bin`. Từ chối `.docm`.
  - Không đi theo relationship có `TargetMode="External"`.

### 3.6 Danh sách đánh số tự động (`w:numPr`)
- Số do `w:numPr` sinh ra **không có trong text**. Gặp ở #2 (một phần câu hỏi) và #6 (cả câu hỏi lẫn phương án A).
- MVP: **không tự suy số**. Nếu một đoạn có `w:numPr` nằm trong vùng câu hỏi mà không khớp regex câu hoặc phương án, thì báo **cảnh báo theo câu** (hoặc cảnh báo cấp file nếu xảy ra ở đầu vùng câu hỏi): “Đoạn dùng đánh số tự động của Word. Hãy chuyển thành văn bản thường (`Câu 1.` / `A.`)”.
- Hướng dẫn cho người dùng: trong Word, chọn danh sách, nhấn chuột phải rồi chọn “Chuyển số thành văn bản”. Hoặc gõ lại theo mẫu.
- Bản sau có thể tính số từ `word/numbering.xml` (`w:abstractNum`/`w:lvl`/`w:numFmt`/`w:lvlText`), có xét `w:start` và `w:lvlOverride`.
- Đoạn có `w:numPr` nhưng text đã khớp `Câu n.` (bullet trang trí) thì vẫn nhận bình thường.

### 3.7 Lời giải (tùy chọn)
Đoạn khớp `^(Lời giải|Hướng dẫn giải|Giải chi tiết|Phương pháp giải)\s*[:.]?` nằm sau phương án D, trước câu kế tiếp, được lưu làm `explanation`. Nội dung này không ảnh hưởng chấm điểm.

## 4. Định dạng bị từ chối (cảnh báo theo từng câu, các câu khác vẫn nhập)

| Tình huống | Gặp ở | Thông báo gợi ý |
|---|---|---|
| Không đủ hoặc thừa phương án, sai thứ tự (khác A–D) | #3 (phương án ảnh) | “Câu n: cần đúng 4 phương án A, B, C, D” |
| Phương án căn bằng dấu cách, không có tab/xuống dòng | #3 | “Câu n: hãy ngăn phương án bằng phím Tab hoặc xuống dòng” |
| Không có đáp án hoặc có nhiều hơn 1 đáp án | #2, #3, #5 (theo luật MVP) | “Câu n: không xác định được đáp án đúng (gạch chân chữ cái hoặc dùng bảng ĐÁP ÁN)” |
| Gạch chân và bảng đáp án mâu thuẫn | n/a | “Câu n: đáp án gạch chân (B) khác bảng đáp án (C)” |
| Chỉ có in đậm/màu/highlight làm dấu hiệu | #1 (màu), #5 (highlight) | “Câu n: định dạng màu/đậm/highlight không được dùng làm đáp án” |
| Phương án nằm trong bảng (`w:tbl`) hoặc textbox | #2, #3 | “Câu n: phương án trong bảng/textbox chưa được hỗ trợ” |
| Đánh số tự động `w:numPr` thay cho `Câu n.` / `A.` | #2, #6 | Xem 3.6 |
| Câu Đúng/Sai `a) b) c) d)`, trả lời ngắn, tự luận | #1, #2, #4 | “Bỏ qua Phần II/III/tự luận: chưa hỗ trợ” |
| Số câu trùng hoặc nhảy, “Câu 18: Câu 20:” | #3 | “Câu n: số thứ tự trùng/không liên tục” |
| Đề lặp lại trong phần đáp án (2 bộ `Câu 1…`) | #1, #4 | Cảnh báo cấp file: “phát hiện số câu bắt đầu lại từ 1. Chỉ nhận một bộ” (hoặc chỉ nhận bộ có gạch chân, tùy quyết định) |
| Nhiều mã đề trong một file | #3 | Cảnh báo cấp file: “mỗi file chỉ chứa 1 mã đề” |
| Ảnh floating / ký hiệu lỗi font (file chuyển từ PDF) | #3, #6 | “Câu n: ảnh không gắn với dòng (floating)” / gợi ý kiểm tra lại nội dung |
| `.doc`, `.docm`, file có macro, quá 20 MB | n/a | Từ chối cả file |

## 5. Việc tiếp theo
- Tự soạn bộ fixture (python-docx hoặc Word):
  - Mẫu chuẩn: tab, gạch chân.
  - Bảng đáp án ngang và dọc.
  - Có OMML.
  - Có MathType: dùng một đối tượng OLE **tự tạo**, không lấy từ các file trên.
  - Có ảnh inline.
  - Có run bị tách.
  - Có `w:numPr`.
  - Đề Tiếng Anh có gạch chân trong thân câu.
  - Một file cho mỗi lỗi ở mục 4.
- Cần chốt: khi đề bị lặp lại trong phần đáp án (#1, #4), nên nhận bộ có gạch chân hay từ chối?

## Quyết định của Ada (2026-12-23): đề lặp lại trong phần đáp án

Khi số câu quay lại `Câu 1`, chia file thành các phần. Chọn phần có nhiều câu được gạch chân đáp án nhất làm nguồn; các phần khác bị bỏ qua kèm một cảnh báo cấp file ("File có N bản lặp của đề, đã dùng bản có đáp án"). Nếu không phần nào có đáp án, dùng phần đầu và cảnh báo thiếu đáp án theo từng câu. Nhiều mã đề khác nhau trong một file (file 3) chưa hỗ trợ: cảnh báo cấp file.
