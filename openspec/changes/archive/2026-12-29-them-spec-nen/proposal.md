# Spec nền cho lõi, relay, desktop và dữ liệu đã lưu

## Why

Các phần này sắp được viết lại bằng ngôn ngữ khác và phải tương thích với bản TypeScript hiện tại. `openspec/specs/` đang trống, nên người viết test chưa có nguồn nào ngoài mã.

## What Changes

- Thêm 12 delta spec ADDED mô tả **hành vi hiện tại**: định dạng dữ liệu, mã hoá, cách gọi.
- Ghi các chỗ mơ hồ hoặc giống lỗi thành câu hỏi (mục "Cần hỏi"), chưa sửa gì.
- Không làm: không sửa mã, test, fixture, thư viện hay cấu hình; không viết test mới; không mô tả giao diện web, app di động hay triển khai; không chốt cách chuyển dữ liệu sang desktop mới.
- Tác động tới dữ liệu học sinh, chấm điểm và xuất tệp: không (chỉ thêm đặc tả).

## Capabilities

### New Capabilities

- `seeded-random`: bộ số giả ngẫu nhiên theo seed.
- `session-encryption`: khoá phiên, bản mã, liên kết tham gia.
- `exam-mixing`: trộn đề và rút câu theo ma trận.
- `item-analysis`: phân tích câu và lượt làm bài.
- `duplicate-search`: phát hiện câu trùng và tìm kiếm.
- `spreadsheet-import`: nhập ngân hàng và bài giấy từ CSV.
- `docx-import`: nhập đề từ Word.
- `file-export`: xuất CSV và Word.
- `answer-sheet-omr`: phiếu trả lời và đọc ảnh.
- `relay-api`: HTTP API của relay.
- `desktop-shell`: vỏ ứng dụng desktop.
- `stored-data`: IndexedDB, tệp sao lưu, SQLite.

### Modified Capabilities

Không có.

## Impact

Chỉ thêm `openspec/changes/them-spec-nen/`.

## Spec và test đang có

Đường dẫn gốc: `C` = `packages/core/src`, `W` = `apps/web`. "Chưa có" là chưa thấy test khẳng định hành vi đó khi rà tên test; chưa đo độ phủ.

| Spec | Test đang có | Chưa có test |
|---|---|---|
| seeded-random | `C/rng.test.ts` | vector số đầu ra theo seed chuỗi; `nextInt(6)` cố định |
| session-encryption | `C/crypto.test.ts`, `W/test/liveCrypto.test.ts`, `W/test/studentCrypto.test.ts`, `tests/e2e/quiz/browser.spec.ts` | vector giải mã cố định; lỗi khi không có `crypto.subtle` |
| exam-mixing | `C/mix/mix.test.ts`, `C/blueprint/blueprint.test.ts`, `W/e2e/mix-save.spec.ts`, `W/e2e/matrix-link.spec.ts` | vector mã đề, `exam_id`, `drawByBlueprint`; biên 899 mã đề; công thức rải chủ đề |
| item-analysis | `C/analyze/analyze.test.ts`, `C/analyze/variants.test.ts`, `packages/core/test/analyze-fixtures.test.ts`, `tests/analysis-fixtures.test.ts` | `INVALID_SELECTION` và `DUPLICATE_ANSWER` theo từng mã; thứ tự cảnh báo |
| duplicate-search | `C/dedup/dedup.test.ts`, `C/search/search.test.ts`, `packages/core/test/dedup-fixtures.test.ts`, `tests/dedup-fixtures.test.ts` | vector SimHash; biên đúng 8 từ; công thức điểm BM25 |
| spreadsheet-import | `C/import/csv.test.ts`, `C/import/paper.test.ts` | vector id và `attempt_id`; từng điều kiện `BAD_ROW`; cột trùng |
| docx-import | `C/import/docx.test.ts`, `W/e2e/docx-import.spec.ts` | chương và `MULTIPLE_VARIANTS`; tên media; mục zip mã hoá hoặc phương thức lạ |
| file-export | `C/export/csv.test.ts`, `C/export/csv-semicolon.test.ts`, `C/export/report.test.ts`, `C/export/docx.test.ts`, `W/test/coreAdapter.test.ts` | dòng "Môn:" và nhãn mức trong Word; số phương án khác nhau trong CSV đề |
| answer-sheet-omr | `C/omr/layout.test.ts`, `C/omr/read.test.ts`, `C/omr/events.test.ts`, `W/src/teacher/omr/sheetSvg.test.ts`, `W/e2e/omr-scan.spec.ts` | toạ độ mm chính xác; `BAD_IMAGE` theo từng điều kiện; `MULTIPLE_SHEETS` |
| relay-api | `apps/relay/test/relay.test.ts`, `tests/e2e/quiz/browser.spec.ts`, `tests/e2e/quiz/load.test.ts` | `seq` cũ sau khi đóng; biên `ends_at`; thứ tự kiểm khi tạo phiên; `TRUST_PROXY` |
| desktop-shell | `apps/desktop/test/policy.test.ts`, `apps/desktop/test/entitlements.test.ts`, `apps/desktop/e2e/teacher.spec.ts` | một thể hiện; thuộc tính cửa sổ; fuses và nội dung gói; menu |
| stored-data | `W/e2e/bank-storage.spec.ts`, `W/test/retention.test.ts`, `W/e2e/student-offline.spec.ts`, `W/e2e/phone-scan*.spec.ts`, `apps/relay/test/relay.test.ts` | lược đồ từng store của học sinh và máy quét; `includeResults` kèm phiên không lộ token; giới hạn 200 MB trước nén |

`vitest run` (`npm test`) không chạy các tệp Playwright (`*.spec.ts`).

## Cần hỏi

Spec ghi đúng hành vi hiện tại. Với mỗi mục: giữ nguyên khi viết lại, hay sửa bằng một change riêng?

1. Mtime trong tệp Word dùng 02/01/1980 giờ máy, nên byte tệp có thể khác theo múi giờ.
2. `rapid_share` chia cho tổng số câu, không phải số câu có thời gian.
3. Ngưỡng `minStudents` xét số câu trả lời khác trống, còn `p` chia cho mọi lượt.
4. Bài giấy trùng số báo danh giữ dòng đầu, quét phiếu giữ phiếu sau.
5. Xuất CSV thêm `'` cả trước số âm trong ô chữ.
6. Lõi chỉ xuất báo cáo CSV, không có HTML.
7. BM25 tính `idf` trên toàn ngân hàng kể cả khi lọc chủ đề.
8. Nhập Word đòi đúng A–D, trong khi dạng dữ liệu cho phép A–F.
9. Cảnh báo "bài giấy không có thời gian" dùng mã `UNKNOWN_FORMAT`.
10. Relay trả 200 cho bản gửi lại `seq` cũ sau khi phiên đã đóng.
11. Desktop chỉ cho `connect-src https:`, nên relay HTTP trong mạng nội bộ không dùng được trên desktop.
12. Dữ liệu desktop nằm trong IndexedDB của Chromium dưới `app://vietexam`: bản desktop mới chuyển dữ liệu này bằng cách nào?
