# Kiểm thử mạng chập chờn và tải (bước 2.5)

| File | Nội dung | Chạy |
| --- | --- | --- |
| `load.test.ts` | 60 học sinh giả (client Node gọi `/v1`, mã hóa bằng `@vietexam/core/crypto`), relay thật, mất 20% request hoặc phản hồi. Nằm trong `npm test`, nên CI có chạy. | `npx vitest run tests/e2e/quiz --silent=false` |
| `browser.spec.ts` | Web học sinh đã build + relay thật trong Chromium. **CI chưa chạy.** | `npm --workspace=apps/web run build && npx playwright test -c tests/e2e/quiz/playwright.config.ts` |

Dòng `QUIZ_LOAD {...}` in thời gian phản hồi (ms, trên loopback) và bộ nhớ RSS của relay (MiB), dung lượng database (KiB). Giáo viên nghe SSE suốt buổi (nối lại định kỳ), kéo bài và ack.
Đổi cổng preview bằng `E2E_QUIZ_PORT` (mặc định 4183).
