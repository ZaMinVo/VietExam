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
