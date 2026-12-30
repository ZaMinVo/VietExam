# Việc cần làm

Chủ dự án duyệt ngày 30/12/2026. Mục 1.2 đến 1.4 cần tài khoản thật: làm sau, không chặn phần kiểm tại máy. Người viết mã không sửa test do Bảo viết. File, tiêu chí và lệnh kiểm của từng bước nằm trong bản kế hoạch.

## 1. Duyệt và thử nghiệm

- [x] 1.1 Chủ dự án duyệt change, thư viện và trả lời các câu hỏi mở.
- [ ] 1.2 Chủ dự án tạo tài khoản và project thử; An ghi hướng dẫn từng bước.
- [ ] 1.3 An và Hùng thử SSE 45 phút, cách cắt luồng, thân 2 MiB, IP, header và nhật ký trên project thử.
- [ ] 1.4 An ghi kết quả vào ADR; dừng lại hỏi chủ dự án nếu có mục không đạt.

## 2. Test hợp đồng

- [ ] 2.1 Bảo viết giao diện đích và đích relay trong tiến trình.
- [ ] 2.2 Bảo viết kịch bản tạo phiên, nộp, đọc, kéo, ack, công bố, đóng, xóa.
- [ ] 2.3 Bảo viết kịch bản giới hạn, dung lượng, CORS, SSE, hết hạn.
- [ ] 2.4 Bảo thêm đích Supabase tại máy và đích ảnh Docker (đích Docker bỏ qua, có ghi lý do, các kịch bản cần đổi giờ, đổi hạn mức hoặc đọc kho).

## 3. Cơ sở dữ liệu

- [ ] 3.1 Hùng viết migration cho schema, bảng, vai trò và quyền.
- [ ] 3.2 Hùng viết hàm SQL cho kiểm quyền, giới hạn, tạo phiên và nộp bài.
- [ ] 3.3 Hùng viết hàm SQL cho thao tác giáo viên, đếm trực tiếp và dọn theo lịch.
- [ ] 3.4 Bảo viết test quyền SQL và test ghi đồng thời.

## 4. Supabase Edge Function

- [ ] 4.1 Hùng viết kiểm chữ ký, định tuyến, đọc thân có giới hạn và lỗi.
- [ ] 4.2 Hùng viết các thao tác `/v1` không phải SSE.
- [ ] 4.3 Hùng viết luồng đếm theo đoạn.

## 5. Netlify và web

- [ ] 5.1 Hùng viết cổng: ký, băm IP, CORS, đổi lỗi nền tảng.
- [ ] 5.2 Hùng viết phần nối đoạn SSE và cắt bằng lỗi.
- [ ] 5.3 Trang viết `netlify.toml`: build, header, đường dẫn dự phòng, 404 tài nguyên.
- [ ] 5.4 Trang sửa `subscribeLiveCounts` để nối lại sau khi luồng kết thúc êm.
- [ ] 5.5 Trang cập nhật trang quyền riêng tư; An cập nhật `SECURITY.md` và `README.md`.

## 6. Triển khai và quay lui

- [ ] 6.1 An thêm job CI cho test với Supabase tại máy.
- [ ] 6.2 An thêm quy trình triển khai chạy tay, có bước chủ dự án xác nhận.
- [ ] 6.3 An viết sổ tay vận hành: đặt biến, thay khóa, theo dõi hạn mức, quay lui.

- [ ] 6.4 Trước khi thi thật (bắt buộc): điền email liên hệ về quyền riêng tư; hỏi tư vấn luật về dữ liệu đặt ở Singapore.

## 7. Nghiệm thu

- [ ] 7.1 Bảo chạy tải 60 học sinh trên bản thử với đề chữ và đề 2 MiB.
- [ ] 7.2 Bảo kiểm bản cũ của app desktop, web, quét phiếu và chế độ mất mạng với bản thử.
- [ ] 7.3 An và Bảo tập quay lui sang Docker.
- [ ] 7.4 Chủ dự án xem kết quả và quyết định có đưa lên bản thật không.
