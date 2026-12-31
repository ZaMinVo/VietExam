## ADDED Requirements

### Requirement: Địa chỉ máy chủ điền sẵn
Bản dựng app desktop và iOS SHALL điền sẵn địa chỉ máy chủ thi được chọn lúc build, mặc định `https://vietexam-web.netlify.app`, và giáo viên MUST sửa được địa chỉ đó.

#### Scenario: Dựng bình thường
- **WHEN** dựng app mà không đặt `VITE_DEFAULT_RELAY_URL`, rồi mở mục Thi online hoặc Quét bằng điện thoại
- **THEN** ô địa chỉ máy chủ có sẵn `https://vietexam-web.netlify.app`

#### Scenario: Giáo viên đổi địa chỉ
- **WHEN** giáo viên sửa ô thành một địa chỉ `https://` khác rồi tạo phiên
- **THEN** yêu cầu tạo phiên gửi tới địa chỉ vừa sửa, không gửi tới địa chỉ mặc định

#### Scenario: Đặt địa chỉ khác lúc build
- **WHEN** dựng app với `VITE_DEFAULT_RELAY_URL=https://relay.example.test`
- **THEN** ô địa chỉ có sẵn `https://relay.example.test`

#### Scenario: Đặt rỗng lúc build
- **WHEN** dựng app với `VITE_DEFAULT_RELAY_URL` được đặt là chuỗi rỗng
- **THEN** ô địa chỉ để trống

#### Scenario: Web trên trình duyệt
- **WHEN** mở bản web ở một địa chỉ `https://`
- **THEN** ô địa chỉ là chính địa chỉ đó, dù bản build có đặt `VITE_DEFAULT_RELAY_URL`

#### Scenario: Chỉ mở app
- **WHEN** mở app và chưa tạo hay kết nối phiên nào
- **THEN** app không gọi tới địa chỉ mặc định

#### Scenario: Máy chủ không trả lời
- **WHEN** tạo phiên mà địa chỉ mặc định không kết nối được
- **THEN** app báo lỗi kết nối, ô địa chỉ vẫn sửa được và kho câu hỏi không bị ảnh hưởng
