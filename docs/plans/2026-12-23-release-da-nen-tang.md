# Kế hoạch: VietExam bản web, desktop và điện thoại đạt chuẩn lên store

Ngày: 2026-12-23 · Người lập: Ada · Trạng thái: **CHỜ ZAMIN DUYỆT (cổng 1)** — chưa ai viết code.
Cập nhật 22:10: ZaMin chốt nơi phát hành = **App Store (iOS/iPadOS), Mac App Store, V-Launcher**. Bỏ Google Play và Microsoft Store.

## 1. Kết quả người dùng cần

Giáo viên và học sinh dùng VietExam trên:
- **Web** (trình duyệt, cài được như app — PWA, dùng khi mất mạng).
- **Desktop**: **Mac App Store** (macOS, App Sandbox) và **V-Launcher** (chợ ứng dụng VietSoft: Windows x64, macOS Apple silicon, Linux x64).
- **Điện thoại**: **App Store** (iPhone/iPad), dùng camera thật để chấm phiếu. Android: dùng bản web cài như app (PWA), không lên Google Play ở đợt này.

"Đầy đủ tính năng" = những gì đã có trên `main` (nhập đề, kho câu, cảnh báo, câu trùng, trộn đề, thi trực tiếp qua relay mã hóa, chấm bài giấy bằng CSV, báo cáo, giao diện v3 — PR #47 đã merge `1e96e2b`) **cộng** hai tính năng đã/đang duyệt:
- Kho theo môn → câu hỏi → đề thi, sao lưu/khôi phục (`2026-12-23-kho-theo-mon.md`, **chưa duyệt**).
- Chấm phiếu bằng camera, nối điện thoại với máy tính qua QR (`2026-12-23-cham-phieu-camera.md`, đã duyệt; S0 mẫu phiếu xong).

Cuối cùng có **báo cáo chi tiết của app** ở `docs/reports/2026-xx-xx-vietexam-release.md`.

## 2. Hiện trạng (đã kiểm tra 23/12 21:50)

| Mục | Có | Thiếu |
|---|---|---|
| Web | Vite + service worker (`apps/web/public/sw.js`), e2e 16 + quiz 2, CI 3 job | manifest + bộ icon chuẩn, trang chính sách quyền riêng tư, chưa triển khai HTTPS |
| Relay | Docker + Caddy mẫu (`deploy/`) | chưa có máy chủ, chưa có tên miền |
| Desktop | — | chưa có vỏ app |
| Điện thoại | — | chưa có vỏ app |
| Máy build này | Node 24, Java 23 | **không có Xcode, Rust, Android SDK; 0 chứng chỉ ký mã** |

### 2b. V-Launcher — yêu cầu đã đọc (trang công khai, 23/12 22:05)

Nguồn: `https://vietsoft-vm-dev.malaysiawest.cloudapp.azure.com/` (trang chủ, `/download`, `/store/vietpdf`, `/policy/content`).
- Chợ ứng dụng desktop; VietLauncher cài và tự cập nhật app, **kiểm chữ ký gói trước khi cài**.
- Mỗi app khai báo phạm vi dữ liệu và mục đích trong **`f-app.toml`**; thu thập ngoài khai báo bị từ chối (điều 2).
- Kiểm tự động mỗi bản: 2 bộ quét mã độc, **ký mã**, kiến trúc CPU, **packer** (không nén/đóng gói kiểu UPX). Bản đầu tiên và bản xin thêm quyền: người duyệt trong **3 ngày làm việc**.
- Trang app hiện: ảnh chụp, mô tả, dữ liệu app xin, nền tảng, dung lượng, giấy phép, **chính sách quyền riêng tư**.
- 7 điều nội dung: không mã độc, không thu dữ liệu ngoài khai báo, không đào coin, không vi phạm bản quyền, không mạo danh thương hiệu, tuân luật VN, mô tả đúng app.
- **Chưa đọc được:** hướng dẫn nhà phát triển, định dạng gói và cách ký (cần đăng nhập, mục "Projects"/VietBuilder). Đây là việc của B4b, cần ZaMin cấp tài khoản nhà phát triển.

## 3. Quyết định kỹ thuật đề xuất (ADR 0007, cần duyệt vì thêm thư viện)

1. **Một mã nguồn web duy nhất**, các bản desktop/điện thoại chỉ là vỏ bọc `apps/web/dist`. Không viết lại giao diện.
2. **Điện thoại: Capacitor, chỉ iOS** (`@capacitor/core`, `cli`, `ios`, `camera`, `filesystem`, `share`). Không thêm `android` ở đợt này. Lý do: dùng lại bản build web, camera gốc ổn định hơn camera trong WebView, giữ được offline.
3. **Desktop: Electron + electron-builder.** Lý do: chỉ cài vào `node_modules` của repo, không cần cài thêm toolchain hệ thống (Rust) lên máy anh/chị — đúng yêu cầu "không tác động folder khác"; ký + notarize macOS và ký Windows có sẵn. Đánh đổi: bộ cài ~90 MB.
   - Một mã vỏ, 2 cấu hình build: `mas` (Mac App Store, App Sandbox, ký Apple Distribution) và bản thường cho V-Launcher (macOS ký Developer ID + notarize; Windows/Linux theo yêu cầu ký của V-Launcher). Electron được Apple chấp nhận trên Mac App Store khi bật sandbox.
   - App Sandbox chỉ xin đúng quyền: camera, mạng (client), file người dùng chọn. Không đọc/ghi file ngoài hộp thoại chọn file.
   - Không dùng packer/nén thực thi (V-Launcher chặn).
   - Phương án thay: Tauri 2 (bộ cài ~10 MB) nhưng phải cài Rust vào `~/.cargo`.
4. Vỏ desktop: `contextIsolation`, `sandbox`, không bật `nodeIntegration`, CSP chặt, chỉ mở link ngoài bằng trình duyệt hệ thống; không gửi số liệu sử dụng (no telemetry).
5. Cấu trúc mới: `apps/desktop/`, `apps/mobile/` (theo `AGENTS.md`: ứng dụng nằm trong `apps/`).

## 4. Các bước, người phụ trách, tiêu chí nghiệm thu

Thứ tự bắt buộc: B1 → B2 → B3; B4a/B4b/B5 song song sau B3 (không sửa chung file); B6–B8 sau cùng. Mỗi bước là 1 PR riêng, CI xanh, Rigel kiểm, Ada merge theo điều kiện đã có.

| # | Việc | Người | Nghiệm thu | Kiểm tra |
|---|---|---|---|---|
| B1 | Kho theo môn + sao lưu/khôi phục | Lin (core, storage) → Pixel (giao diện) | Dữ liệu cũ vào "Kho chung" không mất câu; tạo đề theo ma trận; file sao lưu khôi phục đủ | unit migration, e2e 2 môn |
| B2 | Chấm phiếu S1–S4 (in phiếu, bộ đọc, webcam, điện thoại nối QR) | Lin (bộ đọc core) + Pixel (màn chụp/xác nhận) | ≥ 99,5% ô đúng trên 20–30 phiếu thật; câu đọc sai luôn bị đánh dấu chờ xác nhận | bộ ảnh thật + ảnh giả lập |
| B3 | Web đạt chuẩn: manifest, icon 48–1024, trang chính sách quyền riêng tư + điều khoản, trang giới thiệu, CSP, Lighthouse PWA/A11y ≥ 90 | Pixel; Kestrel (CSP, header) | Cài được trên Chrome/Edge/Safari; offline mở được | Lighthouse CI, e2e offline |
| B4a | Vỏ desktop Electron + bản **Mac App Store** (`mas`, App Sandbox) | Kestrel (build/ký/entitlements) + Pixel (menu, cửa sổ) | App mở trong sandbox, chạy đủ luồng giáo viên, webcam chấm phiếu, lưu/mở file qua hộp thoại; không lỗi console | e2e Playwright-Electron; `codesign -d --entitlements`; tải lên TestFlight macOS |
| B4b | Gói **V-Launcher**: Windows x64, macOS arm64, Linux x64 + `f-app.toml` | Kestrel | Gói qua kiểm tự động V-Launcher (ký, kiến trúc, không packer, quét mã độc); `f-app.toml` khai đúng dữ liệu app dùng; cài/gỡ sạch qua VietLauncher | đọc hướng dẫn nhà phát triển (cần tài khoản), nộp bản thử nội bộ |
| B5 | Vỏ điện thoại Capacitor **iOS** (iPhone + iPad) | Pixel (giao diện chạm, safe-area, iPad) + Lin (camera, file) | Học sinh làm bài + giáo viên chụp phiếu trên iPhone thật; quyền camera có lời giải thích tiếng Việt | máy thật qua TestFlight + simulator |
| B6 | Triển khai web + relay HTTPS | Kestrel | Tên miền HTTPS, healthcheck, rollback thử 1 lần | `deploy.sh`, kiểm tra TLS |
| B7 | Chuẩn store: tên, mô tả VN/EN, ảnh chụp, nhãn tuổi, khai báo dữ liệu (Apple Privacy label cho iOS + macOS, `f-app.toml` cho V-Launcher), CI build bản phát hành ghim SHA | Kestrel + Rigel; Ada soạn chữ | Đủ checklist mục 6 | checklist ký tên |
| B8 | Kiểm thử release toàn bộ + báo cáo chi tiết | Rigel (ma trận thiết bị), Ada (báo cáo), Kestrel (rà bảo mật, `npm audit`, secrets) | Cổng 2: Ready / Ready with conditions / Not ready kèm bằng chứng | xem mục 7 |

Clean code ở mọi bước: lint 0 cảnh báo, typecheck, không code chết, không `console.log`, không mã trùng; Ada rà diff trước merge, Rigel double-check độc lập.

## 5. Việc chỉ anh/chị làm được (chặn release, không chặn code)

1. **Apple Developer Program** (99 USD/năm) — một tài khoản dùng cho cả App Store (iOS) và Mac App Store, kèm notarize bản macOS cho V-Launcher.
2. **Tài khoản nhà phát triển V-Launcher** (đăng ký trên VietSoft) để Kestrel đọc hướng dẫn đóng gói/ký và nộp bản thử. Chưa rõ phí và có cần chứng chỉ ký Windows riêng không — sẽ xác nhận sau khi đọc hướng dẫn.
3. **Cài Xcode** (~15 GB, bắt buộc cho iOS và Mac App Store) trên máy này, hoặc cho phép dùng máy build macOS của GitHub Actions.
4. **Máy chủ + tên miền** cho web/relay (Kestrel sẽ đưa 2–3 phương án có giá).
5. Duyệt **chính sách quyền riêng tư** (app dùng bởi học sinh, có thể dưới 18 tuổi).
6. In, tô, chụp 20–30 phiếu thật (đã đồng ý ở kế hoạch chấm phiếu).
7. Bấm **nộp lên store** — bước công khai, bot không tự làm.

Các khóa/chứng chỉ đưa vào qua kho secrets (GitHub Actions secrets), không gửi qua chat.

## 6. Checklist chuẩn store (tóm tắt)

- Apple: không chỉ là trang web bọc lại (Guideline 4.2) — có camera gốc, chạy offline, chia sẻ file; mô tả quyền `NSCameraUsageDescription`; Privacy manifest; không đăng nhập nên không cần xóa tài khoản; nhãn tuổi 4+.
- Mac App Store: App Sandbox bắt buộc, entitlements tối thiểu (camera, network.client, files.user-selected), không tự cập nhật (Apple lo), Privacy manifest, ảnh chụp macOS.
- V-Launcher: `f-app.toml` khai đúng phạm vi dữ liệu và mục đích; gói ký; đúng kiến trúc; không packer; qua 2 bộ quét mã độc; có link chính sách quyền riêng tư; tên/icon không giống thương hiệu khác; mô tả khớp app. Tự cập nhật do VietLauncher lo, app không tự cập nhật riêng.
- Chung: icon đủ cỡ, ảnh chụp đúng kích thước, tiếng Việt chuẩn, WCAG AA, chính sách quyền riêng tư công khai.

## 7. Kiểm tra cổng 2

- 4 lệnh `AGENTS.md` + 2 bộ e2e + e2e desktop + chạy tay trên iPhone, iPad, Mac (bản MAS và V-Launcher), Windows, Linux; Android qua PWA.
- Ma trận: Chrome/Edge/Safari/Firefox mới nhất (Android dùng PWA); iOS/iPadOS 17+; macOS 13+ (bản MAS và V-Launcher); Windows 10/11 và Linux x64 qua VietLauncher.
- Bảo mật: `npm audit --omit=dev`, không secret trong repo/bundle, CSP, quyền tối thiểu.
- Kích thước: chunk học sinh không có antd; bộ cài desktop và app điện thoại ghi rõ dung lượng.

## 8. Rủi ro và rollback

- Apple từ chối vì "web bọc lại" → đã dự phòng bằng tính năng gốc (camera, file, offline).
- Không có thiết bị/chứng chỉ → giao bản chưa ký kèm hướng dẫn, kết luận "Ready with conditions".
- V-Launcher có yêu cầu đóng gói/ký riêng chưa biết (hướng dẫn sau đăng nhập) → B4b có thể kéo dài; không chặn MAS/iOS.
- Electron bị chặn trong App Sandbox ở tính năng nào đó → thử trên TestFlight macOS sớm (đầu B4a), trước khi làm V-Launcher.
- Mỗi bước 1 PR, revert được; bản store giữ bản trước để quay lại; migration kho theo môn giữ nguyên dữ liệu cũ.

## 9. Ước lượng

B1 1–2 ngày · B2 3–5 ngày (+ chờ phiếu thật) · B3 1 ngày · B4a 2 ngày · B4b 1–2 ngày (+ 3 ngày làm việc V-Launcher duyệt) · B5 2–3 ngày · B6 0,5 ngày · B7–B8 2 ngày. Tổng ~2–3 tuần làm việc, chưa tính thời gian Apple xét duyệt (1–7 ngày) và V-Launcher (≤ 3 ngày làm việc).

## 10. Cần ZaMin duyệt

1. Kế hoạch này (B1–B8 và thứ tự).
2. Kế hoạch kho theo môn (B1) với 3 đề xuất đã nêu.
3. Thêm thư viện: Capacitor (chỉ iOS) và Electron + electron-builder (desktop) — hay Tauri?
4. ~~Lên store nào~~ → **đã chốt 23/12:** App Store, Mac App Store, V-Launcher.
5. Android chỉ dùng bản web cài như app (PWA) ở đợt này — đồng ý?
