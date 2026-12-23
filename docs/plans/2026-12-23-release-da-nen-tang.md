# Kế hoạch: VietExam bản web, desktop và điện thoại đạt chuẩn lên store

Ngày: 2026-12-23 · Người lập: Ada · Trạng thái: **CHỜ ZAMIN DUYỆT (cổng 1)** — chưa ai viết code.

## 1. Kết quả người dùng cần

Giáo viên và học sinh dùng VietExam trên:
- **Web** (trình duyệt, cài được như app — PWA, dùng khi mất mạng).
- **Desktop**: macOS (.dmg, ký + notarize) và Windows (.msi/.exe, ký số), có thể lên Mac App Store / Microsoft Store.
- **Điện thoại**: iOS (App Store) và Android (Google Play), dùng camera thật để chấm phiếu.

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

## 3. Quyết định kỹ thuật đề xuất (ADR 0007, cần duyệt vì thêm thư viện)

1. **Một mã nguồn web duy nhất**, các bản desktop/điện thoại chỉ là vỏ bọc `apps/web/dist`. Không viết lại giao diện.
2. **Điện thoại: Capacitor** (`@capacitor/core`, `cli`, `ios`, `android`, `camera`, `filesystem`, `share`). Lý do: dùng lại bản build web, camera gốc ổn định hơn camera trong WebView, giữ được offline.
3. **Desktop: Electron + electron-builder.** Lý do: chỉ cài vào `node_modules` của repo, không cần cài thêm toolchain hệ thống (Rust) lên máy anh/chị — đúng yêu cầu "không tác động folder khác"; ký + notarize macOS và ký Windows có sẵn. Đánh đổi: bộ cài ~90 MB.
   - Phương án thay: Tauri 2 (bộ cài ~10 MB) nhưng phải cài Rust vào `~/.cargo`.
4. Vỏ desktop: `contextIsolation`, `sandbox`, không bật `nodeIntegration`, CSP chặt, chỉ mở link ngoài bằng trình duyệt hệ thống; không gửi số liệu sử dụng (no telemetry).
5. Cấu trúc mới: `apps/desktop/`, `apps/mobile/` (theo `AGENTS.md`: ứng dụng nằm trong `apps/`).

## 4. Các bước, người phụ trách, tiêu chí nghiệm thu

Thứ tự bắt buộc: B1 → B2 → B3; B4–B5 song song sau B3 (không sửa chung file); B6–B8 sau cùng. Mỗi bước là 1 PR riêng, CI xanh, Rigel kiểm, Ada merge theo điều kiện đã có.

| # | Việc | Người | Nghiệm thu | Kiểm tra |
|---|---|---|---|---|
| B1 | Kho theo môn + sao lưu/khôi phục | Lin (core, storage) → Pixel (giao diện) | Dữ liệu cũ vào "Kho chung" không mất câu; tạo đề theo ma trận; file sao lưu khôi phục đủ | unit migration, e2e 2 môn |
| B2 | Chấm phiếu S1–S4 (in phiếu, bộ đọc, webcam, điện thoại nối QR) | Lin (bộ đọc core) + Pixel (màn chụp/xác nhận) | ≥ 99,5% ô đúng trên 20–30 phiếu thật; câu đọc sai luôn bị đánh dấu chờ xác nhận | bộ ảnh thật + ảnh giả lập |
| B3 | Web đạt chuẩn: manifest, icon 48–1024, trang chính sách quyền riêng tư + điều khoản, trang giới thiệu, CSP, Lighthouse PWA/A11y ≥ 90 | Pixel; Kestrel (CSP, header) | Cài được trên Chrome/Edge/Safari; offline mở được | Lighthouse CI, e2e offline |
| B4 | Vỏ desktop Electron, build mac (arm64+x64) và Windows | Kestrel (build/ký) + Pixel (menu, cửa sổ) | App mở, chạy đủ luồng giáo viên, webcam chấm phiếu, không lỗi console; cài/gỡ sạch | e2e Playwright-Electron, kiểm tra ký `codesign`/`spctl`, `signtool` |
| B5 | Vỏ điện thoại Capacitor iOS + Android | Pixel (giao diện chạm, safe-area) + Lin (camera, file) | Học sinh làm bài + giáo viên chụp phiếu trên máy thật; quyền camera có lời giải thích tiếng Việt | chạy trên máy thật iOS + Android, simulator |
| B6 | Triển khai web + relay HTTPS | Kestrel | Tên miền HTTPS, healthcheck, rollback thử 1 lần | `deploy.sh`, kiểm tra TLS |
| B7 | Chuẩn store: tên, mô tả VN/EN, ảnh chụp, nhãn tuổi, khai báo dữ liệu (Play Data safety, Apple Privacy label), biểu mẫu ký, CI build bản phát hành ghim SHA | Kestrel + Rigel; Ada soạn chữ | Đủ checklist mục 6 | checklist ký tên |
| B8 | Kiểm thử release toàn bộ + báo cáo chi tiết | Rigel (ma trận thiết bị), Ada (báo cáo), Kestrel (rà bảo mật, `npm audit`, secrets) | Cổng 2: Ready / Ready with conditions / Not ready kèm bằng chứng | xem mục 7 |

Clean code ở mọi bước: lint 0 cảnh báo, typecheck, không code chết, không `console.log`, không mã trùng; Ada rà diff trước merge, Rigel double-check độc lập.

## 5. Việc chỉ anh/chị làm được (chặn release, không chặn code)

1. **Apple Developer Program** (99 USD/năm) — cần cho iOS, Mac App Store và notarize macOS.
2. **Google Play Console** (25 USD một lần).
3. **Chứng chỉ ký Windows** (OV/EV, khoảng 200–500 USD/năm) — hoặc chỉ lên Microsoft Store (Store tự ký, phí tài khoản cá nhân miễn phí).
4. **Cài Xcode** (App Store, ~15 GB) và **Android Studio/SDK** trên máy build, hoặc cho phép dùng máy build CI macOS của GitHub.
5. **Máy chủ + tên miền** cho web/relay (Kestrel sẽ đưa 2–3 phương án có giá).
6. Duyệt **chính sách quyền riêng tư** (app dùng bởi học sinh, có thể dưới 18 tuổi).
7. In, tô, chụp 20–30 phiếu thật (đã đồng ý ở kế hoạch chấm phiếu).
8. Bấm **nộp lên store** — bước công khai, bot không tự làm.

Các khóa/chứng chỉ đưa vào qua kho secrets (GitHub Actions secrets), không gửi qua chat.

## 6. Checklist chuẩn store (tóm tắt)

- Apple: không chỉ là trang web bọc lại (Guideline 4.2) — có camera gốc, chạy offline, chia sẻ file; mô tả quyền `NSCameraUsageDescription`; Privacy manifest; không đăng nhập nên không cần xóa tài khoản; nhãn tuổi 4+.
- Google: target API mới nhất, Data safety, quyền camera chỉ khi dùng, AAB ký bằng Play App Signing.
- Desktop: macOS hardened runtime + notarize; Windows ký số; tự cập nhật **tắt** ở bản đầu (bật sau, cần duyệt).
- Chung: icon đủ cỡ, ảnh chụp đúng kích thước, tiếng Việt chuẩn, WCAG AA, chính sách quyền riêng tư công khai.

## 7. Kiểm tra cổng 2

- 4 lệnh `AGENTS.md` + 2 bộ e2e + e2e desktop + chạy tay trên iPhone, Android, Mac, Windows.
- Ma trận: Chrome/Edge/Safari/Firefox mới nhất; iOS 17+; Android 10+; macOS 13+; Windows 10/11.
- Bảo mật: `npm audit --omit=dev`, không secret trong repo/bundle, CSP, quyền tối thiểu.
- Kích thước: chunk học sinh không có antd; bộ cài desktop và app điện thoại ghi rõ dung lượng.

## 8. Rủi ro và rollback

- Apple từ chối vì "web bọc lại" → đã dự phòng bằng tính năng gốc (camera, file, offline).
- Không có thiết bị/chứng chỉ → giao bản chưa ký kèm hướng dẫn, kết luận "Ready with conditions".
- Mỗi bước 1 PR, revert được; bản store giữ bản trước để quay lại; migration kho theo môn giữ nguyên dữ liệu cũ.

## 9. Ước lượng

B1 1–2 ngày · B2 3–5 ngày (+ chờ phiếu thật) · B3 1 ngày · B4 2 ngày · B5 3 ngày · B6 0,5 ngày · B7–B8 2 ngày. Tổng ~2–3 tuần làm việc, chưa tính thời gian Apple/Google xét duyệt (1–7 ngày).

## 10. Cần ZaMin duyệt

1. Kế hoạch này (B1–B8 và thứ tự).
2. Kế hoạch kho theo môn (B1) với 3 đề xuất đã nêu.
3. Thêm thư viện: Capacitor (mobile) và Electron + electron-builder (desktop) — hay Tauri?
4. Lên store nào: App Store, Google Play, Mac App Store, Microsoft Store (hay chỉ tải trực tiếp cho desktop)?
