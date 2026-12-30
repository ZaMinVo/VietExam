# Test hợp đồng /v1

Cùng một bộ kịch bản cho mọi máy chủ `/v1` (change `add-netlify-supabase-hosting`, design D9).

```sh
npx vitest run tests/contract                       # đích relay (mặc định, cũng nằm trong npm test)
RELAY_TARGET=<đích> npx vitest run tests/contract
```

| Đích | Trạng thái |
|---|---|
| `relay` | relay Node/SQLite chạy trong tiến trình |
| `supabase` | Supabase tại máy qua `tools/hosting/local-gateway.ts`. **Xóa dữ liệu relay** trước mỗi kịch bản |
| `docker` | ảnh từ `apps/relay/Dockerfile`, mỗi kịch bản một container; bỏ qua kịch bản cần `limits`, `clock`, `inspect` |

```sh
# Docker (cần Docker đang chạy)
RELAY_TARGET=docker npx vitest run tests/contract --no-file-parallelism

# Supabase tại máy: cửa sổ 1
npm ci --ignore-scripts --prefix tools/hosting
tools/hosting/node_modules/.bin/supabase start
sh tools/hosting/serve-local.sh
# cửa sổ 2
set -a; . tools/hosting/.env.local; set +a
RELAY_DB_CONTAINER=supabase_db_vietexam-hosting RELAY_TARGET=supabase npx vitest run tests/contract --no-file-parallelism
```

Đích `supabase` kiểm cổng tại máy, không phải cổng Netlify thật (header, CORS, nối đoạn luồng đếm phải kiểm riêng).
Cổng của Supabase khác mặc định thì đặt thêm `RELAY_FUNCTION_URL`.
Vì đích này xóa dữ liệu, nó từ chối chạy khi Docker không ở máy này (`DOCKER_HOST` hoặc context không phải socket)
hoặc khi `RELAY_DB_CONTAINER` không bắt đầu bằng `supabase_db_`.

Thêm đích: viết một `TargetDriver` (`target.ts`) rồi ghi vào `DRIVERS`.

- `start(limits)` phải trả máy chủ sạch dữ liệu và bộ đếm. Đích dùng chung một cơ sở dữ liệu thì chạy với `--no-file-parallelism`.
- `capabilities`: `limits`, `clock`, `inspect`. Thiếu cái nào thì kịch bản cần nó bị bỏ qua, in tên và lý do, không tính là đạt.
- Máy chủ phải nhận `app://vietexam` trong danh sách origin.

Không kiểm ở đây (riêng từng máy chủ): biến môi trường, `requestTimeout` và số kết nối, ngắt người đọc SSE chậm, chữ ký của cổng, quyền SQL, lỗi giữa giao dịch, nhật ký.
