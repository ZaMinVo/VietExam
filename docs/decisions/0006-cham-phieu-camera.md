# ADR 0006: Chấm phiếu trắc nghiệm bằng camera

- Ngày: 2026-12-24 · Trạng thái: Chấp nhận (kế hoạch `2026-12-23-cham-phieu-camera.md` đã duyệt; ZaMinVo giao Ada tự quyết 24/12)

## Quyết định
1. Bộ đọc phiếu tự viết bằng TypeScript trong `packages/core/src/omr/`, không thêm thư viện. OpenCV.js chỉ là dự phòng, phải xin duyệt riêng.
2. Phiếu VietExam: A4, tối đa 50 câu A–D, SBD 6 chữ số, mã đề 3 chữ số, 4 ô định vị đen ở góc, có mã nhận dạng bố cục.
3. Xử lý ảnh ngay trên máy chụp. Điện thoại gửi kết quả + ảnh xám ≤ 60 KB, mã hóa đầu-cuối qua relay (dùng lại QR + `#k=` của thi trực tiếp, thêm loại phiên "chấm phiếu").
4. Camera: `getUserMedia`; dự phòng `<input type="file" accept="image/*" capture="environment">`.
5. Câu không chắc (mờ, 2 ô, tẩy) và SBD/mã đề không chắc luôn chờ giáo viên xác nhận. Kết quả đi vào `importPaperAnswers` → `analyze` như CSV.
6. Trang chụp trên điện thoại là chunk riêng, không antd. Phần giáo viên tải lười, ≤ 15 kB gzip thêm vào chunk chính.

## Bỏ qua so với kế hoạch
- S0 (ảnh mẫu 3 màn chờ duyệt) được bỏ: ZaMinVo giao Ada tự quyết 24/12; giao diện theo phong cách v3 hiện có.
- Tiêu chí ≥ 99,5% trên phiếu thật chỉ xác nhận được khi ZaMinVo cung cấp 20–30 ảnh phiếu thật. Trước đó chỉ kiểm bằng ảnh tổng hợp → Cổng 2 tối đa "Ready with conditions".

## Hệ quả
Thêm route relay mới và tab mới; tắt được bằng cách bỏ dòng nối tab và route. Dữ liệu cũ và đường CSV không đổi.
