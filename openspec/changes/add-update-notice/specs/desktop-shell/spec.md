## ADDED Requirements

### Requirement: Kiểm bản mới
App desktop đã đóng gói SHALL tự kiểm bản phát hành mới khi mở, tối đa một lần mỗi 24 giờ, và không làm chậm hay chặn việc dùng app.

#### Scenario: Có bản mới
- **WHEN** app 0.2.0 mở và GitHub có `v0.2.1` kèm tệp cho hệ điều hành đang chạy
- **THEN** app hiện hộp thoại ghi phiên bản đang dùng, phiên bản mới, nút "Mở trang tải" và "Để sau"

#### Scenario: Bản mới là pre-release
- **WHEN** bản lớn hơn được đánh dấu pre-release
- **THEN** app vẫn báo bản đó

#### Scenario: Đang dùng bản mới nhất
- **WHEN** không có bản nào lớn hơn bản đang dùng
- **THEN** lần tự kiểm không hiện gì

#### Scenario: So theo số
- **WHEN** app là 0.9.0 và GitHub có `v0.10.0`
- **THEN** app coi `0.10.0` là bản mới hơn

#### Scenario: Bản không dùng được
- **WHEN** bản lớn hơn là bản nháp, có tag không đúng dạng `vX.Y.Z`, hoặc không có tệp cho hệ điều hành đang chạy
- **THEN** app bỏ qua bản đó

#### Scenario: Đã kiểm trong 24 giờ
- **WHEN** mở lại app khi lần kiểm trước chưa quá 24 giờ
- **THEN** app không tự gọi GitHub

#### Scenario: Tự kiểm bị lỗi
- **WHEN** mất mạng, quá 10 giây, bị giới hạn lượt gọi hoặc phản hồi sai định dạng
- **THEN** app không hiện lỗi và vẫn dùng bình thường

#### Scenario: Bản không tự kiểm
- **WHEN** app chạy ở chế độ phát triển hoặc là bản Mac App Store
- **THEN** app không tự gọi GitHub

### Requirement: Kiểm bản mới theo yêu cầu
Menu "Trợ giúp" SHALL có mục "Kiểm tra bản mới…" chạy ngay, không phụ thuộc hạn 24 giờ; bản Mac App Store không có mục này.

#### Scenario: Không có bản mới
- **WHEN** giáo viên bấm mục này và đang dùng bản mới nhất
- **THEN** app báo đang dùng bản mới nhất kèm số phiên bản

#### Scenario: Không kiểm được
- **WHEN** giáo viên bấm mục này khi mất mạng hoặc GitHub trả lỗi
- **THEN** app báo chưa kiểm được và gợi ý thử lại sau

### Requirement: Mở trang tải
App SHALL chỉ mở trang phát hành của VietExam trong trình duyệt khi giáo viên bấm "Mở trang tải", và MUST không tự tải hay cài.

#### Scenario: Bấm mở trang tải
- **WHEN** giáo viên bấm "Mở trang tải" cho `v0.2.1`
- **THEN** trình duyệt mở `https://github.com/ZaMinVo/VietExam/releases/tag/v0.2.1`

#### Scenario: Bấm để sau
- **WHEN** giáo viên bấm "Để sau"
- **THEN** không mở gì, và app không tự hỏi lại trong 24 giờ

#### Scenario: Phản hồi chứa địa chỉ lạ
- **WHEN** `html_url` trong phản hồi trỏ sang trang khác
- **THEN** app không dùng địa chỉ đó

### Requirement: Riêng tư khi kiểm bản mới
Yêu cầu kiểm bản mới MUST không chứa dữ liệu giáo viên, dữ liệu học sinh hay mã định danh máy.

#### Scenario: Nội dung yêu cầu
- **WHEN** app gọi GitHub
- **THEN** yêu cầu là `GET` tới danh sách bản phát hành, không có thân, token hay cookie
