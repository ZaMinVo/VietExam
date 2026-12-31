# Việc cần làm

Chủ dự án duyệt ngày 30/12/2026. Mục 1.2 đến 1.4 cần tài khoản thật: làm sau, không chặn phần kiểm tại máy. Người viết mã không sửa test do Bảo viết. File, tiêu chí và lệnh kiểm của từng bước nằm trong bản kế hoạch.

## 1. Duyệt và thử nghiệm

- [x] 1.1 Chủ dự án duyệt change, thư viện và trả lời các câu hỏi mở.
- [ ] 1.2 Chủ dự án tạo tài khoản và project thử; An ghi hướng dẫn từng bước.
- [ ] 1.3 An và Hùng thử SSE 45 phút, cách cắt luồng, thân 2 MiB, IP, header và nhật ký trên project thử.
- [ ] 1.4 An ghi kết quả vào ADR; dừng lại hỏi chủ dự án nếu có mục không đạt.

## 2. Test hợp đồng

- [x] 2.1 Bảo viết giao diện đích và đích relay trong tiến trình.
  - Bằng chứng: PR #106, `tests/contract/target.ts` và `relay-target.ts`; `npm test` đạt.
- [x] 2.2 Bảo viết kịch bản tạo phiên, nộp, đọc, kéo, ack, công bố, đóng, xóa.
  - Bằng chứng: `tests/contract/lifecycle.test.ts`; `npm test` đạt.
- [x] 2.3 Bảo viết kịch bản giới hạn, dung lượng, CORS, SSE, hết hạn.
  - Bằng chứng: `tests/contract/{limits,cors,live,expiry}.test.ts`; `npm test` đạt.
- [x] 2.4 Bảo thêm đích Supabase tại máy và đích ảnh Docker (đích Docker bỏ qua, có ghi lý do, các kịch bản cần đổi giờ, đổi hạn mức hoặc đọc kho).
  - Bằng chứng: PR #112, `supabase-target.ts` và `docker-target.ts`; review tại 51546c2: Supabase tại máy 36/36, Docker 23 đạt, 13 bỏ qua.

## 3. Cơ sở dữ liệu

- [x] 3.1 Hùng viết migration cho schema, bảng, vai trò và quyền.
  - Bằng chứng: PR #107, `supabase/migrations/20261230000001_relay_schema.sql`; job `supabase` của CI chạy `supabase test db` đạt.
- [x] 3.2 Hùng viết hàm SQL cho kiểm quyền, giới hạn, tạo phiên và nộp bài.
  - Bằng chứng: `supabase/migrations/20261230000002_relay_student_functions.sql`; cùng job CI.
- [x] 3.3 Hùng viết hàm SQL cho thao tác giáo viên, đếm trực tiếp và dọn theo lịch.
  - Bằng chứng: `supabase/migrations/20261230000003_relay_teacher_live_sweep.sql`; cùng job CI.
- [x] 3.4 Bảo viết test quyền SQL và test ghi đồng thời.
  - Bằng chứng: `supabase/tests/permissions.test.sql`, `concurrency.test.sql`; chạy trong job `supabase`.

## 4. Supabase Edge Function

- [x] 4.1 Hùng viết kiểm chữ ký, định tuyến, đọc thân có giới hạn và lỗi.
  - Bằng chứng: PR #109, `supabase/functions/relay/`; `tools/hosting/test/{handler,signature}.test.ts` đạt.
- [x] 4.2 Hùng viết các thao tác `/v1` không phải SSE.
  - Bằng chứng: `tools/hosting/test/handler.test.ts`; hợp đồng trên Supabase tại máy 36/36 tại 51546c2 (PR #112).
- [x] 4.3 Hùng viết luồng đếm theo đoạn.
  - Bằng chứng: `tools/hosting/test/live.test.ts`; cùng lượt hợp đồng ở trên.

## 5. Netlify và web

- [x] 5.1 Hùng viết cổng: ký, băm IP, CORS, đổi lỗi nền tảng.
  - Bằng chứng: PR #111, `netlify/edge-functions/relay-gateway.ts`; `tools/hosting/test/gateway.test.ts` đạt (tại máy).
- [x] 5.2 Hùng viết phần nối đoạn SSE và cắt bằng lỗi.
  - Bằng chứng: `tools/hosting/test/gateway.test.ts` (nối đoạn SSE, cắt bằng lỗi); chưa thử trên Netlify thật.
- [x] 5.3 Trang viết `netlify.toml`: build, header, đường dẫn dự phòng, 404 tài nguyên.
  - Bằng chứng: PR #113, `netlify.toml`; `apps/web/test/netlifyHeaders.test.ts` đạt; chưa thử trên Netlify thật.
- [x] 5.4 Trang sửa `subscribeLiveCounts` để nối lại sau khi luồng kết thúc êm.
  - Bằng chứng: PR #113, `apps/web/test/liveCountsReconnect.test.ts` đạt.
- [x] 5.5 Trang cập nhật trang quyền riêng tư; An cập nhật `SECURITY.md` và `README.md`.
  - Bằng chứng: PR #113: `privacy.html` mục 2b, `README.md`; PR #110 (commit 3261334): `SECURITY.md`. Email liên hệ thuộc task 6.4.

## 6. Triển khai và quay lui

- [x] 6.1 An thêm job CI cho test với Supabase tại máy.
  - Bằng chứng: PR #110, job `supabase` trong `.github/workflows/ci.yml`; đạt trên PR #110 và #120.
- [x] 6.2 An thêm quy trình triển khai chạy tay, có bước chủ dự án xác nhận.
  - Bằng chứng: `.github/workflows/deploy-online.yml` (chạy tay, gõ `TRIEN KHAI`); `tools/hosting/test/deploy-online.test.ts` đạt.
- [x] 6.3 An viết sổ tay vận hành: đặt biến, thay khóa, theo dõi hạn mức, quay lui.
  - Bằng chứng: `docs/ops/thi-online.md`, mục đặt biến, thay khóa, hạn mức, quay lui.

- [ ] 6.4 Trước khi thi thật (bắt buộc): điền email liên hệ về quyền riêng tư; hỏi tư vấn luật về dữ liệu đặt ở Singapore.

## 7. Nghiệm thu

- [ ] 7.1 Bảo chạy tải 60 học sinh trên bản thử với đề chữ và đề 2 MiB.
- [ ] 7.2 Bảo kiểm bản cũ của app desktop, web, quét phiếu và chế độ mất mạng với bản thử.
- [ ] 7.3 An và Bảo tập quay lui sang Docker.
- [ ] 7.4 Chủ dự án xem kết quả và quyết định có đưa lên bản thật không.

## Vì sao change còn mở (31/12/2026)

Các mục 1.2 đến 1.4, 6.4 và 7.1 đến 7.4 cần tài khoản, project hoặc nền tảng thật, thiết bị hay quyết định của chủ dự án. Workflow `Deploy online` đã chạy thành công một lần (commit ce1edd3), nhưng chưa có kiểm chứng `/v1` trên nền thật.
