# add-thpt-answer-sheets

## Why
App chỉ in và chấm được phiếu 1–50 câu ABCD. Đề THPT mới và đề kiểm tra định kỳ có thêm phần Đúng/Sai, trả lời ngắn và tự luận.

## What Changes
- Bảy mẫu phiếu A4 mới, mã bố cục 51–57, phiếu riêng của VietExam (không phải mẫu của Bộ); SBD 6 số, mã đề 3 số.
- Đọc phiếu mới, nhập đáp án tay theo mã đề, chấm, xem lại, tải CSV.
- Phiếu 1–50 câu giữ nguyên bố cục và cách đọc.
- **Tương thích:** bản sao lưu có đề phiếu giấy ghi `version` 2; bản app cũ sẽ từ chối tệp đó. Tệp không có đề phiếu giấy vẫn ghi version 1.

## Capabilities
### New Capabilities
- `exam-sheet-reading`: bố cục và đọc bảy mẫu.
- `paper-exam-grading`: đề chỉ có đáp án, chấm điểm, CSV, lưu và sao lưu.
- `paper-exam-screens`: in, nhập đáp án, quét, xem lại.

### Modified Capabilities
- `stored-data`: tệp sao lưu có đề phiếu giấy dùng `version` 2, thêm `paperExams`; `restoreBackup` trả danh sách đề phiếu giấy bị bỏ qua; `replace` giữ kho còn đề phiếu giấy.

## Không làm
Nhập Word phần II, III; trộn và xuất đề ba phần; phân tích câu hỏi; phiếu nửa trang; tự chọn số câu; in logo lên phiếu; đổi giới hạn ảnh 68 KB hay giao thức máy chủ trung gian; thêm thư viện.

## Impact
- Dữ liệu học sinh: số báo danh, câu trả lời và điểm lưu trên máy giáo viên; không lưu ảnh; không thêm dữ liệu gửi ra ngoài.
- Chấm điểm: thêm cách tính mới; cách chấm phiếu cũ không đổi.
- Xuất tệp: thêm một CSV điểm mới.
