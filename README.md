# VietExam

Công cụ cho giáo viên: soạn ngân hàng câu hỏi, trộn mã đề, chấm phiếu trắc nghiệm (kể cả chụp bằng điện thoại), cho lớp thi trên thiết bị và xem báo cáo.

**Trang giới thiệu và video demo:** <https://zaminvo.github.io/VietExam/>

## Trạng thái

Bản thử nghiệm (0.1.x).

- Web: chạy được tại máy; `deploy/` là mẫu triển khai Docker + Caddy, xem [deploy/README.md](deploy/README.md).
- Desktop (Electron): **chưa ký số**, xem [apps/desktop/README.md](apps/desktop/README.md).
- iOS (Capacitor): **chưa build lần nào**, xem [apps/mobile/README.md](apps/mobile/README.md).

## Thi online bằng Netlify và Supabase (chưa triển khai)

Cách triển khai thứ hai, bên cạnh Docker. Phần máy chủ, cổng Netlify và `netlify.toml` đã có trong repo, nhưng **chưa triển khai và chưa thử trên nền tảng thật**. Thiết lập và vận hành: [docs/ops/thi-online.md](docs/ops/thi-online.md). Chạy phần máy chủ tại máy cần Docker, xem `tools/hosting/serve-local.sh`.

## Chạy thử

Cần Node 24 trở lên.

```
npm ci --ignore-scripts
npm --workspace=apps/web run dev
```

Thi trên thiết bị và chụp phiếu bằng điện thoại cần thêm relay, xem [apps/relay/README.md](apps/relay/README.md).

## Kiểm trước khi mở PR

```
npm ci --ignore-scripts
npm run typecheck
npm test
npm run lint
npm --workspace=apps/web run build
```

E2E của web cần trình duyệt của Playwright:

```
npx --no-install playwright install chromium
npm --workspace=apps/web run test:e2e
```

## Cấu trúc

| Thư mục | Nội dung |
| --- | --- |
| `packages/core` | TypeScript thuần: ngân hàng câu hỏi, trộn đề, chấm, mã hóa |
| `apps/web` | Ứng dụng web (giáo viên, học sinh, chụp phiếu) |
| `apps/relay` | Máy chủ trung gian, chỉ giữ bản mã |
| `apps/desktop`, `apps/mobile` | Vỏ desktop và iOS của bản web |
| `deploy` | Dockerfile, Compose, Caddy, script triển khai |
| `supabase`, `tools/hosting` | Phần máy chủ thi trên Supabase và công cụ chạy tại máy |
| `bench`, `tests`, `fixtures` | Đo hiệu năng, test chung, dữ liệu mẫu tự soạn |

## Tài liệu

- [AGENTS.md](AGENTS.md): lệnh và quy trình làm việc (cả người lẫn trợ lý AI).
- [SECURITY.md](SECURITY.md): secrets, dữ liệu học sinh, báo lỗ hổng.
