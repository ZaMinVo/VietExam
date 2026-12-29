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

## Đặc tả trước khi viết mã (OpenSpec)

Cài công cụ bằng `npm ci --ignore-scripts`. Tắt telemetry bằng `OPENSPEC_TELEMETRY=0`. Đặc tả hiện hành ở `openspec/specs/`, thay đổi đang làm ở `openspec/changes/`.

1. Đổi hành vi thì tạo một change. Tên bắt đầu bằng động từ (ví dụ `add-...`, `fix-...`), nhánh đặt cùng tên.
2. ZaMin duyệt đặc tả trước khi viết mã.
3. Rigel viết test theo Scenario. Người viết mã không sửa các test đó.
4. Chạy `OPENSPEC_TELEMETRY=0 npm run spec:validate` trước khi mở PR.
5. Sau khi merge thì archive change.

- Lỗi nhỏ không đổi đặc tả: đặt `skip_specs: true` trong `.openspec.yaml` của change.
- Miễn trừ: đợt đổi giao diện đang làm không cần change, **trừ** phần đổi dữ liệu, chấm điểm hoặc xuất tệp.
- `openspec/specs/` đã có đặc tả nền cho lõi, relay, desktop và dữ liệu đã lưu; phần chưa có đặc tả chỉ viết khi có change chạm tới.
