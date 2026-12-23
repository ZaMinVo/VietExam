# Kế hoạch MVP VietExam

Trạng thái: **Chờ ZaMin duyệt (Cổng 1). Chưa ai viết code.** · 23/12/2026 · Ada
Đầu vào: `docs/plans/2026-12-22-proposal.md` · Quyết định: `docs/decisions/0001-kien-truc-mvp.md`, `docs/decisions/0002-schema-va-api.md`

## 1. Kết quả cần đạt

Giáo viên, không cần mạng và không gửi dữ liệu học sinh đi đâu dưới dạng đọc được, có thể: nhập kho đề, được cảnh báo câu gần trùng, trộn mã đề tất định; cho lớp làm quiz qua QR mà không mất bài khi rớt Wi-Fi; và nhận báo cáo câu nghi lỗi có lý do, không có con số thiếu cơ sở.

## 2. Phạm vi, giả định, không làm

**Làm:** ba tính năng lõi trên web (giáo viên + học sinh), relay trung chuyển, nhập bài giấy bằng CSV; đóng gói macOS ở mốc cuối.

**Giả định** (sai thì kế hoạch đổi):
- A1. Lớp ≤ 60 học sinh, đề ≤ 100 câu, kho ≤ 5.000 câu.
- A2. Học sinh dùng trình duyệt điện thoại phổ biến 3 năm gần đây (có WebCrypto, IndexedDB).
- A3. Có một nơi chạy relay Node (VPS hoặc dịch vụ PaaS); Kestrel đề xuất, ZaMin chọn trước M3.
- A4. Giáo viên soạn `.docx` theo một mẫu cố định (chốt từ file mẫu thật).
- A5. Không có thời hạn cứng; ước lượng dưới đây tính theo ngày làm việc của một người.

**Không làm:** LMS, học phí, flashcard, LLM/GPU đám mây, OCR, embedding trùng ý (để sau MVP, xem ADR 0001), Elo, ECOD, tài khoản học sinh, đồng bộ nhiều máy giáo viên, loại câu Đúng/Sai và trả lời ngắn.

## 3. Mốc và các bước

Mỗi bước là một PR nhỏ. "Kiểm tra" là lệnh/thao tác phải chạy và xem kết quả trước khi báo xong. Lin và Pixel chỉ làm song song khi không sửa chung file; API giữa họ đã chốt ở ADR 0002.

### M0 — Nền móng (≈ 2 ngày)

| # | Việc | Ai | File được sửa | Kiểm tra |
| --- | --- | --- | --- | --- |
| 0.1 | Khung npm workspaces, TS strict, lint, Vitest, CI GitHub Actions (typecheck + test + lint), `.gitignore`, chính sách secrets | Kestrel | `package.json`, `tsconfig*.json`, `.github/workflows/ci.yml`, `.gitignore`, `AGENTS.md`, `SECURITY.md` | `npm ci && npm run typecheck && npm test` xanh trên CI; không có file secret nào trong repo |
| 0.2 | `schema.ts` đúng theo ADR 0002 + PRNG có seed | Lin | `packages/core/src/schema.ts`, `packages/core/src/rng.ts` + test | Cùng seed → cùng dãy số qua 3 lần chạy; test trên Node và trình duyệt (Vitest browser hoặc jsdom) |

### M1 — Kho đề và trộn đề (≈ 8 ngày)

| # | Việc | Ai | File được sửa | Kiểm tra |
| --- | --- | --- | --- | --- |
| 1.1 | Nhập CSV: giới hạn 10 MB, cảnh báo theo dòng | Lin | `packages/core/src/import/csv.ts` + test | File mẫu có 3 dòng lỗi → đúng 3 `ParseWarning` có `locator`; file 11 MB bị từ chối |
| 1.2 | SimHash + `findDuplicates` + `low_confidence_hash` | Lin | `packages/core/src/dedup/*` + test | Bộ cặp mẫu của Rigel: báo precision/recall ở ngưỡng 3, 4, 5, 6 |
| 1.3 | BM25 + `search` theo từ khóa, chủ đề | Lin | `packages/core/src/search/*` + test | Truy vấn cố định trả đúng thứ tự mong đợi; 5.000 câu tìm < 100 ms trên máy dev |
| 1.4 | `mixExam`: seed, khóa nhóm cuối, `keep_option_order`, cân bằng chủ đề | Lin | `packages/core/src/mix/*` + test | Chạy 2 lần cùng đầu vào → byte giống nhau; nhóm khóa luôn ở cuối; câu `keep_option_order` không bị đảo |
| 1.5 | Nhập/xuất `.docx` theo mẫu, giữ hình và công thức; chống zip bomb, path traversal | Lin | `packages/core/src/import/docx.ts`, `packages/core/src/export/docx.ts` + test | File mẫu thật mở được trong Word và Pages sau khi trộn, hình và công thức còn nguyên; file zip bomb và đường dẫn `../` bị từ chối |
| 1.6 | Xuất CSV an toàn (chặn formula injection) | Lin | `packages/core/src/export/csv.ts` + test | Ô bắt đầu `=`,`+`,`-`,`@` được thoát |
| 1.7 | Web giáo viên: nhập file, danh sách cảnh báo, duyệt cặp trùng, tìm kiếm, cấu hình trộn, xuất; lưu IndexedDB; chạy offline | Pixel | `apps/web/src/teacher/**` | Playwright: luồng nhập → duyệt trùng → trộn → tải file; tắt mạng sau khi tải trang, vẫn tìm và trộn được |
| 1.8 | Bộ mẫu có nhãn: ≥ 200 cặp câu tiếng Việt trùng/không trùng; chỉnh ngưỡng Hamming | Rigel | `fixtures/dedup/**`, `docs/decisions/0003-nguong-simhash.md` (Ada duyệt) | Bảng precision/recall theo ngưỡng, chọn ngưỡng mặc định có lý do |
| 1.9 | Rà soát an toàn tệp | Kestrel | chỉ báo cáo, lỗi trả Lin | Danh sách kiểm tra: giới hạn kích thước, zip bomb, path traversal, CSV injection — có test chứng minh từng mục |

**Thử với giáo viên:** ZaMin quyết định dời ra sau (2026-12-23). Làm liền M1 → M3; thời điểm thử sẽ chốt sau.

### M2 — Quiz trực tiếp qua QR (≈ 8 ngày)

| # | Việc | Ai | File được sửa | Kiểm tra |
| --- | --- | --- | --- | --- |
| 2.1 | Relay theo ADR 0002: `node:sqlite`, upsert theo `(session_id, attempt_id)` giữ `seq` lớn nhất, SSE đếm lượt, ack-xóa, TTL 24h, giới hạn kích thước và tần suất | Lin | `apps/relay/**` | Test tích hợp: gửi cùng snapshot 5 lần → 1 bản ghi; ack → bản ghi biến mất; phiên quá 24h bị xóa |
| 2.2 | Mã hóa phía máy (WebCrypto AES-GCM, khóa trong `#k=`) | Lin | `packages/core/src/crypto.ts` + test | Dump DB relay không chứa `student_code` hay nội dung câu dạng đọc được |
| 2.3 | Màn giáo viên: tạo phiên, QR, đếm trực tiếp, kéo bài + ack, hiện đáp án, đóng phiên; chỉ hiện `student_code` | Pixel | `apps/web/src/teacher/live/**` | Playwright: 30 tab học sinh giả, bộ đếm khớp; màn chiếu không có trường cá nhân nào khác |
| 2.4 | Web học sinh: nhập `student_code`, làm bài, ghi thời gian từng câu, hàng đợi offline (IndexedDB) tự gửi lại, xem đáp án khi giáo viên cho | Pixel | `apps/web/src/student/**` | Playwright: cắt mạng giữa bài, trả lời tiếp, bật mạng → bài đến đủ, không trùng; tải lại trang vẫn còn bài |
| 2.5 | Kiểm thử mạng chập chờn và tải | Rigel | `tests/e2e/quiz/**` | 60 học sinh giả, mất mạng ngẫu nhiên 20%: 0 bài mất, 0 bản trùng |
| 2.6 | Dựng relay môi trường thử, TLS, không log thân request, cấu hình secrets | Kestrel | `apps/relay/Dockerfile`, `deploy/**` | Gọi endpoint qua HTTPS; log mẫu không chứa body |

### M3 — Phân tích (≈ 6 ngày)

| # | Việc | Ai | File được sửa | Kiểm tra |
| --- | --- | --- | --- | --- |
| 3.1 | `analyze`: `p` + Wilson CI, `r_pb` item-rest, phương án nhiễu, H^T, đoán nhanh; quy tắc dữ liệu ít | Lin | `packages/core/src/analysis/**` + test | So với số tính tay trên 3 bộ dữ liệu nhỏ; dữ liệu 10 học sinh → không có cờ, không có `NaN` |
| 3.2 | `importPaperAnswers` (CSV bài giấy) | Lin | `packages/core/src/import/paper.ts` + test | Bài giấy quy đổi đúng `question_id` qua mọi mã đề; báo cáo ghi "không có dữ liệu thời gian" |
| 3.3 | Màn báo cáo: cờ kèm lý do, độ khó kèm khoảng tin cậy, lời văn "cần xem lại", xuất CSV/HTML/PDF (in) | Pixel | `apps/web/src/teacher/report/**` | Playwright: xuất 3 định dạng; quét văn bản không có "NaN", "gian lận" |
| 3.4 | Bộ kết quả lớp thật có câu sai đáp án (ẩn danh); đo tỉ lệ bắt đúng và báo nhầm | Rigel | `fixtures/analysis/**`, `docs/decisions/0004-nguong-phan-tich.md` (Ada duyệt) | Bảng bắt đúng/báo nhầm theo ngưỡng; ngưỡng mặc định có lý do |
| 3.5 | Chốt chính sách dữ liệu học sinh: nơi lưu, thời gian lưu, cách xóa trên máy giáo viên và relay | Kestrel + Lin | `docs/decisions/0005-du-lieu-hoc-sinh.md` | Nút "Xóa dữ liệu lớp" xóa hết IndexedDB của phiên, kiểm bằng DevTools |

### Cổng 2 — Release web (Rigel tổng hợp, Ada kết luận)

Ready / Ready with conditions / Not ready kèm bằng chứng: CI xanh, kết quả Playwright, bảng đo ngưỡng 0003/0004, rà soát an toàn của Kestrel. **ZaMin quyết định merge và release.**

### M4 — Đóng gói macOS (≈ 5 ngày, sau Cổng 2)

| # | Việc | Ai | File được sửa | Kiểm tra |
| --- | --- | --- | --- | --- |
| 4.1 | Chốt Tauri 2 hay Electron (ADR mới) | Ada + Kestrel | `docs/decisions/0006-desktop.md` | ZaMin duyệt |
| 4.2 | Vỏ desktop dùng lại `apps/web`, lưu kho đề vào thư mục người dùng thay IndexedDB | Pixel + Lin | `apps/desktop/**`, lớp `Storage` trong `packages/core` | Cùng luồng Playwright M1–M3 chạy trên bản desktop |
| 4.3 | Ký, notarize, build CI | Kestrel | `.github/workflows/desktop.yml` | App mở trên máy macOS sạch không cảnh báo Gatekeeper |

Tổng ước lượng: ≈ 29 ngày-người cho web + 5 cho macOS, chưa tính thời gian chờ thử với giáo viên.

## 4. Rủi ro và cách quay lui

| Rủi ro | Giảm thiểu | Quay lui |
| --- | --- | --- |
| Cờ sai nhiều, giáo viên mất niềm tin | Đo trên bộ mẫu có nhãn (1.8, 3.4) trước Cổng 2; mọi cờ có lý do; ngưỡng cấu hình được | Tắt loại cờ có báo nhầm cao, chỉ hiện số liệu |
| `.docx` thật quá đa dạng | Một mẫu cố định, cảnh báo theo câu, file mẫu thật trước khi làm 1.5 | Chỉ hỗ trợ CSV ở bản đầu, `.docx` theo sau |
| Mã hóa làm chậm M2 | Trường `ciphertext` không đổi API | Tắt mã hóa, giữ TLS + xóa sau ack + TTL |
| Relay bị lạm dụng | Giới hạn kích thước, tần suất, TTL | Đóng phiên mới, chỉ cho nhập bài giấy |
| Nhu cầu chưa có thật | Thử với giáo viên đã dời ra sau theo quyết định của ZaMin; chấp nhận rủi ro làm M2–M3 trước khi có phản hồi | Thu hẹp phạm vi M3 nếu phản hồi muộn yếu |

Mọi thay đổi là PR riêng, revert được; relay không có dữ liệu lâu dài nên rollback chỉ cần triển khai lại bản trước.

## 5. Định nghĩa hoàn thành (MVP web)

- Mọi tiêu chí nghiệm thu trong bảng M1–M3 có bằng chứng chạy mới (log CI, báo cáo Playwright, bảng đo).
- Tất định: cùng kho, cấu hình, seed → cùng mã đề và đáp án, kiểm bằng so sánh byte.
- Không có `NaN`, không có từ "gian lận" trong giao diện và báo cáo.
- Relay không lưu được dữ liệu đọc được của học sinh; bài đã ack biến mất khỏi relay.
- Kestrel ký xác nhận rà soát an toàn tệp và secrets; Rigel kết luận Cổng 2; ZaMin duyệt release.

## 6. Quyết định của ZaMin (2026-12-23)

1. Duyệt kế hoạch và năm quyết định trong ADR 0001.
2. File `.docx` mẫu: đội tự tìm đề công khai trên internet; ghi nhận định dạng ở `docs/research/docx-mau-de.md`. File tải về chỉ dùng để phân tích, không commit vào repo (bản quyền); fixture test tự soạn theo định dạng đã ghi nhận.
3. Duyệt danh sách thư viện mới trong ADR 0001. Thư viện ngoài danh sách vẫn phải hỏi.
4. Thử với giáo viên dời ra sau, không chặn M2.
5. Được dùng repo `ZaMinVo/VietExam`; file kế hoạch **không push lên `main`**. Kế hoạch và quyết định nằm ở nhánh `docs/mvp-plan`.

### Quyết định bổ sung (2026-12-23, sau M0)

6. PR #1 (schema + PRNG) đã duyệt và merge vào `main`. M0 xong.
7. Giữ `eslint`, `@eslint/js`, `typescript-eslint` (công cụ lint, chỉ dùng khi phát triển); đã thêm vào danh sách ADR 0001.
8. Duyệt trước `@vitest/browser-playwright` để CI chạy test `core` trên Chromium và WebKit (dự kiến ở M2).
- **Merge (23/12/2026, 10:40):** ZaMin giao Ada tự merge mọi PR của dự án, thay cho Cổng 2 từng PR. Ada chỉ merge khi: CI xanh trên commit mới nhất; GitHub báo không xung đột; Ada đã tự kiểm tra (ghép thử lên `main`, chạy `npm ci`, typecheck, test, lint, và build + e2e nếu có `apps/web`); thư viện mới đã có trong ADR 0001. `docs/plans` và `docs/decisions` vẫn không lên `main`. Việc không hoàn tác được (xóa dữ liệu, deploy production, đổi secrets) vẫn phải hỏi ZaMin.

## 7. Tăng tốc (2026-12-23 11:15, ZaMin yêu cầu)

Chạy song song 4 luồng, mỗi luồng sửa một vùng file riêng, hợp đồng theo ADR 0002 (không đổi chữ ký nếu Ada chưa duyệt):

| Luồng | Người | Việc | Vùng file |
|---|---|---|---|
| A | Lin | 1.5 xuất `.docx` (+ `media` bytes trong kết quả nhập), sau đó 2.1 relay | `packages/core/src/export/docx*`, `packages/core/src/import/docx*`, rồi `apps/relay/**` |
| B | Kestrel | 2.2 mã hóa (đổi người từ Lin), sau đó 2.6 dựng relay thử | `packages/core/src/crypto*`, rồi `apps/relay/Dockerfile`, `deploy/**` |
| C | Pixel | 2.4 web học sinh theo hợp đồng relay ADR 0002 mục 3, relay giả trong test | `apps/web/src/student/**`, e2e riêng |
| D | Rigel | 1.8 ADR 0003 ngưỡng SimHash, rồi 1.7 e2e đủ luồng nhập→trùng→trộn→tải, rồi dữ liệu mẫu 3.4 | `fixtures/**`, `apps/web/e2e/full-flow*`, `docs/decisions/0003*` |

Ada tự merge khi đủ 4 điều kiện ở mục 6. Cổng 2 (release) giữ nguyên.
