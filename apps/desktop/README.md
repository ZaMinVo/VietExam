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

Relay phải dùng HTTPS và có `app://vietexam` trong `ALLOWED_ORIGINS`.
