# VietExam desktop (Electron)

Vỏ bọc `apps/web/dist`, phục vụ qua `app://vietexam`. **Chưa có chứng chỉ: mọi bản dựng đều không ký.**

| Lệnh (trong `apps/desktop`) | Kết quả |
|---|---|
| `npm run pack:mac` | `release/mac-arm64/VietExam.app` |
| `npm run dist:mac` / `dist:win` / `dist:linux` | gói cho V-Launcher |
| `npm run dist:mas` | Mac App Store (cần chứng chỉ và provisioning profile) |
| `npm run test:e2e` | Playwright mở Electron và chạy luồng giáo viên |

Sau `npm ci --ignore-scripts` cần tải Electron một lần: `node node_modules/electron/install.js`.

Vỏ desktop không dùng service worker: đăng ký của web bị từ chối trên `app://` và được bỏ qua êm, tệp đã nằm trong gói.

Entitlements nằm trong `build/` (là mã nguồn). Bản `mas` xin thêm quyền in để in báo cáo.

## Thử App Sandbox tại máy (không cần chứng chỉ)

`npm run pack:sandbox` đóng gói bản `mas`, ký ad-hoc bằng `scripts/sign-adhoc.sh`, rồi
`open release/mas-arm64/VietExam.app`. Script gắn một TeamID giả cho app group; bản nộp store lấy
TeamID thật từ chứng chỉ, và **chưa được thử** với chữ ký thật.

Cần điều khiển bằng Playwright/CDP thì ký lại với `VIETEXAM_AUTOMATION=1` (thêm `network.server`,
chỉ cho bản thử) và mở với `--args --remote-debugging-port=4200`.

macOS tạo `~/Library/Containers/vn.vietexam.app` và
`~/Library/Group Containers/ADHOCTEST0.vn.vietexam.app`; xóa sau khi thử.

Relay phải dùng HTTPS và có `app://vietexam` trong `ALLOWED_ORIGINS`.
