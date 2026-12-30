# Test hợp đồng /v1

Cùng một bộ kịch bản cho mọi máy chủ `/v1` (change `add-netlify-supabase-hosting`, design D9).

```sh
npx vitest run tests/contract                       # đích relay (mặc định, cũng nằm trong npm test)
RELAY_TARGET=<đích> npx vitest run tests/contract
```

| Đích | Trạng thái |
|---|---|
| `relay` | relay Node/SQLite chạy trong tiến trình |
| `supabase`, `docker` | chưa có (task 2.4); đặt tên này thì bộ test báo lỗi |

Thêm đích: viết một `TargetDriver` (`target.ts`) rồi ghi vào `DRIVERS`.

- `start(limits)` phải trả máy chủ sạch dữ liệu và bộ đếm. Đích dùng chung một cơ sở dữ liệu thì chạy với `--no-file-parallelism`.
- `capabilities`: `limits`, `clock`, `inspect`. Thiếu cái nào thì kịch bản cần nó bị bỏ qua, in tên và lý do, không tính là đạt.
- Máy chủ phải nhận `app://vietexam` trong danh sách origin.

Không kiểm ở đây (riêng từng máy chủ): biến môi trường, `requestTimeout` và số kết nối, ngắt người đọc SSE chậm, chữ ký của cổng, quyền SQL, lỗi giữa giao dịch, nhật ký.
