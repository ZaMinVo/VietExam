## ADDED Requirements

### Requirement: Đóng phiên nhận ảnh khi xóa dữ liệu lớp
Ứng dụng SHALL ghi sổ mọi phiên nhận ảnh do trình duyệt tạo trước khi hiển thị mã QR, và khi xóa dữ liệu lớp SHALL đánh dấu và đóng mọi phiên đó, cảnh báo rõ nếu chưa đóng được.

#### Scenario: Ghi sổ trước khi hiển thị mã QR
- **WHEN** tạo phiên nhận ảnh trên relay thành công
- **THEN** ứng dụng ghi dòng `__omrScanSession__/<sessionId>` (không lưu khóa giải mã hay liên kết) và kiểm tra `__omrClearEpoch__` trong cùng giao dịch IndexedDB; nếu epoch đã đổi hoặc `join_url_base` khác origin thì đánh dấu `closeRequested: true`, không hiển thị mã QR và đóng phiên ngay.

#### Scenario: Xóa dữ liệu lớp nguyên tử
- **WHEN** giáo viên xác nhận xóa dữ liệu lớp
- **THEN** một giao dịch IndexedDB xóa `*/omrScans`, `*/omrRoster`, nhận khóa cũ `__omrActiveScanSession__` vào sổ rồi xóa khóa cũ, đánh dấu `closeRequested: true` cho mọi dòng sổ và tăng `__omrClearEpoch__`; nếu giao dịch lỗi thì dữ liệu lớp và phiên đang mở vẫn còn và hiển thị lỗi.

#### Scenario: Thẻ mở từ trước không ghi lại dữ liệu đã xóa
- **WHEN** thẻ B còn giữ phiếu hoặc danh sách lớp đọc từ trước lúc thẻ A xóa dữ liệu lớp, rồi thẻ B ghi (xóa một phiếu, thêm ảnh, nhận phiếu điện thoại, sửa danh sách SBD)
- **THEN** giao dịch ghi so `__omrClearEpoch__` với mốc thẻ B đã đọc và không ghi gì; thẻ B bỏ bản đang giữ, báo thay đổi vừa rồi chưa được lưu, và lần nhập sau đó lưu bình thường.

#### Scenario: Đóng song song và điều kiện gỡ sổ
- **WHEN** đóng các phiên cần đóng (hạn 4 giây mỗi phiên)
- **THEN** chỉ gỡ dòng sổ khi relay trả HTTP `200`, hoặc HTTP `404` với JSON `{"error":"not_found"}`; phản hồi lỗi khác (500, 404 HTML, mất mạng, quá giờ) giữ nguyên dòng trong sổ để thử lại khi mở app, khi có mạng lại, mỗi 30 giây và khi bấm "Thử đóng lại".

#### Scenario: Cảnh báo không tắt được ở mọi mục
- **WHEN** còn phiên đang đóng hoặc đóng lỗi sau khi xóa dữ liệu lớp
- **THEN** ứng dụng hiển thị banner không tắt được ở mọi mục, nêu số phiên chưa đóng và nút "Thử đóng lại", và không hiển thị thông báo thành công xanh (gồm cả `LiveView`). Khi mọi phiên đã đóng xong thì thông báo "Đã đóng mọi phiên nhận ảnh trên máy chủ.".

#### Scenario: Đóng hoặc xóa một phiên riêng lẻ
- **WHEN** giáo viên bấm "Đóng phiên" hoặc "Xóa phiên" ở một thẻ đang giữ S1 trong khi kho đang giữ S2
- **THEN** chỉ gỡ dòng sổ của S1 và chỉ xóa `__omrActiveScanSession__` nếu khóa này đang giữ S1; S2 vẫn còn sau khi tải lại.
