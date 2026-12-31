# VietExam cho iPhone/iPad (Capacitor)

Dự án iOS đã đủ cấu hình nhưng **chưa build lần nào** vì máy chưa có Xcode.

## Đã làm được không cần Xcode

- `npm --workspace=apps/mobile run sync`: build web rồi chép vào dự án iOS.
- `node apps/mobile/scripts/make-assets.mjs`: dựng lại AppIcon, splash từ `apps/web/public/icons`.
- `Info.plist` có lời xin quyền camera và thư viện ảnh bằng tiếng Việt.
- `PrivacyInfo.xcprivacy` (không theo dõi, không thu thập dữ liệu) đã nằm trong dự án.

## Còn cần Xcode

1. Cài Xcode (miễn phí, tải hàng chục GB; cần người dùng đồng ý).
2. `cd apps/mobile && npx cap open ios`, đợi Xcode tải các gói Swift.
3. Chọn simulator, Run. Thử: nhập đề, trộn, chọn tệp, in, camera.
4. Product > Archive, rồi "Generate Privacy Report" và đối chiếu với `PrivacyInfo.xcprivacy`.

## Còn cần Apple Developer (trả phí hằng năm)

1. Target App > Signing & Capabilities: chọn Team, đăng ký bundle id `vn.vietexam.app`.
2. Chạy trên iPhone/iPad thật (tài khoản miễn phí cũng chạy thử được, hồ sơ hết hạn sau vài ngày).
3. Điền App Privacy trên App Store Connect, chụp ảnh màn hình, Archive > TestFlight > nộp duyệt.

## Còn trong mã web

Web chưa gọi plugin camera/filesystem/share.

## Địa chỉ máy chủ thi

`sync` điền sẵn `https://vietexam-web.netlify.app` (máy chủ bản thử, chỉ dùng dữ liệu giả)
vào ô địa chỉ máy chủ; giáo viên vẫn sửa được. Muốn địa chỉ khác, đặt
`VITE_DEFAULT_RELAY_URL` trước khi chạy `sync`; đặt chuỗi rỗng thì ô để trống.
Trên Windows, `set VITE_DEFAULT_RELAY_URL=` là xóa biến chứ không đặt rỗng.
