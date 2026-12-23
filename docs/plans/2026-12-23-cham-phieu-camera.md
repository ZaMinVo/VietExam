# Kế hoạch: chấm phiếu trắc nghiệm bằng camera (Cổng 1 — ĐÃ DUYỆT)

- **Ngày:** 2026-12-23
- **Người lập:** Ada
- **Trạng thái:** ZaMinVo DUYỆT lúc 2026-12-23 20:55 ("Duyệt"). Chưa ai viết code.
- **Quyết định theo đề xuất mặc định (ZaMinVo duyệt chung, không đổi gì):** phiếu tối đa 50 câu A–D, SBD 6 chữ số, mã đề 3 chữ số; điện thoại gửi kèm ảnh nhỏ xám ≤ 60 KB, mã hóa; ZaMinVo sẽ in, tô, chụp 20–30 phiếu sau S1.
- **Thứ tự với việc khác:** PR #47 (giao diện v3) → kế hoạch lưu theo môn (`2026-12-23-kho-theo-mon.md`, chờ duyệt riêng) → S3 trở đi. S0–S2 chạy song song được vì chỉ đụng `packages/core/src/omr/` và ảnh mẫu.
- **Đối chiếu:** `VietExam` `main` `e976785`.
- **Yêu cầu của ZaMinVo (2026-12-23 20:29):** "Cho phép link bản desktop, web với điện thoại và dùng cam điện thoại hoặc trực tiếp cam từ laptop."

## 1. Kết quả người dùng cần

Giáo viên in phiếu trả lời của VietExam cho học sinh tô. Sau khi thu bài, giáo viên chấm bằng một trong ba cách:

1. **Camera laptop:** mở tab "Chấm phiếu" trên máy tính, đưa từng phiếu trước webcam, máy tự đọc.
2. **Điện thoại nối với máy tính:** máy tính hiện mã QR, điện thoại quét mã rồi thành máy chụp phiếu. Kết quả từng phiếu hiện ngay trên máy tính.
3. **Tải ảnh có sẵn:** chọn nhiều ảnh đã chụp và đọc một lượt.

Máy đọc ra số báo danh, mã đề và các câu đã tô. Câu nào máy không chắc (tô mờ, tô hai ô, tẩy xóa) được đánh dấu để giáo viên xác nhận. Kết quả đi vào đúng đường chấm bài giấy hiện có (`importPaperAnswers` → `analyze`), nên báo cáo, CSV và in PDF giữ nguyên.

## 2. Hiện trạng (đã xem code)

- Bài giấy hiện chỉ nhập bằng CSV gõ tay: `packages/core/src/import/paper.ts` (cột SBD, mã đề, 1..n; nhãn A–F).
- Đã có sẵn phần nối máy qua QR: `apps/web/src/teacher/live/` (`qr.ts` tự viết, `liveCrypto.ts` khóa AES-GCM để trong `#k=` của URL, `relayTeacherClient.ts`). Relay `apps/relay/src/server.ts` giới hạn 64 KB mỗi bài làm và 2 MB mỗi đề.
- Màn học sinh là chunk riêng, không tải antd. Đây là mẫu cho trang chụp trên điện thoại.
- Chưa có thư viện xử lý ảnh hay đọc QR nào. `apps/web/package.json` chỉ có antd, idb, react.

## 3. Quyết định kỹ thuật đề xuất (ghi lại ở ADR 0006 sau khi duyệt)

| Vấn đề | Đề xuất | Lý do |
|---|---|---|
| Nhận ô tô | **Tự viết bằng TypeScript** trong `packages/core/src/omr/`: chuyển ảnh xám, tìm 4 ô vuông đen ở góc phiếu, nắn phối cảnh, đo độ đậm từng ô. Không thêm thư viện. | Phiếu do chính VietExam in nên bố cục biết trước. Phần nặng chỉ là vài trăm dòng. OpenCV.js nặng khoảng 8–10 MB. |
| Phương án dự phòng | OpenCV.js tải lười, chỉ trên trang chụp. **Chỉ dùng nếu** bản tự viết không đạt tiêu chí ở mục 5. Thêm gói phải xin duyệt riêng. | Giữ đường lui mà không trả giá trước. |
| Xử lý ảnh ở đâu | **Ngay trên máy chụp** (điện thoại hoặc laptop). Điện thoại chỉ gửi kết quả đã đọc, kèm ảnh nhỏ xám của phiếu (≤ 60 KB) để giáo viên xem lại câu máy không chắc. | Ít dữ liệu qua mạng. Ảnh được mã hóa đầu-cuối như bài làm. |
| Nối điện thoại với máy tính | Dùng lại cơ chế QR + khóa trong `#k=` + relay của phần thi trực tiếp. Thêm một loại phiên "chấm phiếu" ở relay. | Đã kiểm thử, đã qua rà soát bảo mật. Không cần máy chủ mới. |
| Camera | `getUserMedia` (camera sau trên điện thoại, webcam trên laptop). Dự phòng: `<input type="file" accept="image/*" capture="environment">`, mở app camera của máy. | `getUserMedia` chỉ chạy trên HTTPS hoặc localhost. Cách dự phòng vẫn chạy khi trang mở qua http trong mạng LAN. |
| Mất mạng | Điện thoại lưu kết quả vào IndexedDB rồi gửi lại khi có mạng, giống hàng đợi bài làm của học sinh. | Lớp học hay chập chờn mạng. |
| Trang chụp trên điện thoại | Chunk riêng như `StudentApp`, không tải antd. | Nhẹ, mở nhanh trên máy yếu. |

## 4. Các bước, người phụ trách, cách kiểm tra

| Bước | Việc | Người | File được sửa | Kiểm tra |
|---|---|---|---|---|
| **S0** | ADR 0006 + ảnh mẫu phiếu A4 (40 và 50 câu) và 3 màn: "Chấm phiếu" trên laptop, trang chụp trên điện thoại, danh sách cần xác nhận. Ảnh theo giao diện đã chọn. | Ada, Pixel | `docs/decisions/0006-*.md`, thư mục ảnh mẫu | ZaMinVo duyệt ảnh trước S1 |
| **S1** | Bố cục phiếu (vị trí ô theo mm) + trang in phiếu từ app (in qua trình duyệt, ra PDF) | Lin (bố cục trong core), Pixel (trang in) | `packages/core/src/omr/layout.ts`, trang in mới trong `apps/web/src/teacher/` | Test bố cục; in thử ra PDF đúng A4 |
| **S2** | Bộ đọc phiếu: tìm góc, nắn ảnh, đọc SBD, mã đề, đáp án, độ tin cậy. Đầu ra là các `AttemptEvent` giống `importPaperAnswers`. | Lin | `packages/core/src/omr/*.ts` + test | Test với ảnh tổng hợp (xoay, nghiêng, tối, mờ) và bộ ảnh thật ở mục 6 |
| **S3** | Tab "Chấm phiếu" trên máy tính: webcam, tải nhiều ảnh, danh sách phiếu, xác nhận câu không chắc, đưa vào báo cáo | Pixel | `apps/web/src/teacher/scan/*` (mới), một dòng nối trong `TeacherApp.ts` | e2e Playwright dùng camera giả của Chromium phát ảnh phiếu mẫu |
| **S4** | Nối điện thoại: relay thêm phiên "chấm phiếu"; trang chụp trên điện thoại; hàng đợi khi mất mạng | Lin (relay), Pixel (trang điện thoại) | `apps/relay/src/*`, chunk mới `apps/web/src/scanner/*` | e2e 2 trình duyệt (máy tính + điện thoại giả lập); test relay; kiểm tra chunk điện thoại không có antd |
| **S5** | Rà soát bảo mật + HTTPS để camera chạy trên điện thoại | Kestrel | cấu hình Caddy/Compose nếu cần | Mở trang chụp qua HTTPS trên điện thoại thật; khóa không lọt ra relay hay log |
| **S6** | Kiểm thử toàn bộ + Cổng 2 | Rigel, Ada | — | Đủ 6 kiểm tra chuẩn + tiêu chí mục 5 |

**Thứ tự:** S0 → (S1 ∥ S2) → S3 → S4 → S5 → S6.
- S1 và S2 chỉ sửa `packages/core`, nên chạy song song được với việc giao diện PR #47/B–D.
- S3 sửa `TeacherApp.ts` nên phải đợi PR #47 merge, tránh xung đột.

## 5. Tiêu chí nghiệm thu

1. Trên bộ ảnh thật (mục 6), **≥ 99,5% ô đọc đúng**. Câu máy đọc sai mà không đánh dấu "không chắc": **0**.
2. SBD và mã đề đọc sai thì phiếu bị chặn lại chờ xác nhận, không lặng lẽ chấm theo mã đề sai.
3. Đọc một phiếu ≤ 1,5 giây trên laptop, ≤ 3 giây trên điện thoại tầm trung.
4. Ảnh chụp nghiêng đến 20°, xoay bất kỳ, đèn lớp học thường vẫn đọc được. Khi không thấy đủ 4 góc thì báo bằng chữ dễ hiểu.
5. Điện thoại mất mạng 5 phút vẫn chụp tiếp được; khi có mạng lại, đủ phiếu về máy tính, không trùng.
6. Chấm lại cùng một phiếu thì ghi đè, không ra hai bài.
7. Không thêm thư viện. Phần giáo viên tăng ≤ 15 kB gzip, tải lười chỉ khi mở tab "Chấm phiếu". Trang học sinh không đổi.
8. Ảnh phiếu và kết quả qua relay đều được mã hóa đầu-cuối; relay không lưu khóa.

## 6. Cần ZaMinVo quyết định hoặc cung cấp

1. **Số câu tối đa trên một phiếu:** đề xuất 50 câu, 4 lựa chọn A–D, SBD 6 chữ số, mã đề 3 chữ số. Đổi được.
2. **Gửi ảnh nhỏ của phiếu từ điện thoại về máy tính để xem lại?** Đề xuất: có (ảnh xám, ≤ 60 KB, mã hóa, xóa theo quy định giữ dữ liệu ở ADR 0005).
3. **Ảnh thật để kiểm thử:** sau S1 cần khoảng 20–30 phiếu in thật, tô bằng bút chì/bút bi, chụp bằng 2–3 điện thoại và webcam. Bot không tự in hay chụp được; Rigel sẽ gửi danh sách các kiểu phiếu cần có (tô mờ, tô 2 ô, tẩy, nhàu, thiếu sáng).
4. **Phiếu mẫu Bộ GD (phiếu thi THPT):** kế hoạch này chỉ đọc phiếu do VietExam in. Đọc phiếu của Bộ là việc riêng, khó hơn nhiều, chưa đưa vào.

## 7. Rủi ro

- **Camera trên điện thoại cần HTTPS.** Khi chạy trong LAN bằng http, trang chụp tự chuyển sang cách mở app camera (vẫn chạy, chỉ chậm hơn một thao tác). Bản triển khai thật dùng HTTPS qua Caddy có sẵn.
- **Độ chính xác phụ thuộc in ấn:** máy in mờ hoặc phóng to/thu nhỏ khi in. Trang in khóa tỉ lệ 100% và có hướng dẫn ngắn.
- **Không đạt tiêu chí 1 bằng bản tự viết:** dừng lại, báo ZaMinVo, xin duyệt OpenCV.js tải lười.

## 8. Quay lui

Mọi phần mới nằm trong thư mục mới và một tab mới. Tắt bằng cách bỏ dòng nối tab trong `TeacherApp.ts` và bỏ route relay mới. Dữ liệu cũ và đường CSV không đổi.
