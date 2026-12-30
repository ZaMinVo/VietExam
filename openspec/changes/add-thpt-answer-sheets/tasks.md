## 0. Đã làm (khảo sát, mã nháp bỏ đi)
- [x] 0.1 Đối chiếu số liệu: cấu trúc và điểm THPT khớp một bản chép QĐ 764 trên trang pháp luật tư nhân; chưa lấy được bản gốc của Bộ và phụ lục phiếu CV 1239.
- [x] 0.2 Thử bố cục bảy mẫu và giả lập đọc: cả bảy vừa A4; ảnh gốc tự đọc 100%, ảnh nén 68 KB tự đọc 97,7–100% (riêng mẫu 57: 85,3%, phần còn lại bị hỏi lại); 0 ô, SBD, mã đề đọc sai mà không hỏi; 0 ảnh bị từ chối.

- [x] 0.3 Thêm ô viết tay, đổi tiêu đề mẫu 53; giả lập lại với chữ viết trong ô: ảnh gốc tự đọc 100%, ảnh nén 68 KB 97,5–100% (mẫu 57: 85,6%); 0 đọc sai mà không hỏi; 0 ảnh bị từ chối.

## 1. Test (người kiểm thử)
- [ ] 1.1 Test theo Scenario của `exam-sheet-reading` và fixture ảnh.
- [ ] 1.2 Test theo Scenario của `paper-exam-grading`.

## 2. Lõi
- [x] 2.1 `examSheetLayout`, `EXAM_TEMPLATES`, khai báo `exports` cho `./omr/grade` và `./export/paper-csv`.
- [x] 2.2 `readExamSheet`, mã `WRONG_SHEET`.
- [x] 2.3 `omr/grade.ts`, CSV.
- [x] 2.4 Lưu và sao lưu version 2.
- [x] 2.5 Gộp giữ đáp án trên máy, báo tên đề không nhập điểm.
- [x] 2.6 Gộp khi trùng đáp án mà máy đã có bài chấm: báo tên đề và số bài không được nhập.
- [x] 2.7 Thay thế khi máy đã có bài chấm: báo tên đề và số bài không được nhập, cùng cách tính với gộp.

## 3. Giao diện
- [x] 3.1 In theo mẫu.
- [x] 3.2 Nhập đáp án.
- [x] 3.3 Quét, xem lại, bảng điểm.

## 4. Kiểm chứng
- [ ] 4.1 E2E và đo độ chính xác.
- [ ] 4.2 In 20–30 phiếu, tô tay, ít nhất 2 điện thoại; chưa có thì ghi "thử nghiệm".
