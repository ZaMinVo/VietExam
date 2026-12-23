# AGENTS.md — VietExam

## Lệnh

Node 24 trở lên. Chạy đủ bốn lệnh trước khi mở PR:

```
npm ci
npm run typecheck
npm test
npm run lint
```

## Cấu trúc

- `packages/core`: TypeScript thuần, không phụ thuộc DOM hay Node.
- `apps/web`, `apps/relay`: ứng dụng.
- Mã nguồn đặt trong `src/`, test trong `src/` hoặc `test/` với đuôi `.test.ts`. Playwright dùng `.spec.ts`.
- tsconfig mỗi gói kế thừa `tsconfig.base.json`.

## Quy trình

- Không push thẳng vào `main`: làm trên nhánh, mở PR. ZaMin duyệt merge.
- `docs/plans/` và `docs/decisions/` nằm ở nhánh `docs/mvp-plan`, **không** đưa lên `main`.
- Thêm thư viện ngoài danh sách đã duyệt (ADR 0001) phải hỏi trước.
- GitHub Actions phải ghim theo commit SHA đầy đủ, quyền tối thiểu.
- Không làm yếu kiểm tra bắt buộc để cho qua.
- Secrets và dữ liệu học sinh: xem `SECURITY.md`.
