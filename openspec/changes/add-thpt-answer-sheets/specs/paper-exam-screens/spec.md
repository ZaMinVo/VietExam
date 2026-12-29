## ADDED Requirements

### Requirement: In phiếu theo mẫu
Màn in SHALL cho chọn phiếu 1–50 câu như hiện nay hoặc một trong bảy mẫu, ghi rõ số câu từng phần, và in đúng một tờ A4 ở tỉ lệ 100%.

#### Scenario: Chọn mẫu Toán
- **WHEN** chọn mẫu 51 và in
- **THEN** bản in là phiếu mẫu 51, có ô viết tay trên số báo danh và mã đề

### Requirement: Nhập đáp án tay
Giáo viên SHALL nhập đáp án ba phần cho từng mã đề 3 số; thiếu ô hoặc đáp án ngắn không hợp lệ thì MUST không lưu và chỉ rõ ô.

#### Scenario: Thiếu một ý
- **WHEN** bỏ trống ý c của câu 2 phần II rồi lưu
- **THEN** không lưu, báo "Phần II câu 2 ý c"

#### Scenario: Trùng mã đề
- **WHEN** thêm mã đề đã có
- **THEN** không thêm, báo trùng

### Requirement: Quét và xem lại
Ô nghi ngờ MUST được giáo viên xác nhận trước khi chấm; phiếu khác mẫu của đề hoặc mã đề chưa có đáp án MUST bị chặn kèm lý do. Với mẫu có ô tự luận, giáo viên SHALL sửa hoặc nhập được điểm trên màn xem lại.

#### Scenario: Sai mẫu
- **WHEN** đề dùng mẫu 51 mà quét mẫu 52
- **THEN** không chấm, báo sai mẫu

#### Scenario: Quét lại cùng SBD
- **WHEN** SBD đã có kết quả
- **THEN** hỏi trước khi thay kết quả cũ

### Requirement: Báo khi khôi phục
Sau khi gộp, màn khôi phục MUST liệt kê tên các đề phiếu giấy không được nhập điểm vì mẫu hoặc đáp án trong tệp khác trên máy. Trước khi thay thế, hộp xác nhận MUST nói rõ đề phiếu giấy chưa có kết quả và không có trong tệp sẽ bị xoá; với tệp version 1 thì nói đề phiếu giấy được giữ nguyên.

#### Scenario: Gộp có đề bị bỏ qua
- **WHEN** gộp một tệp có hai đề khác đáp án với bản trên máy
- **THEN** màn khôi phục hiện cảnh báo có tên hai đề đó

#### Scenario: Xác nhận thay thế
- **WHEN** chọn thay thế bằng tệp version 2
- **THEN** hộp xác nhận nói đề phiếu giấy chưa có kết quả và không có trong tệp sẽ bị xoá

### Requirement: Đồng bộ khi khôi phục và mở nhiều thẻ
Khi dữ liệu đề phiếu giấy được khôi phục trong lúc màn hình đang mở, các ô đáp án MUST cập nhật theo bản mới nhất trong kho. Mọi thao tác lưu hoặc xoá đáp án, xoá hoặc ghi nhận kết quả MUST đọc bản mới nhất trong kho trong cùng một giao dịch và chỉ áp dụng phần thay đổi; nếu đề hoặc đáp án đang sửa đã bị thay đổi ở nơi khác thì MUST không ghi đè, báo cảnh báo tiếng Việt và tải lại dữ liệu mới nhất.

#### Scenario: Thay thế khi màn phiếu đang mở
- **WHEN** khôi phục kiểu thay thế với đáp án mới trong lúc màn phiếu đang mở
- **THEN** ô đáp án hiển thị giá trị mới và bấm lưu không ghi đè bằng bản cũ

#### Scenario: Thẻ khác đã thêm điểm
- **WHEN** thẻ B đã thêm kết quả vào đề còn thẻ A bấm lưu đáp án cùng đề
- **THEN** kết quả của thẻ B vẫn được giữ nguyên

#### Scenario: Thẻ khác đã đổi đáp án
- **WHEN** thẻ B đã thay đổi đáp án hoặc xoá đề còn thẻ A bấm lưu bản cũ
- **THEN** không ghi đè, báo đề đã thay đổi ở nơi khác và tải lại bản mới nhất
