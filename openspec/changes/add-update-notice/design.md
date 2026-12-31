# Thiết kế: báo có bản mới

## Nơi đặt

Đặt trong tiến trình chính của Electron: `app.getVersion()` cho phiên bản, `net.fetch` để gọi, `dialog` để báo, `shell.openExternal` để mở trang. Phần giao diện web không biết phiên bản app và app không có preload (`apps/desktop/src/main.ts:69-82`), nên cách này không phải mở thêm kênh giữa hai phần.

Phần so phiên bản và chọn bản phát hành là hàm thuần trong `updateCheck.ts`, kiểm được bằng test thường.

## Nguồn

`GET https://api.github.com/repos/ZaMinVo/VietExam/releases?per_page=20`, hạn chờ 10 giây, không kèm token.

Không dùng `/releases/latest`: v0.1.0 và v0.2.0 đều là pre-release nên địa chỉ này trả 404 (kiểm ngày 31/12/2026).

Chọn bản có phiên bản lớn nhất thỏa cả ba:

- không phải bản nháp;
- tag đúng dạng `vX.Y.Z`;
- có tệp cho máy đang chạy: `.dmg` trên macOS, `.exe` trên Windows, `.AppImage` trên Linux.

Bản được đánh dấu pre-release vẫn tính.

## An toàn

Dữ liệu từ GitHub là đầu vào không tin cậy. App không mở URL trong phản hồi mà tự ghép `https://github.com/ZaMinVo/VietExam/releases/tag/<tag>` từ tag đã kiểm. Hộp thoại không hiện ghi chú phát hành.

## Tần suất

GitHub giới hạn 60 lượt mỗi giờ cho một IP khi không đăng nhập, mà nhiều máy trong trường có thể chung IP. Lưu thời điểm kiểm gần nhất vào một tệp nhỏ trong thư mục `userData`. Ghi cả khi kiểm thất bại, để không gọi dồn. Tệp thiếu, hỏng hoặc có thời điểm ở tương lai thì coi như chưa kiểm.

Tự kiểm chỉ chạy trong bản đóng gói, không chạy khi phát triển, test hay ở bản Mac App Store (`process.mas`).

## Quay lui

Revert PR và phát hành bản mới. App đã cài vẫn hỏi GitHub tối đa mỗi ngày một lần; lỗi được bỏ qua.
