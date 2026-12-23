# Kế hoạch thiết kế lại giao diện VietExam bằng Ant Design (Cổng 1 — đã duyệt)

- **Ngày:** 2026-12-23
- **Người lập:** Pixel (Kỹ sư giao diện)
- **Trạng thái:** **ĐÃ DUYỆT bởi ZaMinVo (2026-12-23 ~17:00), duyệt tất cả.** Quyết định: thêm `antd@6.7.4` (chưa thêm `@ant-design/icons`); giữ `createElement` (`.ts`), không chuyển JSX; màn học sinh không dùng `antd`; làm tuần tự 4 PR A → B → C → D. Lỗi Báo cáo của Lin đã merge (PR #45, `610b337`).
- **Bản đối chiếu:** `VietExam` `main` ở `da685de` (đã merge PR 1 `#44` `ui/plain-copy-shell`).
- **Tài liệu liên quan:**
  - ADR 0001 (`docs/decisions/0001-kien-truc-mvp.md`) — `antd` **chưa** có trong danh sách thư viện đã duyệt.
  - Kế hoạch cũ `docs/plans/2026-12-23-giao-dien-gon.md` — phần PR 2 và PR 3 **chưa làm**, được **gộp thẳng** vào kế hoạch này để không làm hai lần.
  - **Không đụng logic tab Báo cáo:** Lin đang sửa riêng lỗi tab Báo cáo trên nhánh `fix/report-broken`.

## 0. Hướng giao diện đã chọn: Hướng 3 "Giáo dục thân thiện" (ZaMinVo chọn 2026-12-23 ~17:15)

- **Lý do:** ZaMin muốn giao diện "wow hơn"; Pixel làm 3 mockup (`ui-wow-options/README.md` trong thư mục làm việc của Ada), ZaMin chọn **Hướng 3**.
- **Token `antd`:** `colorPrimary: "#0f766e"`, `colorBgLayout: "#faf6f0"`, `colorBorder: "#e7e0d6"`, nhấn phụ hổ phách `#b45309` / nền `#fef3c7`. Chữ chính `#1f2933`, chữ phụ `#52606d` (đều ≥ 4,5:1).
- **Bố cục:** bỏ `Sider` của PR A, thay bằng **top bar + thanh `Steps` ngang** `Nhập đề → Trộn đề → Tổ chức thi → Xem báo cáo`; Cảnh báo, Kho câu hỏi, Trùng lặp là mục con của bước "Nhập đề". Điện thoại `< 768px`: `Steps` dạng gọn (`size="small"`, chỉ hiện bước hiện tại) + `Drawer` như PR A.
- **Báo cáo:** thêm thẻ "Gợi ý chữa bài trên lớp" (câu sai nhiều nhất) — làm ở PR D, chỉ đọc số liệu có sẵn, không đổi logic báo cáo.
- **Ràng buộc giữ nguyên:** không thêm gói; màn học sinh không tải `antd`; In PDF vẫn nền trắng.
- **Thứ tự PR mới:** A (đã merge `e976785`) → **A2 `ui/theme-friendly`** → B → C → D. B–D áp cùng phong cách thẻ/khoảng cách của Hướng 3.

---

## 1. Gói cần thêm, kích thước bundle, offline/SW và locale `vi_VN`

### Gói đề xuất (cần ZaMin duyệt bổ sung vào ADR 0001)

| Gói | Phiên bản (npm 23/12/2026) | Peer deps | Mục đích | Khuyến nghị |
| --- | --- | --- | --- | --- |
| `antd` | `6.7.4` | `react >= 18`, `react-dom >= 18` (tương thích React 19 hiện có) | Hệ component giao diện chính (`ConfigProvider`, `Layout`, `Menu`, `Upload`, `Table`, `Alert`, `Tag`, `Tooltip`, `Modal`, `Statistic`…) | **Bắt buộc** |
| `@ant-design/icons` | `6.3.4` | `react >= 16` | Biểu tượng chuẩn đồng bộ với Ant Design (tree-shake theo từng icon) | **Tùy chọn** — có thể bỏ ở đợt đầu nếu muốn gọn (dùng ký tự `✓`, `↑`, `↓` + SVG nhỏ sẵn có) |

- **Ghi chú:** `antd` có `module: "es/index.js"`, `sideEffects: "*.css"`, dùng CSS-in-JS (`@ant-design/cssinjs`), **không gọi CDN/font ngoài**.
- **Unpacked size trên npm:** `antd@6.7.4` ≈ 52.2 MB, `@ant-design/icons@6.3.4` ≈ 11.1 MB (chỉ ảnh hưởng `node_modules`, bundle build ra được tree-shake).

### Kích thước bundle trước / sau (ước tính)

Số đo **hiện tại** trên `VietExam/apps/web/dist/assets/` (bản build thực tế ngày 23/12/2026):

| Tài nguyên | Hiện tại (raw) | Hiện tại (gzip) | Ước tính sau Ant Design (gzip) |
| --- | --- | --- | --- |
| `index-*.js` (vỏ + cả giáo viên & học sinh) | 484.4 kB | 152.5 kB | **~500–650 kB** (giáo viên, nếu gom chung) |
| `index-*.css` | 16.5 kB | 3.7 kB | **~5–8 kB** (phần lớn CSS chuyển sang CSS-in-JS của antd) |
| `docxWorker-*.js` (tải khi nhập `.docx`) | 109.7 kB | 40.3 kB | 40.3 kB (không đổi) |
| **Gói học sinh (nếu tách chunk + không dùng `antd`)** | (chung gói trên) | (chung 152.5 kB) | **~60–90 kB** (nhẹ trên điện thoại 3G/4G) |

*(Số sau `antd` là **ước tính** dựa trên tập component dùng thực tế, sẽ đo lại chính xác bằng `vite build` ở PR A.)*

### Ảnh hưởng offline & Service Worker
- `antd` chạy hoàn toàn trong JS (CSS-in-JS), **không cần tải font hay CSS từ internet** → vẫn giữ đúng yêu cầu không gọi mạng ra ngoài.
- `vite.config.ts` (`serviceWorkerBuildId`) đã tự liệt kê mọi tệp `.js`/`.css` trong `/assets/` vào `EXTRA_PRECACHE_URLS` của `apps/web/public/sw.js` → sau lần tải đầu, toàn bộ chunk của giáo viên (và học sinh nếu tách chunk) được precache đầy đủ để chạy offline.
- **Lưu ý:** vì chunk giáo viên lớn hơn ~3–4×, lần tải đầu trên Wi-Fi trường sẽ lâu hơn 1–2 giây nhưng các lần sau lấy từ cache cục bộ. `sw.js` vẫn giữ nguyên nguyên tắc **không cache `/v1/` hay dữ liệu học sinh**.

### Locale tiếng Việt (`vi_VN`)
- Bọc ứng dụng giáo viên trong `<ConfigProvider locale={viVN} theme={...}>` dùng `import viVN from "antd/locale/vi_VN"` (đi kèm sẵn trong `antd`, không thêm gói).
- Mọi nhãn mặc định của `Table`, `Empty`, `Modal`, `Upload`, `Pagination`… tự chuyển sang tiếng Việt.

---

## 2. JSX (`.tsx`) hay tiếp tục `createElement` (`.ts`)?

Hiện trạng repo:
- `tsconfig.json` gốc bao gồm `apps/*/src/**/*` và kế thừa `tsconfig.base.json` (không có `"jsx"` và `"lib": ["ES2023"]`).
- `apps/web/tsconfig.json` **đã có** `"jsx": "react-jsx"` và `"lib": ["ES2023", "DOM", "DOM.Iterable"]`.
- `npm run typecheck` chạy: `tsc -p tsconfig.json && tsc -p packages/core/tsconfig.json && tsc -p apps/web/tsconfig.json`.

| Phương án | Ưu điểm | Nhược điểm |
| --- | --- | --- |
| **A. Tiếp tục `createElement` (`.ts`)** *(khuyến nghị cho đợt này)* | **Không chạm** `tsconfig.json` gốc, `tsconfig.base.json`, `eslint.config.js` hay `packages/*`; diff PR nhỏ, dễ review, dễ `git revert`; không xung đột nhánh khác. | Viết layout lồng nhau (`Layout` → `Card` → `Table` → `Tooltip`) dài hơn JSX một chút. |
| **B. Chuyển `.ts` → `.tsx`** | Cú pháp gọn, chuẩn React/Ant Design, dễ bảo trì về lâu dài. | Phải sửa `tsconfig.json` gốc (thêm `"jsx": "react-jsx"` hoặc bỏ `apps/web` khỏi `include` gốc vì đã có `apps/web/tsconfig.json`), đổi tên toàn bộ file UI → diff lớn và dễ xung đột nhánh `fix/report-broken` của Lin. |

**Đề xuất:** Làm đợt Ant Design này với **Phương án A (`createElement`, `.ts`)** để không sửa cấu hình gốc và không gây xung đột với `fix/report-broken`. Nếu ZaMin muốn chuyển sang `.tsx`, làm **1 PR cơ học riêng** sau khi toàn bộ giao diện ổn định.

---

## 3. Bố cục mới & component Ant Design cho từng màn

Tất cả mục còn lại từ `2026-12-23-giao-dien-gon.md` (PR 2 & PR 3) được **gộp vào đây**: ít chữ, bỏ thuật ngữ dev, đánh số **`Câu N`** thống nhất qua helper `apps/web/src/teacher/labels.ts`, tránh `-0.00`, và đổi nhãn `"Độ giống (0–16)"` → **`"Mức khác biệt cho phép"`** (kèm giải thích 1 dòng: `0 = giống hệt, số càng lớn càng dễ gom câu gần giống`).

### Kiến trúc tách tải (giáo viên vs học sinh)

```mermaid
flowchart LR
  Entry["main.ts (kiểm tra đường dẫn)"]
  Entry -->|"/s/... hoặc /student"| Student["StudentApp (nhẹ, không antd)"]
  Entry -->|"/"| Teacher["TeacherApp (Ant Design + vi_VN)"]
  Teacher --> Shell["Layout: Sider/Header + Menu + Steps"]
```

### Phác thảo khung giáo viên (desktop)

```text
+-------------------------------------------------------------------+
| [VE] VietExam                                    ● Sẵn sàng offline|
+--------------+----------------------------------------------------+
| ① Nhập tệp   | Nhập tệp đề thi                                    |
| ② Cảnh báo 4 | Chọn tệp CSV hoặc Word (.docx) từ máy tính.        |
| ③ Kho câu 15 | +------------------------------------------------+ |
| ④ Trùng lặp  | |   [↑] Kéo thả hoặc chọn tệp để nhập            | |
| ⑤ Trộn đề    | |       [Chọn tệp]   [Dùng dữ liệu mẫu]          | |
| ⑥ Trực tiếp  | +------------------------------------------------+ |
| ⑦ Báo cáo    | ▸ Định dạng tệp hỗ trợ (thu gọn)                   |
+--------------+----------------------------------------------------+
```

### Phác thảo màn học sinh (điện thoại 390px — giữ nhẹ, KHÔNG dùng `antd`)

```text
+-----------------------------+
| [VE] Kiểm tra nhanh · Mã 101|
| ● Trực tuyến · Đã lưu #2    |
+-----------------------------+
| [1] [2] [3] [4] ... [Nộp]   |
+-----------------------------+
| Câu 2                       |
| Nội dung câu hỏi...         |
|  (A) Phương án A            |
|  (B) Phương án B            |
|  (C) Phương án C            |
|  (D) Phương án D            |
| [Câu trước]      [Câu tiếp] |
+-----------------------------+
```

### Chi tiết từng màn (component `antd` + thay đổi nội dung)

| Màn | Component `antd` | Tinh gọn chữ & gộp từ kế hoạch cũ |
| --- | --- | --- |
| **Vỏ chung (`TeacherApp`)** | `ConfigProvider` (`vi_VN`), `Layout` (`Header`, `Sider`/`Drawer` trên mobile), `Menu` có `Badge` số cảnh báo/câu, `Steps` gọn gợi ý luồng | Footer rút gọn: `VietExam · Dữ liệu lưu trên máy bạn`. Bỏ mọi tên package/thư viện. |
| **1. Nhập tệp** (`ImportView`) | `Upload.Dragger`, `Button`, `Radio.Group` (Gộp / Thay cả kho), `Alert`, `Statistic`, `Collapse` | Mô tả 1 câu. Thu gọn bảng định dạng CSV/DOCX vào `Collapse` mặc định đóng. Bỏ chữ `Web Worker`. |
| **2. Cảnh báo** (`WarningsView`) | `Segmented` / `Tabs` lọc mức độ, `Table` (responsive `scroll={{ x: true }}`), `Tag`, `Tooltip`, `Empty` | Giữ nhãn tiếng Việt từ PR 1 (`Dòng N`, `Đoạn N`, `Thiếu đáp án`…), mã kỹ thuật gốc để trong `Tooltip`. |
| **3. Kho câu hỏi** (`BankView`) | `Input.Search`, `Select` (chủ đề), `Card` hoặc `List`, `Tag`, `Switch` (Khóa thứ tự), `Popconfirm` (Xóa/Xóa kho), `Empty` | **Gộp PR 2 cũ:** đánh số **`Câu N`** thay hash; bỏ `IndexedDB`, `(BM25)`, chip `Hash độ tin cậy thấp`, khối placeholder `Xuất đề .docx`; đáp án đúng dùng nền xanh + `✓` thay vì lặp chữ `(đáp án đúng)`. |
| **4. Trùng lặp** (`DuplicatesView`) | `InputNumber` / `Slider` trong `Collapse`, `Card` so sánh 2 cột (`Row`/`Col`), `Tag`, `Button`, `Empty` | **Sửa nhãn:** `"Độ giống (0–16)"` → **`"Mức khác biệt cho phép"`** (mặc định `3`). Hiện **`Câu A` / `Câu B`** bằng số thứ tự `Câu N`, `Dòng N`; bỏ hash dài. |
| **5. Trộn đề** (`MixView`) | `Form`, `InputNumber`, `Input`, `Checkbox`, `Table` (xem trước & chọn câu), `Space`, `Button`, `Tag`, `Alert` | **Gộp PR 2 cũ:** bỏ `mixExam`, `@vietexam/core`, `NFC`, `keep_option_order = true`; đổi `Seed tất định` → `Mã trộn (để tạo lại cùng đề)`; thay hash bằng `Câu N`; bỏ khung cuộn thấp cắt danh sách chọn câu. |
| **6. Trực tiếp** (`LiveView`) | `Card`, `Statistic`, `Tag`, `Collapse` (`Cài đặt nâng cao` chứa địa chỉ relay), `Modal` hoặc view toàn màn hình cho **Màn chiếu**, `Table`, `Popconfirm` | **Gộp PR 3 cũ:** bỏ `AES-256-GCM`, `#k=`, `(SSE)`, `ack`; đổi `SSE trực tiếp` → `Đang kết nối`, `Đã vào (SSE)` → `Đã vào`, `Đã nộp (SSE)` → `Đã nộp`, `Kéo bài & ack` → `Tải bài về máy`. Màn chiếu **chỉ hiện `student_code`**. |
| **7. Báo cáo** (`ReportView`) | `Statistic`, `Alert`, `Table`, `Tag`, `Tooltip`, `Collapse` (`Giải thích chỉ số`), `Button` (Xuất CSV/HTML/In) | **Chỉ thay vỏ/trình bày sau khi Lin merge `fix/report-broken`.** Gộp PR 3 cũ: cột `Câu N`, `Mã HS`, `Độ khó (p)`, `Độ phân biệt`, ẩn chú thích `< 20` khi lớp ≥ 20, gộp cảnh báo bài giấy còn 1 chỗ, ẩn cột tốc độ khi toàn bộ bài giấy, sửa `-0.00` → `0.00`, `white-space: nowrap` cho tiêu đề/phương án nhiễu. |
| **8. Màn học sinh** (`StudentApp`) | **Không dùng `antd`** — giữ HTML/CSS thuần nhẹ + token màu đồng bộ từ theme `antd` | **Gộp PR 3 cũ:** bọc lỗi JSON/HTML thành câu tiếng Việt dễ hiểu (không lộ `Unexpected token '<'`). Giữ nguyên E2EE, `#k=`, hàng đợi offline IndexedDB, nút xóa dữ liệu trên máy. |

---

## 4. Chia PR nhỏ, phạm vi file, e2e & hoàn tác

Tổng cộng **4 PR nhỏ**, làm tuần tự để dễ review và rollback:

### PR A — `ui/antd-shell`: Nền Ant Design, tách tải giáo viên/học sinh & vỏ ứng dụng
- **Thay đổi:** thêm `antd` (và `@ant-design/icons` nếu ZaMin duyệt) vào `apps/web/package.json` + cập nhật ADR 0001 + `package-lock.json`; tách dynamic `import()` trong `main.ts` giữa `TeacherApp` và `StudentApp`; tạo `apps/web/src/teacher/theme.ts` (token màu VietExam) + `apps/web/src/teacher/labels.ts` (`Câu N`, định dạng số tránh `-0.00`); dựng vỏ `Layout` + `Menu` + `ConfigProvider locale={viVN}` trong `TeacherApp.ts`.
- **Kiểm chứng:** đo và ghi lại kích thước bundle thực tế trước/sau; kiểm tra offline reload của SW vẫn precache đủ chunk mới.
- **File:** `apps/web/package.json`, `package-lock.json`, `apps/web/src/main.ts`, `apps/web/src/teacher/TeacherApp.ts`, `apps/web/src/teacher/theme.ts` (mới), `apps/web/src/teacher/labels.ts` (mới), `apps/web/src/styles.css`.

### PR A2 — `ui/theme-friendly`: Áp Hướng 3 cho vỏ ứng dụng
- **Thay đổi:** token Hướng 3 trong `theme.ts`; đổi vỏ `TeacherApp.ts` từ `Sider` sang top bar + `Steps` (bấm bước để chuyển màn, `Badge` cảnh báo giữ nguyên); nền kem, thẻ bo góc; bản điện thoại không tràn ngang.
- **File:** `apps/web/src/teacher/TeacherApp.ts`, `apps/web/src/teacher/theme.ts`, `apps/web/src/styles.css`, e2e điều hướng nếu bắt buộc (`apps/web/e2e/teacher-flow.spec.ts`).
- **Nghiệm thu:** ảnh 1280px và 390px giống mockup Hướng 3; điều hướng bằng bàn phím (Tab/Enter); màn học sinh vẫn không tải `antd`; tăng ≤ 5 kB gzip ở chunk giáo viên; 6 kiểm tra bắt buộc đạt.

### PR B — `ui/antd-authoring`: Nhập tệp, Cảnh báo, Kho câu hỏi, Trùng lặp
- **Thay đổi:** chuyển 4 màn soạn đề sang component `antd`, gộp toàn bộ mục PR 2 cũ cho `BankView`/`DuplicatesView`, đổi nhãn **`"Mức khác biệt cho phép"`**, đánh số `Câu N`.
- **File:** `apps/web/src/teacher/components/{ImportView,WarningsView,BankView,DuplicatesView}.ts`, `apps/web/src/styles.css`.
- **E2E bị ảnh hưởng (giữ nguyên ý assert, ưu tiên `getByRole`/`data-testid`):**
  - `apps/web/e2e/docx-import.spec.ts`
  - `apps/web/e2e/full-flow.spec.ts`
  - `apps/web/e2e/teacher-flow.spec.ts`

### PR C — `ui/antd-mix-live`: Trộn đề & Trực tiếp
- **Thay đổi:** chuyển `MixView` và `LiveView` sang component `antd`, gộp toàn bộ mục PR 2/PR 3 cũ (`Mã trộn`, `Tải bài về máy`, thu gọn địa chỉ relay vào `Collapse`, `Modal`/chế độ màn chiếu chỉ hiện `student_code`).
- **File:** `apps/web/src/teacher/components/MixView.ts`, `apps/web/src/teacher/live/LiveView.ts`, `apps/web/src/styles.css`.
- **E2E bị ảnh hưởng:** `apps/web/e2e/full-flow.spec.ts`, `apps/web/e2e/teacher-flow.spec.ts`, `apps/web/e2e/teacher-live.spec.ts`, `apps/web/e2e/adr-0005.spec.ts`.

### PR D — `ui/antd-report-student`: Báo cáo (sau `fix/report-broken`) & thông báo lỗi học sinh
- **Phụ thuộc:** chờ Lin merge nhánh `fix/report-broken` để tránh xung đột.
- **Thay đổi:** áp bố cục `antd` cho `ReportView` (+ đồng bộ nhãn `reportHtml.ts`), gộp toàn bộ mục sửa hiển thị Báo cáo từ PR 3 cũ (`Câu N`, `-0.00` → `0.00`, gộp cảnh báo bài giấy, ẩn cột thời gian khi toàn bài giấy); làm sạch thông báo lỗi tải đề trong `StudentApp.ts` (vẫn không dùng `antd`).
- **File:** `apps/web/src/teacher/report/{ReportView,reportHtml}.ts`, `apps/web/src/student/StudentApp.ts`, `apps/web/src/styles.css`.
- **E2E bị ảnh hưởng:** `apps/web/e2e/teacher-report.spec.ts`, `apps/web/e2e/student-offline.spec.ts`.

### Kiểm tra bắt buộc cho mỗi PR
- `npm ci --ignore-scripts`, `npm run typecheck`, `npm test`, `npm run lint`, `npm --workspace=apps/web run build`, `E2E_PORT=<cổng riêng> npm --workspace=apps/web run test:e2e`.
- Mở giao diện thật (desktop + mobile `390×844`) chụp ảnh trước/sau, kiểm tra thao tác bàn phím (Tab/Enter/Escape).

### Cách rollback
- Mỗi PR chỉ đổi lớp hiển thị và không đổi schema IndexedDB hay API relay → có thể `git revert` độc lập từng PR.
- Nếu muốn bỏ hẳn `antd`: revert PR A–D và chạy `npm install` để cập nhật `package-lock.json`; dữ liệu người dùng trong IndexedDB không bị ảnh hưởng.

---

## 5. Rủi ro & điểm cần ZaMinVo duyệt (Cổng 1)

### Rủi ro chính
1. **Tăng dung lượng tải lần đầu cho giáo viên** (ước tính từ ~156 kB → ~500–650 kB gzip). Giảm thiểu: tách riêng chunk học sinh để điện thoại học sinh không phải tải `antd`.
2. **Xung đột với `fix/report-broken` của Lin:** giảm thiểu bằng cách tách PR D làm sau cùng.
3. **Thay đổi DOM khiến selector e2e trượt** (`Table`/`Upload`/`Menu` của `antd` tạo DOM khác HTML thuần): giảm thiểu bằng cách giữ nguyên `data-testid`, `id="file-upload"`, `aria-label` và cập nhật e2e ngay trong cùng PR.
4. **Hồi quy chế độ in PDF/HTML ở Báo cáo:** CSS-in-JS của `antd` có thể ảnh hưởng khi in; cần kiểm tra bản in (`@media print`) ở PR D.
5. **Chế độ offline / SW:** phải xác nhận sau khi build tách chunk, `EXTRA_PRECACHE_URLS` trong `sw.js` chứa đủ cả chunk `antd` lẫn chunk học sinh.

### Điểm cần ZaMinVo quyết trước khi viết code
1. **Duyệt thêm thư viện vào ADR 0001:** duyệt `antd@6.7.4` — và có thêm `@ant-design/icons@6.3.4` không? *(Đề xuất: thêm `antd`, **chưa cần** `@ant-design/icons` ở đợt đầu để nhẹ bundle.)*
2. **Giữ `createElement` (`.ts`) hay đổi `.tsx`?** *(Đề xuất: giữ `createElement` trong 4 PR này để không chạm `tsconfig.json` gốc và tránh xung đột nhánh.)*
3. **Màn học sinh:** xác nhận **không dùng `antd`** ở màn học sinh để giữ nhẹ trên điện thoại? *(Đề xuất: đồng ý không dùng `antd` ở màn học sinh.)*
4. **Duyệt chia 4 PR nhỏ (A → B → C → D)** và gộp phần còn lại của kế hoạch `2026-12-23-giao-dien-gon.md` vào kế hoạch này?
