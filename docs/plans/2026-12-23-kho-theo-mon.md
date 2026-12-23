# Kế hoạch: lưu theo môn → câu hỏi → đề thi, tạo đề theo ma trận (Cổng 1 — chờ duyệt)

- **Ngày:** 2026-12-23
- **Người lập:** Ada
- **Trạng thái:** ĐÃ DUYỆT 23/12 22:15 cùng 3 đề xuất (ADR 0007). Hướng 3 tầng đã được ZaMinVo đồng ý lúc 20:55.
- **Đối chiếu:** `VietExam` `main` `e976785`.

## 1. Kết quả người dùng cần

Một giáo viên dạy nhiều môn/lớp, tải nhiều đề, vẫn:
1. Chọn môn ở đầu trang và chỉ thấy câu hỏi, đề, ca thi, báo cáo của môn đó.
2. Khi tải đề lên, chọn đưa vào kho nào; câu của các kho không lẫn nhau, tìm trùng chỉ trong cùng kho.
3. Tạo đề theo ma trận: số câu theo chương × mức độ (Nhận biết / Thông hiểu / Vận dụng); máy rút đủ câu rồi trộn mã đề.
4. Mở lại, in lại, cho thi lại một đề đã tạo.
5. Sao lưu cả dữ liệu ra một tệp và khôi phục trên máy khác.
6. Dữ liệu cũ không mất câu nào: tự vào kho "Kho chung".

## 2. Hiện trạng (đã xem code)

- `apps/web/src/teacher/storage.ts`: IndexedDB `vietexam-teacher-db` v3, các store `questions` (khóa `id`, chỉ mục `by-topic`), `warnings`, `meta` (lần nhập cuối, quyết định trùng, `MixConfig` — mỗi thứ chỉ có **một bản** cho cả máy), `media`, `sessions`, `attempts`.
- `packages/core/src/schema.ts` `Question`: có `topic`, `tags`, `source`; chưa có môn, chương, mức độ. `MixConfig` chỉ có một cấu hình, không có khái niệm "đề đã tạo".
- Nhập đề chỉ có `merge` hoặc `replace` cả kho.

## 3. Thiết kế đề xuất (ghi ở ADR 0007, sửa bổ sung ADR 0002)

| Vấn đề | Đề xuất |
|---|---|
| Kho | Store mới `banks`: `{ id, subject, grade, school_year, name, created_at, archived }`. |
| Câu hỏi | Thêm vào `Question`: `bank_id`, `chapter?: string`, `level?: "nhan_biet" \| "thong_hieu" \| "van_dung"`. Store câu hỏi mới khóa `[bank_id, id]` + chỉ mục `by-bank`, `by-bank-chapter-level`. Cùng một câu tải vào 2 kho là 2 bản riêng, sửa bên này không ảnh hưởng bên kia. |
| Đề thi | Store mới `exams`: `{ id, bank_id, title, blueprint?, mix_config, variants, created_at }`. `sessions` và kết quả bài giấy gắn `exam_id`. |
| Lần nhập, cảnh báo, quyết định trùng, cấu hình trộn | Chuyển từ "một bản cho cả máy" thành theo `bank_id`. |
| Chương, mức độ khi tải đề | Đọc từ tệp nếu có dòng tiêu đề "Chương …"/"Chủ đề …" hoặc nhãn `[NB]`, `[TH]`, `[VD]`; không có thì để trống, giáo viên gán hàng loạt trong kho. |
| Tạo theo ma trận | Hàm thuần trong `packages/core/src/blueprint/`: nhận kho + ma trận + seed → danh sách câu; thiếu câu ở ô nào thì báo rõ ô đó, không tự lấy bù. Sau đó đi qua `mix` hiện có. |
| Chuyển dữ liệu cũ | Nâng DB lên v4: tạo "Kho chung", gắn mọi câu cũ, chuyển `meta` cũ vào kho đó, gắn ca thi cũ vào một đề "Đề cũ". **Store cũ giữ nguyên, không xóa** trong bản này. |
| Sao lưu | Nút "Sao lưu" ra tệp `.vietexam` (JSON nén bằng `CompressionStream` có sẵn trong trình duyệt). Mặc định gồm kho, câu hỏi, ảnh, đề đã tạo. **Không** gồm khóa ca thi (`teacher_token`, `key_string`). Kết quả học sinh chỉ kèm khi giáo viên tick, theo ADR 0005. "Khôi phục": chọn gộp vào hoặc thay toàn bộ, có xem trước số kho/câu/đề. |
| Đồng bộ nhiều máy qua máy chủ | **Không làm lúc này.** |
| Thư viện | Không thêm. |

## 4. Các bước, người phụ trách, cách kiểm tra

| Bước | Việc | Người | File được sửa | Kiểm tra |
|---|---|---|---|---|
| **K0** | ADR 0007 + ảnh mẫu: ô chọn môn ở đầu trang, hộp "tải vào kho nào", màn ma trận, danh sách đề đã tạo, sao lưu/khôi phục. Theo giao diện v3. | Ada, Pixel | `docs/decisions/0007-*.md`, thư mục ảnh mẫu | ZaMinVo duyệt ảnh trước K3 |
| **K1** | Kiểu dữ liệu + hàm ma trận + đọc chương/mức độ từ .docx | Lin | `packages/core/src/schema.ts`, `packages/core/src/blueprint/*` (mới), `packages/core/src/import/docx.ts` + test | Unit test: rút đủ/thiếu câu, cùng seed ra cùng đề, không lặp câu; docx có/không có chương |
| **K2** | Nâng DB v3 → v4 + API lưu theo kho + sao lưu/khôi phục (phần dữ liệu) | Lin | `apps/web/src/teacher/storage.ts`, `apps/web/src/teacher/backup.ts` (mới) | Test nâng cấp từ DB v3 thật có câu, ảnh, ca thi, bài giấy → đủ số lượng; sao lưu rồi khôi phục ra dữ liệu giống hệt; tệp không chứa khóa ca thi |
| **K3** | Giao diện: chọn môn, tải vào kho, gán chương/mức độ hàng loạt, màn ma trận, danh sách đề | Pixel | `apps/web/src/teacher/TeacherApp.ts`, `apps/web/src/teacher/bank/*` (mới) | e2e: 2 môn, tải 2 đề, mỗi màn chỉ hiện dữ liệu đúng môn; tạo đề theo ma trận, in lại, cho thi lại |
| **K4** | Nút sao lưu/khôi phục | Pixel | `apps/web/src/teacher/bank/*` | e2e: sao lưu ở trình duyệt A, khôi phục ở trình duyệt B sạch |
| **K5** | Rà soát bảo mật tệp sao lưu (không lộ khóa, giới hạn kích thước khi khôi phục, chống tệp độc) | Kestrel | — | Báo cáo rà soát |
| **K6** | Kiểm thử toàn bộ + Cổng 2 | Rigel, Ada | — | 6 kiểm tra chuẩn + tiêu chí mục 5 |

**Thứ tự:** PR #47 merge → K0 → K1 → K2 → (K3, K4) → K5 → K6. Mỗi bước một PR nhỏ. Chấm phiếu S0–S2 chạy song song được; S3 chờ K3 xong.

## 5. Tiêu chí nghiệm thu

1. Nâng cấp từ dữ liệu v3: số câu, ảnh, ca thi, bài làm trước và sau bằng nhau; tất cả nằm trong "Kho chung".
2. Với 2 kho, không màn nào hiện câu/đề/báo cáo của kho kia; tìm trùng không so khác kho.
3. Ma trận: đề tạo ra đúng số câu từng ô; thiếu câu thì báo ô nào thiếu bao nhiêu; cùng seed ra cùng đề.
4. Đề đã tạo mở lại sau khi tải lại trang, in lại ra giống hệt.
5. Sao lưu → khôi phục ở trình duyệt sạch ra dữ liệu giống hệt (so từng bản ghi); tệp không chứa `teacher_token`/`key_string`; kết quả học sinh chỉ có khi đã tick.
6. 1.000 câu trong 5 kho: đổi môn ≤ 300 ms trên laptop tầm trung.
7. Phần giáo viên tăng ≤ 10 kB gzip; trang học sinh không đổi; không thêm thư viện.

## 6. Rủi ro và quay lui

- **Nâng DB không quay lại được trên trình duyệt đã nâng:** bản cũ mở DB v4 sẽ báo lỗi phiên bản. Giảm rủi ro: giữ nguyên store cũ; test nâng cấp trên dữ liệu thật trước khi merge; trước khi nâng, app hiện lời nhắc "Sao lưu trước" (dùng định dạng sao lưu cũ đơn giản nếu cần). Quay lui bằng một bản sửa tiến tới đọc lại store cũ, không phải bằng cách cài lại bản cũ.
- **Đổi kiểu `Question` (ADR 0002)** ảnh hưởng nhập, trộn, xuất, báo cáo: trường mới đều là tùy chọn trừ `bank_id`, gắn khi nạp.
- **Tệp sao lưu lớn** (nhiều ảnh): giới hạn 200 MB khi khôi phục, báo rõ nếu vượt.

## 7. Cần ZaMinVo quyết định

1. Mức độ: 3 mức Nhận biết / Thông hiểu / Vận dụng (theo chương trình 2018). Có cần thêm "Vận dụng cao" không? Đề xuất: không.
2. Kho đặt tên theo "Môn + Lớp + Năm học" (ví dụ "Toán 10 · 2026–2027"). Đồng ý?
3. Sao lưu mặc định **không** kèm kết quả học sinh. Đồng ý?
