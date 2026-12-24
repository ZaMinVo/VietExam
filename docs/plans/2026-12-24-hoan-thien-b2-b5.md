# Vòng 24/12: hoàn thiện B2, B3, B4a, B5

ZaMinVo (24/12 07:10): "Hoàn thiện B2, B3, B4a, B5. Có thể chia làm song song." Giữ 2 điều kiện của ADR 0007: an toàn cho máy, không tốn tiền (không Xcode, không tài khoản trả phí, không runner macOS, không nộp store). Kế hoạch gốc: `2026-12-23-release-da-nen-tang.md`, `2026-12-23-cham-phieu-camera.md`; ADR 0006.

## Luồng song song (không sửa chung file)

| Luồng | Người | Việc | File được sửa | Nghiệm thu |
|---|---|---|---|---|
| L1 | Lin | B2 S1+S2: bố cục phiếu + bộ đọc phiếu trong core. Đẩy sớm `omr/types.ts` (API) để Pixel bắt đầu S3. | `packages/core/src/omr/**` (+ export trong `packages/core/package.json` nếu cần) | Test bố cục; ảnh tổng hợp (xoay bất kỳ, nghiêng ≤ 20°, tối, mờ, nhiễu, tô mờ, 2 ô, tẩy) đọc đúng 100% ô rõ, 0 câu sai mà không đánh dấu; ≤ 1,5 s/phiếu; SBD/mã đề không chắc → chặn |
| L2 | Pixel | B3 còn lại + B5 phần web: Lighthouse (npx, cache trong repo, không vào package.json); safe-area, chạm ≥ 44px, bố cục iPad/iPhone cho học sinh và giáo viên. Sau khi Lin chốt API: S1 trang in phiếu + S3 tab "Chấm phiếu" (webcam, tải nhiều ảnh, xác nhận) | `apps/web/src/**` (trừ storage core), `apps/web/public/**`, `apps/web/e2e/**` | Lighthouse PWA/BP/A11y ≥ 90 (báo số); ảnh 390/768/1024/1280; e2e camera giả Chromium phát ảnh phiếu → kết quả vào báo cáo; phần giáo viên +≤ 15 kB gzip, học sinh không đổi |
| L3 | Kestrel | B4a: chạy bản có App Sandbox (ký ad-hoc) trên máy này: mở, luồng giáo viên, mở/lưu file qua hộp thoại, in, quyền camera; Privacy manifest macOS. B5: tạo dự án iOS Capacitor đầy đủ nếu làm được không cần Xcode (Info.plist, PrivacyInfo, icon, splash), ghi rõ bước cần Xcode | `apps/desktop/**`, `apps/mobile/**`, gốc `package.json`/lock nếu cần | Bằng chứng chạy sandbox (ảnh, log, `codesign`), e2e desktop xanh; danh sách bước cần Xcode/tiền |
| L4 | Lin (sau L1) + Pixel (sau S3) | B2 S4: phiên "chấm phiếu" ở relay; trang chụp điện thoại (chunk riêng, không antd), hàng đợi mất mạng | `apps/relay/**` (Lin), `apps/web/src/scanner/**` (Pixel) | e2e 2 trình duyệt; mất mạng 5 phút không mất/trùng phiếu; mã hóa đầu-cuối |
| L5 | Rigel | Kiểm độc lập phần đã merge (B1, B3) trên `main`; soạn danh sách 20–30 kiểu phiếu thật cho ZaMinVo; sau đó kiểm từng PR mới | không sửa code sản phẩm | Báo cáo lỗi kèm bước tái hiện |

## Quy tắc chung
Mỗi luồng 1 PR từ `origin/main` mới nhất; 4 lệnh AGENTS.md + e2e web + quiz (+ desktop nếu đụng). Không thêm thư viện vào repo. Cổng: Pixel 4196–4197, Lin 4198–4199, Kestrel 4200–4201, Rigel 4202–4203; ghi PID, chỉ kill đúng PID. Ada merge khi CI xanh, không xung đột, đã rà diff, và kiểm `main` xanh sau mỗi merge.

## Chặn bởi ZaMinVo
Ảnh phiếu thật (tiêu chí 99,5%); Xcode + Apple Developer (build/ký iOS, MAS); máy chủ + HTTPS (camera điện thoại qua mạng thật).
