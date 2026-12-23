# ADR 0007 — Release web, desktop, iPhone/iPad

- Ngày: 2026-12-23 22:15 · Trạng thái: **Đã duyệt** (ZaMinVo: "Duyệt các đề xuất")
- Kế hoạch: `docs/plans/2026-12-23-release-da-nen-tang.md`, `docs/plans/2026-12-23-kho-theo-mon.md`

## Quyết định

1. Nơi phát hành: App Store (iOS/iPadOS), Mac App Store, V-Launcher (Windows x64, macOS arm64, Linux x64). Android dùng PWA.
2. Thêm thư viện (ngoài ADR 0001, đã duyệt): Electron + electron-builder (`apps/desktop`); Capacitor core/cli/ios/camera/filesystem/share (`apps/mobile`). Không thêm `@capacitor/android`.
3. Kho theo môn: 3 mức độ (Nhận biết, Thông hiểu, Vận dụng); tên kho "Môn Lớp · Năm học"; file sao lưu mặc định không kèm kết quả học sinh.

## Ủy quyền tạm (đến 2026-12-24 07:00)

ZaMinVo giao Ada tự quyết mọi việc, với 2 điều kiện: **an toàn cho máy** và **không tốn kinh phí**. Ada áp dụng như sau:
- Không mua, không đăng ký tài khoản trả phí (Apple Developer, chứng chỉ ký, máy chủ, tên miền).
- Không cài phần mềm hệ thống (Xcode, Rust, Android SDK, Homebrew). Không ghi ra ngoài repo/worktree của bot: cache Electron/Capacitor đặt trong thư mục repo đã `.gitignore` (`ELECTRON_CACHE`, `electron_config_cache`).
- Không dùng máy build macOS của GitHub Actions (repo private, tính phút ×10). CI chỉ chạy job Linux như hiện tại.
- Không kill theo tên; chỉ đúng PID tự khởi chạy. Không push thẳng `main`; merge khi CI xanh, không xung đột, đã tự kiểm.
- Không nộp gì lên store hay V-Launcher.
- Việc cần tiền hoặc Xcode (ký, notarize, build iOS, TestFlight) để lại, ghi trong báo cáo là "Ready with conditions".
