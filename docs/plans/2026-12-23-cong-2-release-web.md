# Cổng 2 — Hồ sơ đánh giá sẵn sàng phát hành web MVP (`VietExam`)

- **Ngày lập:** 23/12/2026 · **Người tổng hợp:** Rigel (QA & Release), Kestrel (DevOps & Bảo mật) · **Kết luận Cổng 2:** Ada
- **Trạng thái:** Hồ sơ Cổng 2 **đã ghép biên bản rà soát an toàn cuối của Kestrel** trên `d1348b0` — **chờ ZaMinVo duyệt phát hành**.
- **Phiên bản đánh giá:** `VietExam` `main` tại `d1348b0` (`d1348b00b1aa214c5ad385be115e042f71b05e67`)
- **CI run:** [51279953839](https://github.com/ZaMinVo/VietExam/actions/runs/51279953839) (push lên `main`, **xanh 3/3**: `check`, `detect-web`, `e2e`)
- **Kế hoạch đối chiếu:** [2026-12-23-vietexam-mvp.md](2026-12-23-vietexam-mvp.md)

## 1. Kết luận Cổng 2 (Ada)

> **Kết luận: `Ready with conditions` (Sẵn sàng có điều kiện)**

- **Đạt kỹ thuật để đóng gói bản ứng viên phát hành (RC) / dùng thử nội bộ** (nhập–trộn đề offline, bài giấy CSV, luồng quiz E2EE trên relay local/CI, báo cáo phân tích, xóa dữ liệu lớp). Toàn bộ kiểm tra tự động trên `d1348b0` đều xanh; **Kestrel đã ký xác nhận rà soát an toàn và kiểm chứng SW ghép (`#38 + #39`) với 0 `blocker`**.
- **Chưa đủ điều kiện phát hành công khai cho lớp học thật** do còn các điều kiện mở ở mục 7, gồm **1 điều kiện bắt buộc trước khi mở thi online công khai**:
  1. **Môi trường relay production có HTTPS/TLS, tên miền và kiểm chứng deploy/rollback thật trên VPS** (đang tạm hoãn theo quyết định "chưa cần thiết" ngày 23/12/2026 của ZaMinVo — chỉ chặn phần quiz online trên Internet, không chặn dùng offline/bài giấy).

Không kết luận `Ready` (chưa có VPS/TLS production, chưa có dữ liệu lớp thật, chưa kiểm tra trực quan in PDF/điện thoại thật). Không kết luận `Not ready` (CI xanh toàn phần, 0 `blocker` bảo mật, SW ghép `#38 + #39` hết hẳn treo/timeout).

---

## 2. Đối chiếu Định nghĩa hoàn thành MVP web (mục 5 kế hoạch)

| Tiêu chí | Bằng chứng thực tế trên `main` `d1348b0` | Trạng thái |
| --- | --- | :---: |
| Bằng chứng chạy mới cho M1–M3 (CI, Playwright, bảng đo) | CI `51279953839` xanh 3/3; `npm test` 32/32 file (346 đạt, 1 bỏ qua có chủ ý); 13/13 e2e web + 2/2 e2e quiz trình duyệt đạt; ADR 0003 & ADR 0004 đã có bảng đo | **Đạt (trên dữ liệu giả lập)** |
| Tất định: cùng kho, cấu hình, seed → cùng mã đề & đáp án (so byte) | `packages/core/src/mix/mix.test.ts` (20 test đạt trong `npm test`) và kiểm thử e2e `full-flow.spec.ts` (CSV & `.docx`) | **Đạt** |
| Không có `NaN`, không có từ `"gian lận"` trong giao diện và báo cáo | Đã grep toàn bộ `apps/web/src` và `packages/core/src`: 0 kết quả `"gian lận"` (chỉ có trong test khẳng định phủ định `analyze.test.ts:149`); `teacher-report.spec.ts` và `analyze-fixtures.test.ts` khẳng định không có `NaN`/`Infinity` và không có `"gian lận"` | **Đạt** |
| Relay không lưu được dữ liệu đọc được của học sinh; bài đã ack biến mất | AES-GCM 256-bit kèm AAD có `session_id`, `field`, `attempt_id`, `seq` (PR #15, #26, #29, #34); Kestrel kiểm chứng trực tiếp SQLite `WAL` + `wal_checkpoint(TRUNCATE)` + `secure_delete=ON`: sau `ack()`, `DELETE`, `sweep()` thì `-wal` về `0 B` và không còn bản mã trong DB/`-wal` | **Đạt (Kestrel đã xác nhận)** |
| Kestrel ký rà soát an toàn tệp & secrets; Rigel kết luận Cổng 2; ZaMin duyệt release | Kestrel đã rà soát `d1348b0` (PR #40–#42, quét secrets, ghim SHA CI, ablation SW `#38 + #39`: **0 blocker**); Rigel & Ada kết luận `Ready with conditions`; **chờ ZaMinVo duyệt phát hành** | **Chờ ZaMinVo duyệt** |

---

## 3. Đối chiếu từng bước M0–M3

| Mốc | Bước | PR / SHA chính trên `main` | Bằng chứng & ghi chú | Trạng thái |
| --- | --- | --- | --- | :---: |
| **M0** | 0.1 Khung repo, TS strict, lint, Vitest, CI ghim SHA | PR #1, #6, #32 | `ci.yml` ghim SHA đầy đủ, `permissions: contents: read`, `npm ci --ignore-scripts` (0 lỗ hổng) | Đạt |
| **M0** | 0.2 `schema.ts` + PRNG có seed | PR #1 (`a77a3f0`) | Chạy trong `npm test` (Node); chưa bật `@vitest/browser-playwright` | Đạt (một phần môi trường trình duyệt) |
| **M1** | 1.1 Nhập CSV + 1.6 Xuất CSV an toàn | PR #3 (`8e59cf3`), #10 (`01d0d87`) | `csv.test.ts` (17 test đạt); chặn formula injection sau đầu ô và sau `;`, tab, xuống dòng | Đạt |
| **M1** | 1.2 SimHash + `findDuplicates` | PR #8 (`6165f81`), #22 (`a26891b`) | Giữ toán tử toán học; benchmark CI: 2.000 câu mất **97,1 ms** | Đạt |
| **M1** | 1.3 BM25 + tìm kiếm | PR #9 (`e6d3f8c`) | Đạt trong `npm test` | Đạt |
| **M1** | 1.4 `mixExam` tất định | PR #2 (`2760b97`) | `mix.test.ts` (20 test đạt) | Đạt |
| **M1** | 1.5 Nhập/xuất `.docx` giữ hình & công thức | PR #13, #14, #16, #25 | `docx-import.spec.ts` (556 ms), `full-flow.spec.ts` (1,1 s); **chưa thử file Word/MathType thật** | Đạt trên fixture tự soạn |
| **M1** | 1.7 Web giáo viên offline + cập nhật SW | PR #5, #11, #12, #20, #24, #38, #39 | `teacher-flow.spec.ts` (1,9 s), `full-flow.spec.ts` (3 test), `sw-update.spec.ts` (3,5 s) | Đạt |
| **M1** | 1.8 Bộ mẫu 278 cặp + ADR 0003 | PR #4, #19, #22 · ADR 0003 | Ngưỡng `maxHamming = 3` đã duyệt; bảng ADR 0003 cần đồng bộ số sau PR #22 (xem mục 5) | Đạt (ghi chú tài liệu) |
| **M1** | 1.9 Rà soát an toàn tệp | PR #10 (`01d0d87`) | Đã có bản sửa đợt 1; chờ Kestrel ký xác nhận cuối trên `d1348b0` | Chờ ký cuối |
| **M2** | 2.1 Relay (`node:sqlite`, SSE, ack-xóa, TTL 24h, rate limit) | PR #18, #37, #42 (`efe46b9`) | `relay.test.ts` 15/15 đạt trên Linux (3.702 ms), ca 60 HS chung NAT IP đạt (3.088 ms) sau khi chuyển WAL + cache statement | Đạt |
| **M2** | 2.2 Mã hóa WebCrypto AES-GCM + seq-AAD | PR #15, #26, #29 (`db5cc61`) | Đạt trong `npm test` + kiểm chéo e2e trình duyệt thật | Đạt |
| **M2** | 2.3 Màn giáo viên trực tiếp qua QR | PR #30 (`880f84a`) | `teacher-live.spec.ts`: 30 HS giả + SSE + ack xóa (1,6 s) và 2 tab E2E qua relay thật (1,2 s) | Đạt |
| **M2** | 2.4 Web học sinh + hàng đợi offline IndexedDB | PR #17, #34, #36 | `student-offline.spec.ts` (1,7 s), retry/timeout GET/PUT đã sửa ở PR #36 | Đạt |
| **M2** | 2.5 Tải 60 HS / mất 20% mạng | PR #35, #38 (`2e2e0cf`, `82aa6c4`) | `load.test.ts` (CI Linux: 0 mất, 0 trùng) + `tests/e2e/quiz/browser.spec.ts` (2/2 đạt, 4,4 s) | Đạt |
| **M2** | 2.6 Dockerfile + Compose + Caddy mẫu | PR #27 (`3148f47`) | Có `deploy/deploy.sh` (hỗ trợ `rollback`) và `deploy/README.md`; **chưa triển khai VPS/TLS thật** | Hoãn theo quyết định ZaMinVo |
| **M3** | 3.1 `analyze` + 3.2 `importPaperAnswers` | PR #23, #28, #33 | `analyze-fixtures.test.ts` (4/4), `paper.test.ts` (11/11), `exportReport` CSV (chưa có HTML ở lõi) | Đạt |
| **M3** | 3.3 Màn báo cáo (CSV, HTML, PDF in) | PR #40 (`807eae8`) | `teacher-report.spec.ts` (844 ms) kiểm tra CSV/HTML/viewport 390px; **chưa kiểm trực quan bản in PDF** | Đạt tự động, thiếu kiểm trực quan |
| **M3** | 3.4 Bộ mẫu `fixtures/analysis` + ADR 0004 | ADR 0004 (`8ee6127`) | Đã duyệt **tạm trên fixture giả lập**; `minItemsForHt: 10 → 15` **chưa áp vào mã** | Đạt tạm (chờ lớp thật) |
| **M3** | 3.5 Chính sách lưu giữ & xóa dữ liệu (ADR 0005) | PR #41 (`d1348b0`) | `adr-0005.spec.ts` (3/3 đạt) + `retention.test.ts`; có sai khác nhỏ với ADR 0005 về xóa `#k=` (xem mục 5) | Đạt (ghi chú `#k=`) |

*Ghi chú: Thử nghiệm với giáo viên thật (giữa M1–M3) đã được ZaMinVo dời ra sau (23/12/2026).*

---

## 4. Bằng chứng kiểm tra tự động (`main` `d1348b0`, CI `51279953839`)

Nguồn: log trực tiếp từ GitHub Actions run `51279953839` trên `ubuntu-24.04`, Node 24 (`07:50:20Z` → `07:51:36Z`, 23/12/2026).

### 4.1. Tổng quan 3 job CI

| Job | Kết luận | Thời gian UTC | Kết quả chi tiết |
| --- | :---: | --- | --- |
| `check` | `success` | `07:50:20 → 07:51:07` (47 s) | `npm ci --ignore-scripts`: **145 packages, 0 vulnerabilities** · `typecheck` (4 tsconfig: root, core, web, web e2e): sạch · `npm test`: **32/32 file, 346 đạt, 1 bỏ qua (347)** trong **23,61 s** · `eslint . --max-warnings 0`: sạch |
| `detect-web` | `success` | `07:50:21 → 07:50:30` (9 s) | `present=true` |
| `e2e` | `success` | `07:50:32 → 07:51:35` (63 s) | Build Vite: **333 ms** (60 module) · `apps/web` e2e: **13/13 đạt (19,6 s)** · `tests/e2e/quiz`: **2/2 đạt (4,4 s)** |

*(1 test bị bỏ qua nằm trong `tests/analysis-fixtures.test.ts`: ca `it.runIf(!f.expected.insufficient_n)` bỏ qua có chủ đích trên `class-15-small.json`.)*

### 4.2. Số đo tải & hiệu năng từ log CI Linux (`51279953839`)

- **`apps/relay/test/relay.test.ts`:** 15/15 đạt trong **3.702 ms**; riêng bài test 60 học sinh sau một IP chung (`> 1.200 req/phút`, không lỗi 429) mất **3.088 ms** (trước PR #42 từng chạm ngưỡng timeout 5 s trên Linux).
- **`tests/e2e/quiz/load.test.ts` (60 HS, mất mạng ngẫu nhiên 20%, relay thật, nén 1,1 s):**
  - `requests: 733`, `puts: 652`, `requestLost: 77`, `responseLost: 77` → **0 bài mất, 0 bản trùng**
  - Độ trễ PUT: `p50 = 12,3 ms` · `p95 = 33,4 ms` · `p99 = 62,3 ms` · `max = 76,3 ms` (tổng thể `p95 = 32,6 ms`)
  - RAM relay (RSS): `start = 88,7 MiB` · `peak = 101,6 MiB` · `end = 101,1 MiB`
  - Đĩa SQLite (WAL): `peak = 4.952 KiB` · `end = 888 KiB` (checkpoint `TRUNCATE` thu gọn về gần mức nền)
  - SSE: `4` kết nối, `596` sự kiện; kích thước bài nộp cuối: `13.343 byte`
- **`apps/web/test/coreAdapter.test.ts`:** `findDuplicates(2.000 câu, maxHamming=3)` = **97,1 ms**.
- **`packages/core/test/analyze-fixtures.test.ts` (4/4 đạt, 17 ms):**
  - `class-15-small`: 0 cờ, 0 bài xem lại
  - `class-36-paper`: cờ `q04`, `q09` (đủ 3 cờ); xem lại `HS004, HS008, HS012, HS034 [LOW_HT]`
  - `class-80-online`: cờ `q05, q11, q17` (đủ 3 cờ), `q08 [LOW_P, DISTRACTOR_OVER_KEY]`; xem lại `HS049, HS075, HS080 [RAPID_ANSWERS]`

### 4.3. Danh sách toàn bộ 15 kịch bản Playwright đã chạy xanh trên CI

**`apps/web/e2e/**` (13/13 đạt, 19,6 s):**
1. `adr-0005.spec.ts` — nhắc 180 ngày, xóa dữ liệu lớp sạch trên máy & relay (`404`), giữ nguyên kho đề (1,6 s)
2. `adr-0005.spec.ts` — relay lỗi DELETE: vẫn xóa `attempts`, giữ `sessions` để thử lại kèm `expires_at` (838 ms)
3. `adr-0005.spec.ts` — học sinh tự xóa phiên quá 7 ngày, giữ bài chờ gửi trong 24 giờ (426 ms)
4. `docx-import.spec.ts` — nhập `.docx` qua Web Worker, hiện `OLE_OBJECT` & nhãn công thức (556 ms)
5. `full-flow.spec.ts` — CSV offline: nhập → duyệt trùng → tìm → trộn → tải file (1,1 s)
6. `full-flow.spec.ts` — `.docx` offline: nhập → duyệt trùng → tìm → trộn → tải file (1,1 s)
7. `full-flow.spec.ts` — hồi quy 5 lỗi giáo viên (giữ cả hai, kết quả trộn, gộp/thay tệp 2, đáp án, xuất `.docx`) (1,5 s)
8. `student-offline.spec.ts` — `#k=` không gửi lên server, cắt mạng giữa bài, reload còn bài, tự gửi lại đủ không trùng, xem đáp án (1,7 s)
9. `sw-update.spec.ts` — bản triển khai mới tới người dùng cũ và vẫn chạy offline (3,5 s)
10. `teacher-flow.spec.ts` — luồng giáo viên offline-first (1,9 s)
11. `teacher-live.spec.ts` — 30 HS giả, QR chứa `#k=`, SSE khớp, màn chiếu chỉ hiện `student_code`, ack xóa bản mã, hiện đáp án, đóng phiên (1,6 s)
12. `teacher-live.spec.ts` — 2 tab giáo viên + học sinh thật E2E qua relay thật & seq-AAD (1,2 s)
13. `teacher-report.spec.ts` — nhập CSV bài giấy ít dữ liệu, 0 cờ/`NaN`/`gian lận`, xuất CSV & HTML, viewport 390px không tràn ngang (844 ms)

**`tests/e2e/quiz/browser.spec.ts` (2/2 đạt, 4,4 s):**
14. Đề mã hóa bằng lõi mở được trên web học sinh thật và xóa `#k=` khỏi URL (1,0 s)
15. Mất 20% số lần gửi và rớt mạng giữa bài: giáo viên nhận đúng 1 bài, đủ đáp án (2,2 s)

---

## 5. Trạng thái ADR & điểm lệch nhỏ cần đồng bộ

| ADR | Trạng thái | Điểm cần lưu ý |
| --- | --- | --- |
| [ADR 0001](../decisions/0001-kien-truc-mvp.md) | Đã duyệt | Mọi thư viện thực dùng (`@xmldom/xmldom`, `fflate`, `papaparse`, `idb`, `react`, `react-dom`, `vite`, `vitest`, `@playwright/test`, `eslint`, `typescript`, `@types/react*`) đều nằm trong danh sách duyệt. `qrcode-generator` không dùng (QR thuần TS). `@vitest/browser-playwright` đã duyệt nhưng chưa cấu hình chạy CI. |
| [ADR 0002](../decisions/0002-schema-va-api.md) | Đã cập nhật qua đợt 3 & PR #37 | `packages/core/src/export/report.ts` mới hỗ trợ `"csv"`; xuất `"html"` đang đặt ở `apps/web/src/teacher/report/reportHtml.ts` (chưa đồng nhất vào lõi/ADR 0002). Chưa ghi cập nhật PR #40–#42 vào mục Sửa đổi. |
| [ADR 0003](../decisions/0003-nguong-simhash.md) | Đã duyệt (`maxHamming = 3`) | **Lệch tài liệu:** bảng trong ADR 0003 vẫn ghi `precision = 0,930 / recall = 0,869` (trước PR #22), trong khi ADR 0002 ghi số sau PR #22 là `precision = 0,971 / recall = 0,869`. Chưa đo trên kho đề thật. |
| [ADR 0004](../decisions/0004-nguong-phan-tich.md) | **Đã duyệt tạm** trên fixture giả lập (Ada, 23/12/2026) | **`minItemsForHt` vẫn là `10`** trong `packages/core/src/analyze/analyze.ts:44` (đề xuất nâng lên **`15`** chưa áp vào mã). Mới đo trên 3 fixture mô phỏng ngẫu nhiên (`k = 4`), chưa có dữ liệu lớp thật, chưa có câu khó sai đáp án. |
| [ADR 0005](../decisions/0005-du-lieu-hoc-sinh.md) | Đã duyệt mốc **7 / 180 ngày** (ZaMinVo, 23/12/2026) | **Lệch thiết kế ↔ mã:** ADR 0005 mục 5 ghi *"bỏ `#k=` khỏi thanh địa chỉ… Chưa đề xuất làm; chờ quyết định"* (vì tải lại trang sẽ phải quét lại QR), nhưng `apps/web/src/student/StudentApp.ts:75` (PR #34) **đã** gọi `history.replaceState` xóa `#k=` khỏi URL. Cần Ada/ZaMinVo chốt lại câu chữ và hướng dẫn học sinh. |

---

## 6. Bảo mật, dữ liệu & những gì chưa kiểm tra thủ công

- **Phụ thuộc & chuỗi cung ứng:** `npm ci --ignore-scripts` báo `0 vulnerabilities`; `apps/relay` không có phụ thuộc bên thứ ba; GitHub Actions trong `.github/workflows/ci.yml` đều ghim theo commit SHA đầy đủ (6/6 dòng `uses:`), `permissions: contents: read`.
- **Dữ liệu & quyền riêng tư:** Không có fixture học sinh thật trong repo. Màn chiếu trực tiếp chỉ hiện `student_code`. Bảng CSV học sinh không xuất `attempt_id`.
- **Biên bản rà soát an toàn & kiểm chứng SW ghép của Kestrel trên `main` `d1348b0` (0 `blocker`, 2 `condition` ngoài mã nguồn, 4 `note`):**
  - **Ablation Service Worker (`#38 + #39`, Chromium, TCP blackhole):**
    - Nguyên nhân A (`blackhole deploy=false`): trước `3/3 HANG/timeout` → sau ghép **`5/5 ok`** (`3.043–3.061 ms`, TB `3.053 ms`).
    - Nguyên nhân B (`blackhole deploy=true`, `delay=0..14 ms`): trước `orig 2/20 HANG/timeout`, `no-claim 5/30 HANG/timeout` → sau ghép **`30/30 ok`** (`3.044–3.302 ms`, TB `3.069 ms`).
  - **PR #40 (báo cáo CSV/HTML):** **Đạt** — `reportHtml.ts` thoát `& < > " '` trên mọi chuỗi, tự chứa, không `<script>`/tài nguyên ngoài; `report.ts` & `csv.ts` chặn formula injection ở đầu ô (`^[=+\-@\t\r\n]`) và sau `[;\t\r\n]`, luôn bọc ngoặc kép, có BOM UTF-8.
  - **PR #41 (ADR 0005):** **Đạt** — `handleClearAllClassData` chỉ xóa `attempts`/`sessions`, giữ nguyên 4 store kho đề (`questions`, `warnings`, `meta`, `media`); `teacher_token` chỉ gửi qua header `Authorization: Bearer`; lỗi relay vẫn xóa `attempts` và giữ `sessions` kèm `expires_at`; phía học sinh tự xóa `updated_at >= 7 ngày`, giữ bài chờ gửi `< 24 giờ`.
  - **PR #42 (relay SQLite WAL):** **Đạt** — kiểm chứng trực tiếp `relay-wal-audit.mjs` với `secure_delete = ON`, `foreign_keys = ON`, `journal_mode = WAL`:
    - `ack()`: `-wal` `28.872 B` (`found: true`) → **`0 B` (`found: false`)**, DB `found: false`.
    - `DELETE /v1/sessions/:id`: DB `found: true` → **`found: false`**, `-wal` **`0 B` (`found: false`)**.
    - `sweep()` sau `INSERT OR REPLACE`: `-wal` `49.472 B` (`found: true`) → **`0 B` (`found: false`)**, DB `found: false`.
    - `sweep()` phiên hết hạn: DB `found: true` → **`found: false`**, `-wal` **`0 B` (`found: false`)**.
  - **Quét secrets:** `git ls-files` chỉ có `deploy/.env.example` (biến rỗng + ghi chú `chmod 600`); quét `AKIA`, `ghp_`, `gho_`, `github_pat_`, `sk-`, `xox*`, `PRIVATE KEY`, `AIza`, `glpat-` trả về **`NO_SECRET_PATTERNS_FOUND`**.
  - **4 ghi chú nhỏ (không chặn release):**
    1. `reportHtml.ts:67-78`: `dist` escape `opt` 2 lần (an toàn XSS, chỉ hiển thị xấu nếu mã phương án có ký tự đặc biệt).
    2. `LiveView.ts:547-561`: xóa nhiều phiên mà relay lỗi một phần thì state `session` đang mở trên màn hình vẫn giữ tới khi tải lại (dù `pulled` đã xóa).
    3. `student/storage.ts:84-98`: `clearExpiredStudentSessions` chỉ duyệt khóa trong `attempts` (bản ghi mồ côi nếu có ở `exams`/`reveals` do `clearOtherSessions` hoặc nút xóa tay dọn).
    4. `packages/core/src/export/report.ts:21-22`: `metric()` chưa kiểm tra `Number.isFinite` khi `value !== null` (rủi ro rất thấp vì `analyze` chỉ trả số hữu hạn hoặc `null`).
- **Chưa kiểm tra thủ công (chưa suy diễn là đạt):**
  - Chưa chụp ảnh màn hình / duyệt trực quan giao diện web: banner nhắc 180 ngày, hộp thoại "Xóa dữ liệu lớp", bảng báo cáo, màu cờ, và bản in PDF (`window.print()`).
  - Chưa thử trên trình duyệt/thiết bị thật ngoài Chromium headless trên Linux (chưa thử Safari/iOS WebKit, Firefox, Android Chrome thực tế).
  - Chưa thử với tệp `.docx` Word thật chứa MathType/OLE/ảnh thực tế và mở tệp xuất ra bằng Microsoft Word / Apple Pages.
  - Chưa đo tải mạng thật, TLS, reverse proxy Caddy, NAT trường học thật hay buổi thi kéo dài 45 phút (số đo loopback nén ~1,1 s).
  - Chưa chạy thử rollback (revert) thực tế cho `#38–#42`.
  - `adr-0005.spec.ts` kiểm tra giữ nguyên 3 store `questions`, `warnings`, `meta` nhưng chưa gieo và đếm store `media` (kiểm mã `teacher/storage.ts:303` thấy `clearAllData()` tách biệt khỏi xóa phiên).

---

## 7. Rủi ro & điều kiện còn mở (Khả năng × Tác động)

| # | Điều kiện / Rủi ro | Mức | Khả năng × Tác động | Chủ sở hữu | Phân loại |
| --- | --- | :---: | --- | --- | --- |
| 1 | Rà soát an toàn cuối trên `d1348b0` (PR #40–#42, secrets, CI SHA, ablation SW `#38 + #39`) | — | — | Kestrel | **Đã xong (0 blocker)** |
| 2 | Chưa dựng VPS, tên miền, HTTPS/TLS production và chưa kiểm chứng deploy/rollback thật (chỉ cần cho quiz online; quyết định ZaMinVo "chưa cần thiết") | Cao | Chắc chắn × Cao (với online) | ZaMinVo / Kestrel | **Bắt buộc trước khi cho lớp thi online** |
| 3 | `minItemsForHt` còn ở `10` (mã `analyze.ts:44`), gây 4/36 (đến 10/36 nếu chấm đáp án thật) `LOW_HT` báo nhầm trên đề 12 câu | Trung bình | Cao × Trung bình | Lin (Ada giao) | Nên sửa trước lớp thật |
| 4 | Ngưỡng ADR 0004 (và ADR 0003 sau PR #22) chưa hiệu chỉnh trên dữ liệu lớp thật ẩn danh / kho đề thật | Trung bình | Trung bình × Trung bình | Rigel + Ada | Theo dõi khi pilot có ≥ 3 lớp thật |
| 5 | Chưa kiểm tra trực quan (banner 180 ngày, hộp thoại xóa, báo cáo, bản in PDF) và Safari/WebKit điện thoại thật | Trung bình | Trung bình × Trung bình | Pixel / Rigel | Nên làm trước release công khai |
| 6 | Chưa thử `.docx` Word thật có MathType/OLE/ảnh và mở lại trên Word/Pages | Trung bình | Cao × Trung bình | Rigel / ZaMinVo | Nên làm trước khi khuyến nghị dùng `.docx` thật |
| 7 | Chưa thống nhất hành vi xóa `#k=` khỏi URL học sinh (ADR 0005 nói chưa làm, mã đã xóa → tải lại trang mất khóa, phải quét lại QR) | Thấp–TB | Trung bình × Thấp | Ada / Pixel | Chốt & cập nhật ADR 0005 + ghi chú người dùng |
| 8 | Chưa đo buổi thi 45 phút qua mạng thật / NAT trường / reverse proxy Caddy (WAL disk tăng tạm tới ~4,95 MiB khi tải dồn) | Thấp–TB | Trung bình × Trung bình | Kestrel / Rigel | Kiểm tra khi dựng staging |
| 9 | Chưa thử với giáo viên thật (hoãn theo quyết định ZaMinVo 23/12/2026) | Trung bình | Chưa biết × Trung bình | Ada / ZaMinVo | Sau RC |
| 10 | Nhỏ: `adr-0005.spec.ts` chưa đếm store `media`; `exportReport` chưa có `"html"` ở lõi; `@vitest/browser-playwright` chưa bật CI; bảng ADR 0003 chưa cập nhật số sau PR #22 | Thấp | Thấp × Thấp | Rigel / Lin | Ghi nhận backlog |

---

## 8. Triển khai, quay lui (rollback), giám sát và thông báo

### 8.1. Thứ tự phát hành (chỉ khi ZaMinVo duyệt)
1. Đóng mục #1 (ký xác nhận Kestrel) và nếu cần dùng `.docx`/báo cáo cho lớp thật thì đóng thêm #3, #5, #6.
2. Khi ZaMinVo duyệt hạ tầng: dựng relay trên VPS Linux có Docker + Compose v2, cấu hình `deploy/.env` (`chmod 600`), trỏ DNS để Caddy tự cấp TLS, xác nhận `healthcheck` xanh và log không chứa body/token/URL.
3. Triển khai web tĩnh trên HTTPS (trình duyệt bắt buộc HTTPS cho WebCrypto và Service Worker).
4. Kiểm tra nhanh sau phát hành (smoke test trên HTTPS thật): tạo phiên thử → quét QR từ điện thoại thật (cả iOS Safari & Android Chrome) → tắt/bật mạng → nộp bài → kéo & ack → xuất CSV/HTML/in PDF → "Xóa dữ liệu lớp" và xác nhận relay trả `404`.
5. Chỉ phát hành **ngoài giờ kiểm tra** (theo `deploy/README.md`: đổi bản relay làm ngắt kết nối vài giây).

### 8.2. Phương án quay lui (rollback)
- **Relay:** `deploy/deploy.sh rollback` (ảnh cũ được giữ trên máy chủ; **không** chạy `docker image prune -a`). Bản mới không đạt healthcheck sẽ tự quay về bản trước. Nếu đổi `compose.yaml` hoặc `Caddyfile`, checkout commit cũ rồi chạy lại `deploy/deploy.sh`.
- **Dữ liệu relay:** Volume `relay-data` chỉ chứa bản mã tạm (TTL 24 giờ, không sao lưu); không có migration DB phá hủy giữa các bản MVP hiện tại.
- **Web:** Triển khai lại bản build tĩnh trước; service worker mới chỉ kích hoạt khi nhận `SKIP_WAITING` (PR #39), nên bản web đang mở không tự thay đổi giữa chừng.
- **Cắt rủi ro khẩn cấp:** nếu relay sự cố, giáo viên vẫn dùng luồng offline (nhập/trộn đề) và nhập bài giấy bằng CSV.

### 8.3. Giám sát & thông báo sau phát hành
- **Giám sát (không log dữ liệu học sinh):** healthcheck relay, dung lượng đĩa volume `relay-data` (đặc biệt file WAL), RSS RAM, số lỗi `429`/`5xx` tổng hợp. Không bật access log chứa URL hay body.
- **Lưu ý hướng dẫn người dùng (migration notes):**
  - Web học sinh xóa `#k=` khỏi thanh địa chỉ ngay khi mở bài (PR #34): nếu học sinh đóng tab hoặc tải lại trang khi khóa không còn trên URL, cần quét lại QR (nên thông báo rõ trong hướng dẫn phòng thi trước khi chốt mục #7).
  - Phiên trên máy giáo viên quá 180 ngày sẽ hiện nhắc xóa; dữ liệu trên máy học sinh tự xóa sau 7 ngày (trừ bài đang chờ gửi trong 24 giờ). Các tệp đã tải về (CSV/HTML/PDF) nằm ngoài tầm ứng dụng, giáo viên tự quản lý.
  - Báo cáo phân tích chỉ mang tính gợi ý ("cần xem lại"), không thay thế quyết định chuyên môn của giáo viên; bài giấy không có dữ liệu thời gian nên bỏ qua cờ trả lời quá nhanh.

---

## 9. Bước tiếp theo đề xuất

1. **Trình ZaMinVo duyệt kết luận Cổng 2 (`Ready with conditions`)** và chốt phạm vi bản phát hành (RC offline/bài giấy ngay, hay đợi thêm VPS cho quiz online).
2. **Nếu dùng RC nội bộ ngay (offline / bài giấy):** giao Lin sửa `minItemsForHt: 10 → 15` (mục #3, kèm 4 `note` nhỏ nếu gom gọn) + Pixel/Rigel kiểm tra trực quan báo cáo/in PDF (mục #5) và đồng bộ ADR 0003/0005.
3. **Trước khi mở thi online công khai:** ZaMinVo duyệt chi phí/môi trường VPS + tên miền (mục #2) và chốt hành vi `#k=` (mục #7).
