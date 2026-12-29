# Thiết kế

## Bố cục (mm, A4 dọc)
- 4 ô định vị góc như phiếu cũ. 9 ô mốc kiểm: x = 12, 105, 198 và y = 80, 148, 216 (phiếu cũ dùng x = 96). Cột giữa trống để mốc không lẫn với ô tô.
- Mã bố cục: cùng vị trí phiếu cũ, giá trị là mã mẫu 51–57.
- SBD x = 40 + 7c; mã đề x = 128 + 7c; y = 64 + 5,6d.
- Phần I: 4 cột, x(A) = 30, 65, 128, 163; bước ô 7 × 5,6.
- Phần II: mỗi câu 4 ý × 2 ô (Đ, S), bước 6,5 × 5,6.
- Phần III: mỗi câu 4 cột, bước 6 × 5,5; hàng "-" (chỉ cột 1), "," (cột 2–3), 0–9. Nhãn hàng in một lần cho mỗi nửa trang. Mẫu 57 xếp hai tầng (6 + 4 câu).
- Ô điểm tự luận (54, 55): x = 165 (nguyên 0–3) và x = 179 (lẻ 00, 25, 50, 75), y = 68 + 6,5i.
- Ô viết tay: 6 × 6 mm, y = 54–60, thẳng cột SBD và mã đề; bộ đọc không lấy mẫu vùng này.
- Không in thêm hình (kể cả logo) trong 10 mm quanh các mốc.

## Đọc
- Nhóm so sánh để phát hiện vết lạ: phần II lấy cả 8 ô của một câu (2 ô riêng lẻ không đủ để so).
- Ngưỡng "viền đậm bất thường" của mẫu mới là 1,12 (phiếu cũ giữ 1,2): ở 1,2, ảnh nén có 4/32 ca ô loá trắng ở phần II bị đọc là bỏ trống.
- Phần III: ghép chữ số các cột; cột trống ở đầu hoặc cuối được bỏ qua; trống ở giữa hoặc không thành số thì hỏi giáo viên.

## Số đo giả lập (mã nháp, không merge)
Nhánh `proto/thpt-layout`, 30 ảnh mỗi mẫu, mỗi ảnh đọc hai lần (gốc 1512×2016 và nén bằng đúng hàm của app). Không phải ảnh chụp phiếu in thật.
Kết quả đo ghi trong `tasks.md`, mục 0.

## Giới hạn đã biết
Phiếu nhiều ô làm ảnh nén 68 KB bị thu còn khoảng 750×1000; nhiều câu trả lời ngắn hơn bị hỏi lại (không đọc sai âm thầm). Nới lên 90 KB đỡ rõ rệt nhưng vượt `MAX_SCAN_BYTES` 128 KB của máy chủ trung gian sau khi mã hoá, nên để thành change riêng nếu đo trên điện thoại thật thấy cần.

## Thứ tự
Làm bằng TypeScript sau khi spec nền được merge, trước khi chuyển phần chấm phiếu sang Rust.
