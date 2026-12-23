# VietExam cho iPhone/iPad (Capacitor)

Mới là khung dự án: **chưa build lần nào** vì máy chưa có Xcode.

- `npm --workspace=apps/mobile run sync`: build web rồi chép vào dự án iOS (không cần Xcode).

Cần Xcode (và tài khoản Apple Developer để ký):

1. `npx cap open ios`, build và chạy trên simulator/máy thật.
2. Kiểm `PrivacyInfo.xcprivacy` nằm trong bundle; chạy Xcode "Generate Privacy Report".
3. Thêm icon, màn khởi động, nhóm ký (Team) và provisioning profile.
4. Archive, TestFlight.

Việc còn lại trong mã (chưa làm): web chưa gọi plugin camera/filesystem/share, và trong app
địa chỉ mặc định là `capacitor://localhost` nên giáo viên phải tự nhập địa chỉ relay.
