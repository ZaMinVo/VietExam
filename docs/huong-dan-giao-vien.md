# Hướng dẫn giáo viên (VietExam 0.3.0, thử nghiệm)

Đây là bản thử nghiệm. **Luôn rà lại kết quả chấm trước khi công bố điểm**, và xuất báo cáo, sao lưu sau mỗi đợt kiểm tra.

## 1. Cài đặt (Mac Apple Silicon, macOS 13 trở lên)

Làm theo mục "Cài đặt và mở lần đầu" trong [ghi chú phát hành 0.3.0](releases/0.3.0.md). App chưa được Apple ký nên lần đầu macOS sẽ chặn.

Đang dùng bản cũ thì **sao lưu trước** (mục 7), rồi mới cài đè.

## 2. Chuẩn bị tệp đề

Vào **Tải đề lên**, kéo thả tệp `.docx` (tối đa 20 MB) hoặc `.csv` (tối đa 10 MB). Tệp `.doc`, `.docm` hoặc có macro bị từ chối.

**Tệp Word:**

- Mỗi câu bắt đầu bằng "Câu 1." hoặc "Câu 1:", đánh số liên tục. Gõ số tay, không dùng đánh số tự động của Word.
- Đúng bốn phương án A, B, C, D, không đặt trong bảng.
- Đáp án đúng: **gạch chân** chữ cái phương án, hoặc lập bảng đáp án ở cuối tệp. In đậm, tô màu hay dòng "Đáp án: B" không được nhận.
- Có thể ghi mức độ sau số câu, ví dụ "Câu 3 (TH).", và dòng "Chương 2: …" trước nhóm câu.
- Phần tự luận và các phần II trở đi chưa hỗ trợ.

**Tệp CSV:** cần tối thiểu các cột `question`, `A`, `B`, `answer`. Trong app có nút **Nhập dữ liệu mẫu** để xem thử.

Nhập xong, xem mục **Cần xem lại** (cảnh báo) và **Câu bị trùng** trước khi trộn.

## 3. Trộn đề

1. Vào **Trộn đề**, chọn câu (hoặc tạo đề theo ma trận Chương × Mức độ).
2. Chọn số mã đề (1 đến 20), bấm **Trộn đề thử**.
3. Tải tệp đề và **bảng đáp án (.docx)**. Giữ bảng đáp án riêng, không gửi cho học sinh.

## 4. Thi giấy

1. Vào **In & chấm phiếu** → **In phiếu A4** (phiếu tối đa 50 câu).
2. In khổ A4, **tỉ lệ 100%** (tắt "Vừa khít trang / Fit to page"). Phải còn đủ 4 ô vuông đen ở góc và 9 ô mốc nhỏ.
3. Học sinh tô kín một ô mỗi dòng, gồm số báo danh và mã đề.
4. Đưa ảnh phiếu vào bằng một trong ba cách: chọn tệp ảnh (PNG, JPG), dùng camera máy, hoặc **Nhận ảnh từ điện thoại** (quét mã QR, cần mạng; chụp xong bấm **Đóng phiên**).
5. Chọn đề ở **Chấm theo đề**. Muốn biết ai thiếu bài thì dán danh sách số báo danh vào **Đối chiếu SBD**.
6. **Xác nhận** từng phiếu bị đánh dấu, rồi bấm **Chuyển … phiếu sang Báo cáo**.

Độ chính xác đọc phiếu **chưa được đo trên phiếu in thật**. Hãy đối chiếu một số phiếu với bản giấy, nhất là phiếu chụp nghiêng hoặc thiếu sáng.

## 5. Thi trên thiết bị (online)

**Chỉ dùng thử, chưa dùng cho kỳ thi thật.** Máy chủ thử đặt tại Singapore, chưa được thử tải với cả lớp.

1. Vào **Mở phiên (QR)**, đặt tên bài, thời gian mở và mã đề phát. App desktop điền sẵn địa chỉ máy chủ thử.
2. Bấm **Tạo phiên trực tiếp**, rồi **Mở màn chiếu** để học sinh quét mã QR.
3. Hết giờ, bấm **Đóng phiên** và xem **Báo cáo phiên online**.

Giữ máy giáo viên có mạng và luôn có phương án thi giấy dự phòng.

## 6. Báo cáo

**Báo cáo phiên online** và **Báo cáo bài giấy** cho phép **Xuất CSV** (theo câu, theo học sinh), **Xuất HTML** và **In / Lưu PDF**.

## 7. Sao lưu và khôi phục

Dữ liệu nằm trên máy của thầy cô. Mất máy hoặc xóa dữ liệu app là mất, nếu không có tệp sao lưu.

1. Bấm **Sao lưu / Khôi phục** → **Tải tệp sao lưu (.vietexam)**.
2. Muốn chuyển cả bài làm, phiếu đã quét và danh sách lớp thì chọn **Kèm kết quả bài làm của học sinh** (mặc định tắt).
3. Ở máy nhận: **Chọn tệp sao lưu**, xem trước, chọn **Gộp** (giữ dữ liệu đang có) hoặc **Thay thế** (ghi đè kho, câu hỏi và đề).

**Lưu ý:**

- Tệp có kèm kết quả chứa dữ liệu học sinh và **không được mã hóa**. Ai có tệp đều đọc được: giữ kín, không gửi qua nhóm chung.
- Ảnh phiếu trong tệp chỉ là ảnh thu nhỏ, không có ảnh gốc.
- **App 0.2.0 trở về trước mở tệp sao lưu mới sẽ bỏ phiếu đã quét và danh sách lớp mà không báo gì.** Cập nhật app ở máy nhận trước khi khôi phục.
- Tệp sao lưu **tạo bằng** 0.2.0 cũng không có phiếu đã quét và danh sách lớp. Sau khi nâng lên 0.3.0, hãy sao lưu lại.

## 8. Xóa dữ liệu lớp

Sau khi đã xuất báo cáo và không cần giữ bài nữa, bấm **Xóa dữ liệu lớp** → **Xác nhận xóa dữ liệu lớp**. Hai nút xóa phạm vi khác nhau: nút ở **Thi giấy → In & chấm phiếu** chỉ xóa phiếu đã quét và danh sách lớp, **không** xóa phiên và bài thi online. Muốn xóa cả bài thi online, bấm nút ở **Mở phiên (QR)**; nút này xóa cả phiếu đã quét. Nếu app báo chưa xóa được trên máy chủ thì làm lại khi có mạng. Kho câu hỏi và đề được giữ lại. App nhắc khi có phiên thi lưu quá 180 ngày.

## 9. Cập nhật app

App desktop báo khi có bản mới (**Trợ giúp → Kiểm tra bản mới…**) và chỉ mở trang tải, không tự cài. Bản 0.2.0 trở về trước không báo.
