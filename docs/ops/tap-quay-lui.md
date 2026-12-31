# Tập quay lui tại máy (31/12/2026)

Task 7.3 của `add-netlify-supabase-hosting`, **chỉ phần tại máy**. Không lệnh nào chạm Netlify hay Supabase thật.
Chỉ dùng dữ liệu giả. Máy tập: macOS arm64, Node 24.10.0, Docker 28.5.1.

Mã "mới" là `95655b6`. Mã "trước" ghi ở từng đường. Thời gian là một lần đo trên máy tập, đã có sẵn ảnh Docker nền và
bộ đệm npm; máy mới sẽ chậm hơn.

## Kết quả

| Đường lui | Tại máy | Trên nền thật |
| --- | --- | --- |
| 1. Web và cổng | **Đạt** | Chưa tập |
| 2. Hàm Supabase | **Đạt** | Chưa tập |
| 3. Cơ sở dữ liệu | **Đạt** | Không tập (lệnh xóa mọi phiên) |
| 4. Docker | **Đạt** | Chưa tập (chưa có máy chủ và địa chỉ HTTPS) |
| 5. App desktop về 0.2.0 | **Đạt một phần**: kho còn nguyên; sao lưu bằng 0.2.0 mất phiếu và danh sách lớp | Không cần |

## Đọc trước khi quay lui thật

- **Không đưa hàm về trước `bebfb56`** trên nền thật: các bản đó chưa bắt buộc TLS có kiểm chứng chỉ tới cơ sở dữ liệu.
  Bản đã triển khai thành công duy nhất tới nay là `ce1edd3b5a94f3e5e16b166ebeaabc4206955245`, và mã hàm của nó
  giống `95655b6`, nên hiện **chưa có bản hàm tốt nào khác để quay về**.
- `Deploy online` với `part = web` chỉ đẩy nhánh `online` tiến lên, không lùi web được. Lùi web bằng
  Netlify → Deploys → **Publish deploy**.
- **App desktop:** sao lưu bằng bản mới trước khi cài 0.2.0, và đừng dùng 0.2.0 để sao lưu (xem đường 5).

## Chuẩn bị Supabase tại máy riêng cho buổi tập (đường 1–3)

Nếu máy đã có dữ liệu `vietexam-hosting`, đừng dùng lại: bộ test và `rollback.sql` xóa dữ liệu. Tạo worktree riêng,
rồi sửa `supabase/config.toml` trong worktree đó (**không commit**): `project_id = "vexdrill-supa"`, `[api] port = 55321`,
`[db] port = 55322`, `shadow_port = 55320`.

```sh
npm ci
npm ci --ignore-scripts --prefix tools/hosting
S=tools/hosting/node_modules/.bin/supabase
$S start                          # áp 3 migration, khoảng 5 giây
sh tools/hosting/serve-local.sh   # cửa sổ riêng, giữ chạy
# cửa sổ khác (mọi lệnh dưới chạy trong cùng cửa sổ có hai biến này):
set -a; . tools/hosting/.env.local; set +a
export RELAY_FUNCTION_URL=http://127.0.0.1:55321/functions/v1/relay
PORT=8791 node tools/hosting/local-gateway.ts &   # cổng cho đoạn khói; tắt bằng kill $!
RELAY_DB_CONTAINER=supabase_db_vexdrill-supa RELAY_TARGET=supabase npx vitest run tests/contract --no-file-parallelism
# xong buổi tập (xóa đúng volume của project này):
$S stop --no-backup
```

Bộ test hợp đồng để lại hạn mức thử trong cơ sở dữ liệu; chạy đoạn khói ngay sau đó có thể nhận `507 storage_full`
(đã gặp). Đặt lại trước:

```sh
docker exec -i supabase_db_vexdrill-supa psql -U postgres -c "delete from relay.sessions; delete from relay.rate_windows;
  update relay.usage set bytes = 0, sessions = 0;
  update relay.limits set stored_bytes = default, sessions = default, per_ip_per_minute = default, per_session_per_minute = default,
    per_attempt_per_minute = default, sessions_per_ip_per_hour = default, attempts_per_session = default,
    scan_attempts_total = default, live_streams_per_session = default"
```

"Đoạn khói" là `smoke.mjs` ở cuối tài liệu: `node smoke.mjs <địa chỉ> <tệp trạng thái> create|check`.

## 1. Web và cổng

Mã trước: `ce1edd3` (bản đang triển khai). `netlify/` và `netlify.toml` không đổi giữa hai bản.

```sh
git worktree add --detach ../web-truoc ce1edd3 && cd ../web-truoc
npm ci --ignore-scripts --workspace=apps/web --workspace=packages/core
npm --workspace=apps/web run build
```

| Kiểm | Kết quả đo |
| --- | --- |
| Cài và build web cũ | đạt, 3 giây |
| Đoạn khói qua `local-gateway.ts`, hàm và cơ sở dữ liệu mới | đạt |
| Mở web mới, nhập mẫu, khôi phục 1 phiếu giả và danh sách lớp; đổi sang web cũ cùng địa chỉ; đổi lại | 10 câu, phiếu, danh sách lớp còn nguyên cả ba lần; không lỗi trang; 4 giây |

Kịch bản trình duyệt ở dòng cuối là script chạy một lần, không có trong repo. **Cách trở lại:** phục vụ lại bản
`apps/web/dist` mới (trên Netlify: Publish deploy bản mới).

Chưa kiểm: header, chuyển hướng và Edge Function thật của Netlify; giao diện web cũ tạo phiên thi qua cổng; service worker
đổi bản.

## 2. Hàm Supabase

Mã trước: `1ff2431` (trước `bebfb56`, để mã hàm thật sự khác bản mới). Cơ sở dữ liệu và cổng giữ bản mới.

```sh
git worktree add --detach ../ham-truoc 1ff2431      # chép cùng phần sửa config.toml sang, npm ci --ignore-scripts --prefix tools/hosting
# dừng serve-local.sh đang chạy, rồi:
cd ../ham-truoc && sh tools/hosting/serve-local.sh  # nạp lại .env.local của thư mục này và chạy lại cổng
```

| Bước | Kết quả đo |
| --- | --- |
| Đổi sang hàm cũ tới khi `/v1` trả lời | 3–4 giây |
| Phiên tạo bởi hàm mới, đọc bằng hàm cũ | còn đọc được, kéo đúng bài |
| Đổi lại hàm mới, đọc phiên tạo bởi hàm cũ | còn đọc được |
| Bộ test hợp đồng trên hàm cũ | 47/47 đạt, 53 giây (hàm mới: 47/47) |

**Cách trở lại:** chạy lại `serve-local.sh` ở worktree mới. **Trên nền thật:** Deploy online `part = function`,
`commit = <SHA tốt đủ 40 ký tự>`, rồi triển khai lại SHA mới (chưa tập).

## 3. Cơ sở dữ liệu

```sh
docker exec -i supabase_db_vexdrill-supa psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres < tools/hosting/rollback.sql
$S migration up --local
$S test db
```

| Bước | Kết quả mong đợi và đo được |
| --- | --- |
| Trước | 3 phiên, vai trò `relay_owner` và `relay_fn`, việc `relay-sweep`, 3 dòng migration |
| `rollback.sql` (dưới 1 giây) | mất schema `relay` (**mọi phiên**), hai vai trò, việc `relay-sweep`, 3 dòng migration; `pg_cron` còn |
| `migration up` (1 giây) | đủ lại như trước, 0 phiên |
| `test db` (2 giây) | 284/284 đạt |
| `serve-local.sh`, đoạn khói, test hợp đồng | đạt, 47/47 |

**Cách trở lại:** `migration up`, rồi **đặt lại mật khẩu `relay_fn`** (vai trò được tạo mới; tại máy `serve-local.sh` tự làm,
trên nền thật làm mục 2.1 và 2.2 của `thi-online.md`). Dữ liệu đã xóa không lấy lại được.

## 4. Docker

Mã trước: `ce1edd3`. Trên máy đang chạy một bản khác bằng cùng `compose.yaml`, phải đổi tên project và cổng như dưới,
nếu không sẽ đè lên bản đó. Ảnh được gắn thẻ theo SHA và dùng chung giữa các project: đừng dựng lại đúng SHA đang chạy.

```sh
export COMPOSE_PROJECT_NAME=vexdrill HTTP_PORT=127.0.0.1:18080 HTTPS_PORT=127.0.0.1:18443
printf 'RELAY_DOMAIN=localhost\nPUBLIC_WEB_URL=https://localhost:18443\nALLOWED_ORIGINS=https://localhost:18443\n' > deploy/.env
git checkout ce1edd3 && deploy/deploy.sh
docker cp vexdrill-caddy-1:/data/caddy/pki/authorities/local/root.crt ./caddy-root.crt
export NODE_EXTRA_CA_CERTS=$PWD/caddy-root.crt          # chứng chỉ tự ký của Caddy
node smoke.mjs https://localhost:18443 phien.json create
git checkout 95655b6 && deploy/deploy.sh && node smoke.mjs https://localhost:18443 phien.json check
deploy/deploy.sh rollback && node smoke.mjs https://localhost:18443 phien.json check
deploy/deploy.sh && node smoke.mjs https://localhost:18443 phien.json check      # trở lại bản mới
RELAY_TAG=x docker compose -f deploy/compose.yaml down -v   # chỉ xóa volume của project vexdrill
```

| Bước | Kết quả đo |
| --- | --- |
| Triển khai bản trước | healthy, 22 giây |
| Nâng lên bản mới | healthy, 18 giây; phiên cũ còn |
| `deploy.sh rollback` | `Rolled back to ce1edd3b5a94`, 12 giây; ảnh relay và web đều về bản cũ, gói web đổi lại; phiên còn |
| Trở lại bản mới | 13 giây; phiên còn |

Chưa tập: bản mới không healthy
để `deploy.sh` tự khôi phục; tên miền và chứng chỉ thật.

## 5. App desktop: quay về 0.2.0

Cách tập: tạo hồ sơ riêng bằng bản `main` (10 câu mẫu, 1 phiếu giả, danh sách lớp `111, 222`), chép hồ sơ, mở **bản
sao** bằng 0.2.0, rồi mở lại bằng `main`. Script chạy một lần, không có trong repo.

Bản phát hành 0.2.0 cố ý không chạy với cờ gỡ lỗi nên không điều khiển tự động được. Vì vậy phần đọc dữ liệu dùng **mã
nguồn tag `v0.2.0`** (`f152cdc`) chạy chưa đóng gói. Tệp `VietExam-0.2.0-arm64-mac.zip` từ GitHub (khớp `SHA256SUMS`)
chỉ được kiểm là mở trên bản sao và còn chạy sau 20 giây, sau đó `main` vẫn đọc đủ dữ liệu.

| Dữ liệu | Mở bản sao bằng 0.2.0 | Sao lưu bằng 0.2.0 | Khôi phục tệp của `main` vào 0.2.0 (máy trống) | Trở lại `main` |
| --- | --- | --- | --- | --- |
| Câu hỏi và kho | còn | có trong tệp | còn | còn |
| Phiếu đã quét | còn, hiện trên màn hình | **mất** | **mất, không báo** | còn |
| Danh sách lớp | còn | **mất** | **mất, không báo** | còn |

Phiên bản IndexedDB là 4 ở cả hai bản. Mở lại: 2,1 giây (0.2.0), 0,8 giây (`main`).

**Cách làm khi cần lùi thật:** (1) ở bản mới, Sao lưu với ô "Kèm kết quả"; (2) thoát app, chép thư mục hồ sơ (macOS thường
là `~/Library/Application Support/VietExam`); (3) cài 0.2.0. **Cách trở lại:** cài lại bản mới, hồ sơ dùng tiếp.
Tệp sao lưu chứa tên học sinh và không mã hóa.

Chưa tập: cài đè vào `/Applications` từ `.dmg`; đường dẫn hồ sơ trên bản cài thật; đề đã tạo, đề đang chọn, phiên thi;
thao tác ghi hay "Thay thế toàn bộ" trong 0.2.0; Windows, Linux, Mac App Store.

## Phụ lục: `smoke.mjs`

```js
// Buổi tập quay lui: tạo/đọc phiên giả. node smoke.mjs <base> <state.json> create|check
import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
const [base, file, mode] = process.argv.slice(2);
const CT = "AAECAwQFBgcICQoLDA0ODw==";
const call = async (method, path, { token, body } = {}) => {
  const headers = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body) headers["content-type"] = "application/json";
  const r = await fetch(base + path, { method, headers, body: body && JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : undefined };
};
const need = (r, status, what) => { if (r.status !== status) throw new Error(`${what}: ${r.status} ${JSON.stringify(r.json)}`); return r.json; };
const create = async () => {
  const s = need(await call("POST", "/v1/sessions", { body: { exam_ciphertext: CT, ends_at: new Date(Date.now() + 3600e3).toISOString() } }), 200, "tạo");
  const path = `/v1/sessions/${s.session_id}`, attempt = randomUUID();
  need(await call("PUT", `${path}/attempts/${attempt}`, { body: { seq: 1, submitted: true, ciphertext: CT } }), 200, "nộp");
  return { path, token: s.teacher_token, attempt };
};
const read = async (s) => {
  const q = need(await call("GET", s.path), 200, "đọc phiên");
  const p = need(await call("GET", `${s.path}/attempts?after=0`, { token: s.token }), 200, "kéo bài");
  if (q.exam_ciphertext !== CT || p.items.length !== 1 || p.items[0].attempt_id !== s.attempt) throw new Error("dữ liệu phiên sai");
};
if (mode === "create") { const s = await create(); await read(s); writeFileSync(file, JSON.stringify(s), { mode: 0o600 }); console.log("tạo + đọc: ĐẠT"); }
else { await read(JSON.parse(readFileSync(file))); const s = await create(); await read(s);
  need(await call("DELETE", s.path, { token: s.token }), 204, "xóa"); console.log("phiên cũ còn đọc được; tạo/nộp/kéo/xóa phiên mới: ĐẠT"); }
```
