# Kiểm thử mạng chập chờn và tải (bước 2.5)

| File | Nội dung | Chạy |
| --- | --- | --- |
| `load.test.ts` | 60 học sinh giả (client Node gọi `/v1`, mã hóa bằng `@vietexam/core/crypto`), relay thật, mất 20% request hoặc phản hồi. Nằm trong `npm test`, nên CI có chạy. | `npx vitest run tests/e2e/quiz --silent=false` |
| `browser.spec.ts` | Web học sinh đã build + relay thật trong Chromium (kiểm mở đề mã hóa lõi + xóa `#k=`, mất 20% gửi + rớt mạng giữa bài, giải mã AAD có `seq`). **CI chưa chạy.** | `npm --workspace=apps/web run build && npx playwright test -c tests/e2e/quiz/playwright.config.ts` |

## Chạy `browser.spec.ts` (cho máy dev và CI)

- **Yêu cầu:** Node ≥ 24 (chạy thẳng `apps/relay/src/main.ts`), Chromium đã cài qua `npx --no-install playwright install --with-deps chromium`, và `apps/web/dist` đã build.
- **Tự quản lý relay:** mỗi test tự khởi động một tiến trình relay thật trên cổng ngẫu nhiên (`127.0.0.1`) với file SQLite tạm (xóa sau test), nên không cần chạy relay sẵn hay truyền env bí mật. Web học sinh gọi `/v1/**` cùng origin (do PR #34 bỏ qua `?relay=`), test chuyển tiếp `/v1/**` qua `page.route` tới relay thật.
- **Cổng preview:** đổi bằng `E2E_QUIZ_PORT` (mặc định `4183`). Config dùng `strictPort` và chờ chính tiến trình preview in `Local` ra stdout, không dùng lại server khác.
- **Đầu ra & timeout:** `workers: 1`, timeout 90 giây/test, trace lưu khi lỗi tại `test-results/quiz/`.
- **Gợi ý đưa vào CI (`.github/workflows/ci.yml`):** thêm một bước ngay sau `npm --workspace=apps/web run test:e2e` trong job `e2e` (đã sẵn bản build và Chromium):

```yaml
- run: npx --no-install playwright test -c tests/e2e/quiz/playwright.config.ts
```

## Chỉ số của `load.test.ts`

Dòng `QUIZ_LOAD {...}` in thời gian phản hồi (ms, trên loopback), bộ nhớ RSS của relay (MiB), và dung lượng database (KiB). Giáo viên nghe SSE suốt buổi (nối lại định kỳ), kéo bài và ack.
