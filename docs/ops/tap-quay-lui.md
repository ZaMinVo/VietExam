# Tập quay lui tại máy (31/12/2026)

Task 7.3 của `add-netlify-supabase-hosting`, **chỉ phần tại máy**. Không lệnh nào chạm Netlify hay Supabase thật.
Chỉ dùng dữ liệu giả. Máy tập: macOS arm64, Node 24.10.0, Docker 28.5.1.

Mã "mới" là `95655b6`. Mã "trước" ghi ở từng đường. Thời gian là một lần đo trên máy tập, đã có sẵn ảnh Docker nền và
bộ đệm npm; máy mới sẽ chậm hơn.

Các khối lệnh có chú thích sau dấu `#`. Dán vào zsh (mặc định trên macOS) thì chạy `setopt interactivecomments` trước,
nếu không biến như `D` sẽ bị rỗng.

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
rồi sửa `supabase/config.toml` trong worktree đó (**không commit**):

- đổi `project_id` thành `"vexdrill-supa"`;
- **thêm** dòng `port = 55321` vào mục `[api]` (mục này chưa có dòng `port`);
- trong `[db]`, đổi `port` thành `55322` và `shadow_port` thành `55320`.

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

Tập lại phép kiểm trình duyệt ở dòng cuối (script `webdata.mjs` ở phụ lục), chạy ở gốc một bản sao repo mới:

```sh
R=$(pwd); D=$(mktemp -d)       # D: chỗ để script, ngoài repo
awk '$0=="## Phụ lục: `webdata.mjs`"{h=1;next} h&&$0=="```js"{c=1;next} c&&$0=="```"{exit} c' docs/ops/tap-quay-lui.md > "$D/webdata.mjs"
export VITE_DEFAULT_RELAY_URL=http://127.0.0.1:9    # buổi tập không trỏ vào nền thật
npm ci
npx playwright install chromium
npm --workspace=apps/web run build
git worktree add --detach "$D/web-truoc" ce1edd3
(cd "$D/web-truoc" && npm ci --ignore-scripts --workspace=apps/web --workspace=packages/core && npm --workspace=apps/web run build)
node "$D/webdata.mjs" "$R" "$R/apps/web/dist" "$D/web-truoc/apps/web/dist"
git worktree remove --force "$D/web-truoc" && rm -rf "$D"
```

Đạt khi: ba dòng `web mới`, `web cũ`, `trở lại web mới` cùng có `"questions":10`, `"roster":"111, 222"`,
`"scans":["tu-tep.png"]`; `web cũ: phiếu hiện true`; `lỗi trang []`; dòng cuối `XONG`.

**Cách trở lại:** phục vụ lại bản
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
sao** bằng 0.2.0, rồi mở lại bằng `main`. Script là `desk.mjs` ở phụ lục.

Tập lại (macOS arm64, có cửa sổ app hiện lên; chạy ở gốc một bản sao repo mới):

```sh
unset ELECTRON_RUN_AS_NODE    # nếu còn biến này, Electron chạy như Node và app không mở
export VITE_DEFAULT_RELAY_URL=http://127.0.0.1:9    # buổi tập không trỏ vào nền thật
R=$(pwd); D=$(mktemp -d)       # D: chỗ để script và bản 0.2.0, ngoài repo
awk '$0=="## Phụ lục: `desk.mjs`"{h=1;next} h&&$0=="```js"{c=1;next} c&&$0=="```"{exit} c' docs/ops/tap-quay-lui.md > "$D/desk.mjs"
npm ci
npm --workspace=apps/desktop run build
git worktree add --detach "$D/ma-020" v0.2.0
(cd "$D/ma-020" && npm ci && npm --workspace=apps/desktop run build)
U=https://github.com/ZaMinVo/VietExam/releases/download/v0.2.0
(cd "$D" && curl -fsSLO "$U/VietExam-0.2.0-arm64-mac.zip" && curl -fsSLO "$U/SHA256SUMS" \
  && shasum -a 256 -c --ignore-missing SHA256SUMS && ditto -x -k VietExam-0.2.0-arm64-mac.zip ban-020)
node "$D/desk.mjs" "$R" "$D/ban-020/VietExam.app" "$D/ma-020"
git worktree remove --force "$D/ma-020" && rm -rf "$D"
```

Đạt khi các dòng in ra khớp bảng dưới (`class_data` của tệp 0.2.0 xuất là `null`) và dòng cuối là `XONG`.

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

## Phụ lục: `webdata.mjs`

```js
// Mở web cũ trên dữ liệu do web mới tạo (cùng origin, cùng hồ sơ trình duyệt). Dữ liệu giả.
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, extname, normalize, resolve } from "node:path";
const [repo, newDist, oldDist] = process.argv.slice(2).map((p) => resolve(p));
const { chromium } = createRequire(join(repo, "apps/web/package.json"))("@playwright/test");
let dir = newDist;
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png" };
const server = createServer((q, r) => {
  const p = normalize(new URL(q.url, "http://x").pathname);
  let body, ext = extname(p);
  try { body = readFileSync(join(dir, p === "/" ? "index.html" : p)); if (p === "/") ext = ".html"; }
  catch { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "content-type": types[ext] ?? "application/octet-stream", "cache-control": "no-store" }); r.end(body);
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const url = "http://127.0.0.1:" + server.address().port + "/";
const dump = (page) => page.evaluate(async () => {
  const db = await new Promise((r) => { const q = indexedDB.open("vietexam-teacher-db"); q.onsuccess = () => r(q.result); });
  const all = (s) => new Promise((r) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); });
  const out = { dbVersion: db.version, questions: (await all("bank_questions")).length };
  for (const row of await all("meta")) {
    if (row.key.endsWith("/omrScans")) out.scans = row.value.map((s) => s.fileName);
    if (row.key.endsWith("/omrRoster")) out.roster = row.value;
  }
  db.close();
  return out;
});
const openScanTab = async (page) => {
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("phone-scan-panel").waitFor();
};
const scanShown = async (page) => { await openScanTab(page); await page.getByText("tu-tep.png").first().waitFor(); return true; };
const gz = (page, text) => page.evaluate(async (json) => [...new Uint8Array(await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer())], text).then((a) => Buffer.from(a));
const fake = JSON.stringify({ format: "vietexam-backup", version: 1, created_at: "2026-01-01T00:00:00.000Z",
  banks: [{ id: "default", subject: "Kho", grade: "chung", school_year: "2026", name: "Kho chung", created_at: "2026-01-01T00:00:00.000Z", archived: false }],
  questions: [], exams: [], media: {}, meta: [], warnings: [], sessions: [], attempts: [],
  class_data: [{ bank_id: "default", roster: "111, 222", scans: [{ id: "tu-tep", fileName: "tu-tep.png", source: "file", status: "needs_review", elapsedMs: 1, thumbnailUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==", sheet: null, confirmed: null, errorCode: null, errorMessage: null }] }] });
async function restore(page, buffer) {
  await page.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
  await page.locator("#backup-file-upload").setInputFiles({ name: "gia.vietexam", mimeType: "application/gzip", buffer });
  const preview = await page.getByTestId("backup-preview").innerText();
  await page.getByRole("dialog").getByRole("button", { name: "Khôi phục (Gộp)" }).click();
  await page.getByRole("dialog").getByText(/Đã gộp dữ liệu/).waitFor();
  await page.locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
  return preview.replace(/\n+/g, " | ");
}
async function exportBackup(page) {
  await page.evaluate(() => {
    const make = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (b) => { window.__blob = b; return make(b); };
    HTMLAnchorElement.prototype.click = function () {};
  });
  await page.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
  await page.getByRole("dialog").getByText(/Kèm kết quả/).click();
  await page.getByRole("button", { name: /Tải tệp sao lưu/ }).click();
  await page.waitForFunction(() => window.__blob);
  return page.evaluate(async () => JSON.parse(await new Response(window.__blob.stream().pipeThrough(new DecompressionStream("gzip"))).text()));
}
const log = (n, v) => console.log(n, JSON.stringify(v));
const profile = mkdtempSync(join(tmpdir(), "vexdrill-web-"));
const context = await chromium.launchPersistentContext(profile, { serviceWorkers: "block" });
try {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const open = async () => { await page.goto(url); await page.getByRole("button", { name: /^Kho câu hỏi/ }).waitFor(); return page.evaluate(() => document.querySelector("script[src*=assets]")?.getAttribute("src")); };
  log("web mới: gói", await open());
  await page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await page.getByText(/Đã nhập 10 câu/).waitFor();
  await restore(page, await gz(page, fake));
  log("web mới", await dump(page));
  dir = oldDist;
  log("web cũ: gói", await open());
  log("web cũ", await dump(page));
  log("web cũ: phiếu hiện", await scanShown(page));
  dir = newDist;
  log("trở lại web mới: gói", await open());
  log("trở lại web mới", await dump(page));
  log("lỗi trang", errors);
  console.log("XONG");
} finally {
  await context.close(); server.close(); rmSync(profile, { recursive: true, force: true });
}
```

## Phụ lục: `desk.mjs`

```js
// Tập quay lui app desktop: bản main -> 0.2.0 -> bản main, trên bản sao hồ sơ có dữ liệu giả.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
const [repo, oldApp, oldRepo] = process.argv.slice(2).map((p) => resolve(p));
const req = createRequire(join(repo, "apps/desktop/package.json"));
const { chromium } = req("@playwright/test");
const newBin = req("electron");
const root = mkdtempSync(join(tmpdir(), "vexdrill-desk-"));
const children = new Set(); // chỉ các tiến trình script này mở
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function launch(bin, args, profile) {
  rmSync(join(profile, "DevToolsActivePort"), { force: true });
  const t = Date.now();
  const child = spawn(bin, [...args, `--user-data-dir=${profile}`, "--remote-debugging-port=0"], { stdio: "ignore" });
  children.add(child);
  const exited = new Promise((r) => child.once("exit", r));
  const file = join(profile, "DevToolsActivePort");
  for (let i = 0; i < 900 && !existsSync(file); i++) await sleep(100);
  await sleep(200);
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${readFileSync(file, "utf8").split("\n")[0]}`);
  const context = browser.contexts()[0];
  const page = context.pages()[0] ?? (await context.waitForEvent("page"));
  await page.waitForLoadState();
  page.setDefaultTimeout(20000);
  await page.getByRole("button", { name: /^Kho câu hỏi/ }).waitFor();
  const ms = Date.now() - t;
  // Chỉ tắt đúng tiến trình do script này mở.
  const close = async () => { await sleep(800); child.kill("SIGTERM"); await exited; await browser.close().catch(() => {}); };
  return { page, close, ms };
}
const dump = (page) => page.evaluate(async () => {
  const db = await new Promise((r) => { const q = indexedDB.open("vietexam-teacher-db"); q.onsuccess = () => r(q.result); });
  const all = (s) => new Promise((r) => { const q = db.transaction(s).objectStore(s).getAll(); q.onsuccess = () => r(q.result); });
  const out = { dbVersion: db.version, questions: (await all("bank_questions")).length };
  for (const row of await all("meta")) {
    if (row.key.endsWith("/omrScans")) out.scans = row.value.map((s) => s.fileName);
    if (row.key.endsWith("/omrRoster")) out.roster = row.value;
  }
  db.close();
  return out;
});
const openScanTab = async (page) => {
  await page.getByRole("button", { name: /Thi giấy:/ }).click();
  await page.getByRole("button", { name: "In & chấm phiếu" }).click();
  await page.getByTestId("phone-scan-panel").waitFor();
};
const scanShown = async (page) => { await openScanTab(page); await page.getByText("tu-tep.png").first().waitFor(); return true; };
const gz = (page, text) => page.evaluate(async (json) => [...new Uint8Array(await new Response(new Blob([json]).stream().pipeThrough(new CompressionStream("gzip"))).arrayBuffer())], text).then((a) => Buffer.from(a));
const fake = JSON.stringify({ format: "vietexam-backup", version: 1, created_at: "2026-01-01T00:00:00.000Z",
  banks: [{ id: "default", subject: "Kho", grade: "chung", school_year: "2026", name: "Kho chung", created_at: "2026-01-01T00:00:00.000Z", archived: false }],
  questions: [], exams: [], media: {}, meta: [], warnings: [], sessions: [], attempts: [],
  class_data: [{ bank_id: "default", roster: "111, 222", scans: [{ id: "tu-tep", fileName: "tu-tep.png", source: "file", status: "needs_review", elapsedMs: 1, thumbnailUrl: "data:image/jpeg;base64,/9j/4AAQSkZJRg==", sheet: null, confirmed: null, errorCode: null, errorMessage: null }] }] });
async function restore(page, buffer) {
  await page.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
  await page.locator("#backup-file-upload").setInputFiles({ name: "gia.vietexam", mimeType: "application/gzip", buffer });
  const preview = await page.getByTestId("backup-preview").innerText();
  await page.getByRole("dialog").getByRole("button", { name: "Khôi phục (Gộp)" }).click();
  await page.getByRole("dialog").getByText(/Đã gộp dữ liệu/).waitFor();
  await page.locator(".ant-modal-footer").getByRole("button", { name: "Đóng" }).click();
  return preview.replace(/\n+/g, " | ");
}
async function exportBackup(page) {
  await page.evaluate(() => {
    const make = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (b) => { window.__blob = b; return make(b); };
    HTMLAnchorElement.prototype.click = function () {};
  });
  await page.getByRole("button", { name: "Sao lưu / Khôi phục" }).click();
  await page.getByRole("dialog").getByText(/Kèm kết quả/).click();
  await page.getByRole("button", { name: /Tải tệp sao lưu/ }).click();
  await page.waitForFunction(() => window.__blob);
  return page.evaluate(async () => JSON.parse(await new Response(window.__blob.stream().pipeThrough(new DecompressionStream("gzip"))).text()));
}
const log = (name, value) => console.log(name, JSON.stringify(value));
const released = join(oldApp, "Contents/MacOS/VietExam");
const oldBin = createRequire(join(oldRepo, "apps/desktop/package.json"))("electron");
const oldArgs = [join(oldRepo, "apps/desktop")];
const newArgs = [join(repo, "apps/desktop")];
try {
  const original = join(root, "goc"), copy = join(root, "sao"), empty = join(root, "trong");
  let app = await launch(newBin, newArgs, original);
  await app.page.getByRole("button", { name: "Nhập dữ liệu mẫu" }).click();
  await app.page.getByText(/Đã nhập 10 câu/).waitFor();
  await restore(app.page, await gz(app.page, fake));
  const newFile = await exportBackup(app.page);
  log("main: hồ sơ gốc", await dump(app.page));
  log("main: tệp xuất có class_data", newFile.class_data?.map((c) => ({ scans: c.scans.length, roster: c.roster })) ?? null);
  const buffer = await gz(app.page, JSON.stringify(newFile));
  await app.close();
  cpSync(original, copy, { recursive: true });

  app = await launch(oldBin, oldArgs, copy);
  log("0.2.0: mở sau (ms)", app.ms);
  log("0.2.0: trên bản sao", await dump(app.page));
  log("0.2.0: phiếu hiện trên màn hình", await scanShown(app.page));
  await app.page.reload();
  const oldFile = await exportBackup(app.page);
  log("0.2.0: tệp xuất", { questions: oldFile.questions.length, banks: oldFile.banks.length, class_data: oldFile.class_data ?? null });
  await app.close();

  app = await launch(oldBin, oldArgs, empty);
  log("0.2.0 máy trống: xem trước tệp của main", await restore(app.page, buffer));
  log("0.2.0 máy trống: sau khôi phục", await dump(app.page));
  await app.close();

  const rel = spawn(released, [`--user-data-dir=${copy}`], { stdio: "ignore" });
  children.add(rel);
  let relExit = null;
  const relDone = new Promise((r) => rel.once("exit", (code, signal) => { relExit = { code, signal }; r(); }));
  await sleep(20000);
  log("bản phát hành 0.2.0 trên bản sao: còn chạy sau 20 giây", relExit === null);
  rel.kill("SIGTERM");
  await relDone;
  app = await launch(newBin, newArgs, copy);
  log("trở lại main: mở sau (ms)", app.ms);
  log("trở lại main: trên bản sao", await dump(app.page));
  log("trở lại main: phiếu hiện trên màn hình", await scanShown(app.page));
  await app.close();
  console.log("XONG");
} finally {
  for (const c of children) c.kill("SIGTERM"); // còn sót khi script lỗi giữa chừng
  rmSync(root, { recursive: true, force: true });
}
```
