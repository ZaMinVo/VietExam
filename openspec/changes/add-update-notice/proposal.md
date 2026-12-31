# Báo có bản mới trong app desktop

Trạng thái: chờ ZaMin duyệt.

## Why

Giáo viên dùng app desktop không biết khi có bản mới. App chưa ký Apple và `apps/desktop/electron-builder.yml` đặt `publish: null`, nên chưa tự tải và cài đè đúng cách được. App vẫn có thể báo có bản mới và mở trang tải mà không cần thư viện mới.

## What Changes

- App desktop kiểm danh sách bản phát hành công khai trên GitHub khi mở, tối đa một lần mỗi 24 giờ.
- Có bản mới hơn cho đúng hệ điều hành thì hiện hộp thoại với nút "Mở trang tải" và "Để sau".
- Thêm menu "Trợ giúp", có mục "Kiểm tra bản mới…".
- Trang quyền riêng tư nói rõ app gọi GitHub và GitHub thấy địa chỉ IP.

Không làm:

- Không tự tải, tự cài hay tự khởi động lại.
- Không thêm thư viện, chứng chỉ hay ký app. Muốn tự cài đè phải mở change khác, sau khi ZaMin duyệt thư viện cập nhật và chứng chỉ Apple.
- Không áp dụng cho web, iOS và bản Mac App Store.
- Không tạo tag hay release.

## Capabilities

### Modified Capabilities

- `desktop-shell`: thêm kiểm bản mới và mở trang tải.

## Impact

- Mã: `apps/desktop/src/main.ts`, một tệp mới `apps/desktop/src/updateCheck.ts`, `apps/web/public/privacy.html`.
- Dữ liệu học sinh: không. Yêu cầu tới GitHub không kèm dữ liệu giáo viên, học sinh hay mã máy; GitHub thấy IP và thông tin kết nối thông thường.
- Chấm điểm: không. Xuất tệp: không.
- Bản 0.2.0 trở về trước không có tính năng này, nên người dùng cũ phải được báo bằng cách khác một lần.
- Thư viện mới: không.
