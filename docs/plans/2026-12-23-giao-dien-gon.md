# Kế hoạch làm gọn giao diện VietExam (Cổng 1 — chờ duyệt)

- **Ngày:** 2026-12-23
- **Người lập:** Pixel (Kỹ sư giao diện)
- **Trạng thái:** ĐÃ DUYỆT bởi ZaMinVo (2026-12-23 15:55). Làm tuần tự PR 1 → 2 → 3. PR 1 đã merge (#44). **PR 2 và PR 3 được thay bằng `2026-12-23-ant-design.md`** (ZaMinVo duyệt 2026-12-23).
- **Bản đối chiếu:** `VietExam` nhánh `main` (`5b394ef`), chạy tại `http://127.0.0.1:4173` (relay `http://127.0.0.1:8787`)
- **Dữ liệu chụp ảnh:** bộ case test `VietExam-test-cases` (`de-toan-10-15-cau.csv`, `de-co-cau-trung.csv`, `de-co-dong-loi.csv`, `bai-giay-40-hs.csv`)
- **Mục tiêu:** Giảm chữ thừa, bỏ hết thuật ngữ/mã kỹ thuật lộ ra cho giáo viên, sửa các lỗi hiển thị thực tế và sắp xếp lại bố cục để người không rành kỹ thuật dùng được ngay. Không thêm thư viện mới.

---

## 1. Rà soát hiện trạng & danh sách vấn đề theo từng màn hình

Phân loại: **Kỹ thuật/chữ thừa** · **Thuật ngữ** · **Bố cục** · **Lỗi hiển thị**.

### Khung chung (tất cả tab)
- **Kỹ thuật/chữ thừa:** Footer hiển thị `VietExam MVP (M1) · Không gọi mạng ra ngoài.` và `Đã nối @vietexam/core cho nhập CSV/.docx (Web Worker), trộn đề, xuất CSV, tìm kiếm BM25 và phát hiện trùng SimHash.` → Không có ích cho giáo viên.

### 1.1. Nhập tệp (`01-nhap-tep-trong.png`, `02-nhap-tep-sau-nap-15-cau.png`)
![Nhập tệp trống](assets/2026-12-23-giao-dien/01-nhap-tep-trong.png)
![Nhập tệp sau khi nạp 15 câu](assets/2026-12-23-giao-dien/02-nhap-tep-sau-nap-15-cau.png)
- **Kỹ thuật/chữ thừa:**
  - `(chạy trong Web Worker ngoài luồng chính, từ chối .doc/.docm và tệp có macro)`.
  - Dòng mô tả tệp mẫu quá dài: `Tệp mẫu: de-mau-vat-ly-12.csv (có câu hợp lệ, câu giữ thứ tự đáp án, cột ghi chú không nhận ra và dòng lỗi để kiểm tra cảnh báo).`
  - Thông báo đang tải ghi `"Tệp .docx được xử lý trong nền (Web Worker) để giao diện không bị treo."`
- **Bố cục:** Bảng `Định dạng hỗ trợ (.csv và .docx)` luôn mở chiếm gần nửa màn hình đầu tiên. Dòng mô tả dưới tiêu đề `Nhập tệp đề thi` rớt lẻ 1 từ `"ngoài."` ở dòng 2.
- **Thuật ngữ:** `type` / `keep_order` / `single` trong bảng mô tả chưa có giải thích đời thường.

### 1.2. Cảnh báo (`03-canh-bao.png`)
![Danh sách cảnh báo](assets/2026-12-23-giao-dien/03-canh-bao.png)
- **Kỹ thuật/chữ thừa:** Mô tả đầu trang ghi `theo chuẩn ParseWarning (severity, code, locator, message). Mức nghiêm trọng (error) sẽ từ chối toàn bộ tệp.`
- **Thuật ngữ:** Badge ghi `Cảnh báo (warning)`, cột `MÃ` hiện `MISSING_ANSWER`, `BAD_ROW`, `UNSUPPORTED_TYPE`, cột `VỊ TRÍ (LOCATOR)` hiện `row 3`, `row 4`, `row 5` (tương tự `para N` khi nhập Word). Nên đổi sang tiếng Việt ngắn (`Dòng 3`, `Đoạn 3`, `Thiếu đáp án`, `Dòng lỗi định dạng`, `Loại câu chưa hỗ trợ`), mã gốc chỉ để trong tooltip hoặc mục mở rộng "Chi tiết kỹ thuật".

### 1.3. Kho câu hỏi (`04-kho-cau-hoi.png`)
![Kho câu hỏi](assets/2026-12-23-giao-dien/04-kho-cau-hoi.png)
- **Kỹ thuật/chữ thừa:**
  - Mô tả ghi `Lưu cục bộ trong IndexedDB trên máy giáo viên.`
  - Khối `Xuất đề .docx` ghi `"Chừa chỗ — đã có nhập .docx, chờ phần xuất .docx ở đợt sau."` (ghi chú nội bộ dev).
  - Nhãn `Tìm kiếm (BM25)` và hướng dẫn 2 dòng dài dưới ô tìm.
  - Chip màu cam `Hash độ tin cậy thấp` trên nhiều câu (người dùng không hiểu).
  - Metadata từng câu hiện mã băm `4cf202b11bda1530-1` và `de-toan-10-15-cau.csv · row 2`.
- **Bố cục:** Mỗi phương án đúng đều lặp chữ `(đáp án đúng)` 15 lần thay vì chỉ dùng nền xanh + dấu `✓`.

### 1.4. Trùng lặp (`05-trung-lap.png`)
![Duyệt câu gần trùng](assets/2026-12-23-giao-dien/05-trung-lap.png)
- **Kỹ thuật/chữ thừa:**
  - Mô tả ghi `Phát hiện bằng SimHash (@vietexam/core/dedup), bỏ qua khác biệt dấu câu, khoảng trắng, Unicode NFC/NFD và thứ tự phương án. Ngưỡng Hamming mặc định là 3.`
  - Nhãn `Ngưỡng Hamming:` và badge `Khoảng cách Hamming: 0` / `low_confidence_hash` / `5.1 ms`.
  - Hiển thị mã băm `5907bfbd0e1ca145-1` và `row 9` thay vì `Câu 8`, `Dòng 9`.

### 1.5. Cấu hình trộn đề (`06-cau-hinh-tron-de.png`)
![Cấu hình trộn đề](assets/2026-12-23-giao-dien/06-cau-hinh-tron-de.png)
- **Kỹ thuật/chữ thừa:**
  - Mô tả ghi `(gọi trực tiếp mixExam của @vietexam/core).`
  - Ghi chú xanh ghi `(chuẩn hóa NFC)`.
  - Checkbox ghi `(tự bỏ qua câu có keep_option_order = true)` và `(xen kẽ vòng tròn các chủ đề đã chọn)`.
- **Thuật ngữ:** `Seed tất định` → nên đổi thành `Mã trộn (để tạo lại cùng đề)`.
- **Bố cục:** Danh sách `Chọn câu hỏi (15/15)` bị cắt trong khung cuộn thấp (~5 câu), không rõ còn bao nhiêu câu bên dưới; từng dòng lại hiện mã băm `4cf202b11bda1530-1` thay vì `Câu 1`.

### 1.6. Báo cáo (`07-bao-cao.png`)
![Báo cáo phân tích](assets/2026-12-23-giao-dien/07-bao-cao.png)
- **Lỗi hiển thị (ưu tiên cao):**
  - Cột `CÂU` hiện mã băm dài bị ngắt dòng xấu (`07c65ecc86909be7-\n1`) thay vì `Câu 1`, `Câu 2`…
  - Dòng chú thích `"Dưới 20 học sinh trả lời: chỉ hiển thị số đếm, không gắn cờ..."` vẫn hiện dù lớp có **41 học sinh**.
  - `"Bài giấy: không có dữ liệu thời gian."` xuất hiện **2 lần** (trong thẻ cảnh báo có chip raw `file` và trong banner xanh bên dưới KPI).
  - Cột `TỈ LỆ TRẢ LỜI QUÁ NHANH` lặp cụm `"không có dữ liệu thời gian"` **41 lần** ở mọi dòng bài giấy.
  - Học sinh `HS035` hiển thị **`-0.00`** thay vì `0.00`.
- **Thuật ngữ:** `STUDENT_CODE`, `WILSON 95%`, `R_PB (ITEM-REST)`, `H^T` chưa được Việt hóa hoặc giải thích ngắn gọn (nên đưa giải thích vào mục `<details>` *"Giải thích chỉ số"* + tooltip `title` trên tiêu đề cột).
- **Bố cục:** Tiêu đề bảng bị ngắt dòng (`ĐỘ KHÓ\nP`, `CỜ & LÝ\nDO`), cột `PHƯƠNG ÁN NHIỄU` bị ngắt `D:\n6`.

### 1.7. Trực tiếp (`08-truc-tiep-tao-phien.png`, `09-truc-tiep-dang-mo.png`)
![Trực tiếp tạo phiên](assets/2026-12-23-giao-dien/08-truc-tiep-tao-phien.png)
![Trực tiếp đang mở](assets/2026-12-23-giao-dien/09-truc-tiep-dang-mo.png)
- **Kỹ thuật/chữ thừa:**
  - Mô tả ghi `khóa AES-256-GCM`, `#k=`, `xác nhận (ack)`.
  - Badge `SSE trực tiếp`, ô thống kê `Đã vào (SSE)` / `Đã nộp (SSE)`, nút `Kéo bài & ack`, thông báo tạo phiên chứa nguyên chuỗi ID dài `q_WP6FoZMJ2mUPs6NTRjww`.
- **Bố cục / mặc định:** Ô `Địa chỉ relay` mặc định `http://127.0.0.1:4173` (địa chỉ web, không phải relay `8787`) và hiển thị ngang hàng với tên bài; nên gom vào mục `"Cài đặt nâng cao"` (mặc định thu gọn khi đã cấu hình sẵn).

### 1.8. Màn học sinh (`10-hoc-sinh-loi-tai-de.png`)
![Màn học sinh lỗi tải đề](assets/2026-12-23-giao-dien/10-hoc-sinh-loi-tai-de.png)
- **Lỗi hiển thị thực tế:** Khi mở link QR tạo trên bản preview `4173` (relay ở `8787`), màn học sinh hiện lỗi kỹ thuật thô: `Không tải được đề thi: Unexpected token '<', "<!doctype "... is not valid JSON`.
  - Nguyên nhân: `vite preview` không proxy `/v1` sang `8787`, và link QR không đính địa chỉ relay; đồng thời thông báo lỗi hiển thị thẳng ngoại lệ JSON.
  - Ngoài phạm vi đổi kiến trúc: trong PR 3 chỉ đổi thông báo lỗi sang tiếng Việt dễ hiểu (kèm chi tiết kỹ thuật thu gọn). Chuyện cấu hình relay/proxy cho bản tự thử sẽ ghi chú lại cho Ada/Kestrel.

---

## 2. Đề xuất kế hoạch sửa (3 PR nhỏ, không thêm thư viện)

### Nguyên tắc chung
- **Bỏ/gom chữ:** giữ mỗi mô tả đầu trang tối đa 1 câu tiếng Việt ngắn; không nhắc tên package, hàm, thuật toán, chuẩn dữ liệu nội bộ (`@vietexam/core`, `Web Worker`, `IndexedDB`, `SimHash`, `BM25`, `mixExam`, `ParseWarning`, `NFC/NFD`, `AES-256-GCM`, `SSE`, `ack`).
- **Đưa giải thích vào `<details>` / `title`:** bảng định dạng CSV/DOCX, hướng dẫn chỉ số thống kê (`p`, `Wilson 95%`, `r_pb`, `H^T`), tùy chọn kỹ thuật (`Địa chỉ máy chủ`, `Ngưỡng tương đồng`).
- **Đánh số câu thống nhất:** thêm helper nhỏ `questionLabel(id, index)` dùng chung để hiện `Câu 1`, `Câu 2`… trên Kho câu hỏi, Trùng lặp, Trộn đề và Báo cáo. Mã hash gốc chỉ để trong `data-question-id` / `title`.

### PR 1 — `ui/plain-copy-shell`: Khung chung, Nhập tệp, Cảnh báo, Trùng lặp
- **Thay đổi:**
  - `TeacherApp.ts`: rút gọn footer thành `VietExam · Dữ liệu lưu trên máy bạn`.
  - `ImportView.ts`: bỏ chữ `Web Worker`, rút gọn dòng giới thiệu và tệp mẫu, thu gọn bảng `Định dạng hỗ trợ` vào `<details>` mặc định đóng.
  - `WarningsView.ts`: bỏ `ParseWarning (...)`, đổi nhãn sang `Cảnh báo` / `Nghiêm trọng` / `Thông tin`, đổi `row N`/`para N` → `Dòng N`/`Đoạn N`, đổi mã `MISSING_ANSWER`, `BAD_ROW`, `UNSUPPORTED_TYPE`, `OLE_OBJECT` sang nhãn tiếng Việt (mã gốc đặt ở `title` hoặc cột ẩn/tooltip).
  - `DuplicatesView.ts`: bỏ `SimHash`, `Unicode NFC/NFD`, thời gian `5.1 ms`, badge `low_confidence_hash`; đổi `Ngưỡng Hamming` → `Độ nhạy phát hiện trùng` (thu gọn trong `<details>` hoặc chú thích 1 dòng ngắn); đổi `Khoảng cách Hamming: N` → `Mức gần giống` (kèm số `0`…`3` để dễ hiểu).
- **File dự kiến sửa:** `apps/web/src/teacher/TeacherApp.ts`, `apps/web/src/teacher/components/ImportView.ts`, `apps/web/src/teacher/components/WarningsView.ts`, `apps/web/src/teacher/components/DuplicatesView.ts`, `apps/web/src/styles.css`.
- **Rủi ro e2e cần cập nhật cùng PR:**
  - `apps/web/e2e/docx-import.spec.ts` (đang tìm `"OLE_OBJECT"`, `"para 3"`).
  - `apps/web/e2e/full-flow.spec.ts` (đang tìm `"Khoảng cách Hamming: 0"`).
  - `apps/web/e2e/teacher-report.spec.ts` (nếu đổi chữ `"row 7"` trên bảng cảnh báo nhập bài giấy → xử lý ở PR 3).

### PR 2 — `ui/question-numbering-bank-mix`: Đánh số câu, Kho câu hỏi, Trộn đề
- **Thay đổi:**
  - Thêm helper dùng chung (ví dụ `apps/web/src/teacher/labels.ts`) cho nhãn `Câu N`, dịch mã cảnh báo/vị trí, định dạng số tránh `-0.00`.
  - `BankView.ts`: bỏ `IndexedDB`, `(BM25)`, dòng hướng dẫn dài, chip `Hash độ tin cậy thấp`, khối placeholder `Xuất đề .docx`; thay `4cf202b11bda1530-1` bằng `Câu 1`; đổi `row N` → `Dòng N`; bỏ lặp chữ `(đáp án đúng)` (dùng nền xanh + dấu `✓` và `aria-label`).
  - `MixView.ts`: bỏ `mixExam`, `@vietexam/core`, `NFC`, `keep_option_order = true`; đổi `Seed tất định` → `Mã trộn (lặp lại cùng đề)`; thay hash bằng `Câu 1`, `Câu 2`…; bỏ giới hạn chiều cao gây cắt cụt danh sách hoặc tăng chiều cao + hiển thị chỉ báo cuộn rõ.
- **File dự kiến sửa:** `apps/web/src/teacher/labels.ts` (mới), `apps/web/src/teacher/components/BankView.ts`, `apps/web/src/teacher/components/MixView.ts`, `apps/web/src/teacher/components/DuplicatesView.ts` (dùng lại `Câu N`), `apps/web/src/styles.css`.
- **Rủi ro e2e:** giữ nguyên `Hiển thị X / Y câu`, nút `Cấu hình trộn đề`, `Trộn đề thử`, `Mã đề 101`, `có công thức` (`teacher-flow.spec.ts`, `docx-import.spec.ts`, `full-flow.spec.ts`).

### PR 3 — `ui/clean-report-and-live`: Báo cáo, Trực tiếp & thông báo lỗi học sinh
- **Thay đổi:**
  - `ReportView.ts` (+ `reportHtml.ts` nếu xuất HTML dùng cùng nhãn):
    - Cột `CÂU`: hiển thị `Câu 1`, `Câu 2`… (có `title` chứa nội dung câu hỏi).
    - Đổi `STUDENT_CODE` → `Mã HS`, `ĐỘ KHÓ P` → `Độ khó (p)`, `R_PB (ITEM-REST)` → `Độ phân biệt`, thêm `<details>Giải thích các chỉ số</details>` gọn.
    - Ẩn dòng `"Dưới 20 học sinh trả lời..."` khi tổng số bài `≥ 20`.
    - Gộp cảnh báo `"Bài giấy: không có dữ liệu thời gian"` còn **1 chỗ duy nhất**.
    - Ẩn cột `Tỉ lệ trả lời quá nhanh` khi toàn bộ là bài giấy (không có dữ liệu thời gian).
    - Sửa `-0.00` → `0.00` (`Object.is(n, -0) ? 0 : n` hoặc chuẩn hóa sau `toFixed`).
    - Giữ `white-space: nowrap` cho tiêu đề ngắn và cột `Phương án nhiễu` để không rớt chữ `D:\n6`.
  - `LiveView.ts`: bỏ `AES-256-GCM`, `#k=`, `(SSE)`, `ack`; đổi `SSE trực tiếp` → `Đang kết nối`, `Đã vào (SSE)` → `Đã vào`, `Đã nộp (SSE)` → `Đã nộp`, `Kéo bài & ack` → `Tải bài về máy`; thu gọn `Địa chỉ relay` vào `<details>Cài đặt nâng cao</details>`.
  - `StudentApp.ts`: bọc lỗi JSON/HTML thành thông báo thân thiện (`"Chưa kết nối được máy chủ bài thi. Hãy báo giáo viên kiểm tra lại đường dẫn."`), không in raw `Unexpected token '<'...`.
- **File dự kiến sửa:** `apps/web/src/teacher/report/ReportView.ts`, `apps/web/src/teacher/report/reportHtml.ts`, `apps/web/src/teacher/live/LiveView.ts`, `apps/web/src/student/StudentApp.ts`, `apps/web/src/styles.css`.
- **Rủi ro e2e cần cập nhật cùng PR:**
  - `apps/web/e2e/adr-0005.spec.ts` (đang tìm `"Kéo bài & ack"`).
  - `apps/web/e2e/teacher-report.spec.ts` (đang tìm `"row 7"`, `"không có dữ liệu thời gian"` — giữ nguyên `data-testid` để ít ảnh hưởng nhất).

---

## 3. Kế hoạch kiểm chứng & hoàn tác
- **Tự động (mỗi PR):** `npm run typecheck`, `npm test`, `npm run lint`, `npm --workspace=apps/web run build`, `E2E_PORT=<cổng riêng> npm --workspace=apps/web run test:e2e`.
- **Kiểm tra trực quan bắt buộc (Pixel):** nạp lại đủ case test (`de-toan-10-15-cau.csv`, `de-co-cau-trung.csv`, `de-co-dong-loi.csv`, `bai-giay-40-hs.csv`), chụp ảnh "sau" trên desktop + màn hình nhỏ (`390×844`), kiểm tra thao tác bàn phím (Tab/Enter/Escape).
- **Hoàn tác:** mỗi PR chỉ sửa giao diện/nhãn (không đổi định dạng lưu trữ hay API relay), có thể `git revert` độc lập từng PR mà không ảnh hưởng dữ liệu người dùng.

---

## 4. Điểm cần ZaMinVo duyệt (Cổng 1)
1. Duyệt hướng làm gọn **3 PR** như trên?
2. Có muốn giữ lại **một dòng nhỏ** cho mã kỹ thuật (ví dụ mã cảnh báo `MISSING_ANSWER` khi rê chuột hoặc mở "Chi tiết kỹ thuật"), hay ẩn hoàn toàn khỏi giao diện giáo viên? *(Đề xuất mặc định: ẩn khỏi giao diện chính, để trong `title` / mục mở rộng.)*
