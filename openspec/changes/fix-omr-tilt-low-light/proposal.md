# fix-omr-tilt-low-light

## Why
Ảnh chụp nghiêng từ 35° bị từ chối vì ô định vị gần to hơn ô xa quá 2,5 lần. Ảnh thiếu sáng làm hạt nhiễu bị đọc thành vết chì, nên gần như mọi ô bị hỏi lại.

## What Changes
- Cho phép ô định vị lớn nhất gấp 4 lần ô nhỏ nhất.
- Làm mượt ảnh nhiễu trước khi đọc; ảnh sạch giữ nguyên.
- Thêm `npm run bench:external` để đọc mẫu phiếu của một bộ công khai (không chép ảnh vào repo).

Không đổi đặc tả, bố cục phiếu, cách chấm hay dữ liệu lưu.
