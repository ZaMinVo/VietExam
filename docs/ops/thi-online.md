# Thi online bằng Netlify và Supabase: thiết lập và vận hành

Change `add-netlify-supabase-hosting`. Người làm các bước có tài khoản là **chủ dự án**.

> **Không gửi khóa, mật khẩu hay token cho bất kỳ ai, kể cả trợ lý AI, qua chat, issue, PR hay ảnh chụp màn hình.**
> Chỉ dán thẳng vào ô của Supabase, Netlify hoặc GitHub. Lỡ lộ thì thay ngay (mục 3).

## Trước khi thi thật (bắt buộc cả hai)

1. **Điền email liên hệ về quyền riêng tư** vào trang quyền riêng tư (`apps/web/public/privacy.html`).
2. **Hỏi tư vấn luật**:
   - việc đặt dữ liệu học sinh ở Singapore (vùng này mới được duyệt cho bản thử);
   - nơi Netlify lưu nhật ký truy cập (có địa chỉ IP và URL có mã phiên). Nhật ký này không chỉ nằm ở Singapore.

## Chưa thử trên nền tảng thật

Mọi thứ dưới đây mới chạy với Supabase tại máy, hoặc chưa chạy lần nào:

- Workflow `Deploy online`, mọi bước trong tài liệu này trên dashboard thật (tên mục có thể khác).
- Migration trên Supabase thật (tạo vai trò `relay_owner`, `relay_fn`, `pg_cron`, tắt ghi câu lệnh của `relay_fn`).
- Cổng Netlify (`netlify/edge-functions/`) và `netlify.toml`: header, đường dẫn dự phòng, 404, Pretty URLs.
- Lệnh cài lúc build trên Netlify (design D8). `netlify.toml` đặt `NPM_FLAGS = "--version"` để bỏ bước Netlify tự cài, rồi lệnh build chạy `npm ci --ignore-scripts` cho `apps/web` và `packages/core`; `npm_config_ignore_scripts = "true"` là chốt dự phòng. [Tài liệu Netlify](https://docs.netlify.com/build/configure-builds/manage-dependencies/) chỉ nói `NPM_FLAGS` là cờ cho `npm install`, **không có tùy chọn chính thức để bỏ bước cài**; `--version` là cách cộng đồng dùng ([diễn đàn Netlify](https://answers.netlify.com/t/how-can-i-use-npm-ci-instead-of-npm-install/12570)). Ở lần build đầu, mở nhật ký và kiểm: bước cài tự động chỉ in số phiên bản npm, không cài gói nào.
- SSE 45 phút, cách cắt luồng, ngắt người đọc chậm, thân 2 MiB, IP, header, nhật ký, hạn CPU của hàm (task 1.3).
- Tải 60 học sinh (7.1) và **mọi đường quay lui** (7.3; phần tại máy đã tập, xem [tap-quay-lui.md](tap-quay-lui.md)).

## 1. Tạo tài khoản và project thử (task 1.2)

Dùng gói Free. Bật xác thực hai lớp cho Supabase, Netlify và GitHub.

### 1.1 Supabase

1. Đăng ký ở <https://supabase.com>, tạo project mới (ví dụ `vietexam-thu`), **Region: Southeast Asia (Singapore)**.
2. Để Supabase sinh mật khẩu cơ sở dữ liệu, lưu vào trình quản lý mật khẩu.
3. Ghi lại **Project ref** (20 chữ cái trong địa chỉ dashboard; không phải bí mật).
4. Settings → **Data API**: tắt hẳn. Không bật Auth, Storage, Realtime cho việc này.
5. Account → Access Tokens: tạo token riêng cho việc triển khai, đặt hạn dùng. Nếu có loại giới hạn quyền (scoped), chỉ cấp cho đúng project này: `database_write`, `database_pooling_config_read`, `projects_read`, `project_admin_read`, `edge_functions_read`, `edge_functions_write`. Token thường có quyền trên **cả tài khoản**.

### 1.2 GitHub (repo `ZaMinVo/VietExam`)

Settings → Environments → tạo `online-production`:

- **Required reviewers**: chọn chính bạn; không bật "Prevent self-review".
- **Deployment branches**: chỉ `main`.
- Thêm vào **môi trường này**, không thêm ở cấp repo:

| Loại | Tên | Giá trị |
| --- | --- | --- |
| Secret | `SUPABASE_ACCESS_TOKEN` | token ở 1.1 bước 5 |
| Secret | `SUPABASE_DB_PASSWORD` | mật khẩu ở 1.1 bước 2 |
| Variable | `SUPABASE_PROJECT_REF` | Project ref |

### 1.3 Đưa cơ sở dữ liệu và hàm lên

Sau khi mã đã ở `main` và CI xanh: Actions → **Deploy online** → Run workflow, chọn `part = all`, gõ `TRIEN KHAI`, rồi duyệt môi trường. Lần chạy này đưa cơ sở dữ liệu và hàm lên, rồi tạo nhánh `online` cho Netlify ở 1.4. Hàm chưa phục vụ được cho tới khi đặt biến ở mục 2.

### 1.4 Netlify

Làm sau khi lần chạy `all` ở 1.3 đã tạo nhánh `online`.

1. Đăng ký ở <https://app.netlify.com>, Add new project → Import từ GitHub. Chỉ cấp cho app Netlify **một repo** VietExam.
2. **Production branch: `online`** (không phải `main`: mỗi lần triển khai tốn credit).
3. Tắt **Deploy Previews** và **Branch deploys**.
4. Ghi lại địa chỉ `https://<tên>.netlify.app`. Không cần tên miền riêng.

## 2. Đặt biến

### 2.1 Mật khẩu của vai trò `relay_fn`

Migration không đặt mật khẩu. Sinh trên máy của bạn (chỉ chữ số và a–f, khỏi phải mã hóa trong URL):

```
openssl rand -hex 24
```

Đặt bằng `psql` với lệnh `\password relay_fn` (mật khẩu không đi nguyên văn lên máy chủ). Không có `psql` thì dùng SQL Editor: `alter role relay_fn password '<mật khẩu>';`, chạy xong xóa đoạn đó khỏi lịch sử/snippet; nhật ký của Supabase vẫn có thể giữ câu lệnh.

### 2.2 Supabase → Edge Functions → Secrets

| Tên | Giá trị |
| --- | --- |
| `RELAY_DB_URL` | Connect → **Transaction pooler**; đổi user thành `relay_fn.<project ref>`, mật khẩu ở 2.1. Không cần thêm `sslmode`. **Không** dùng user `postgres`. |
| `RELAY_DB_CA` | Chứng chỉ CA của project, cách lấy ở dưới. Công khai, không phải khóa bí mật. |
| `RELAY_GATEWAY_SECRET` | `openssl rand -hex 32` (tối thiểu 32 ký tự); cùng giá trị với Netlify |
| `PUBLIC_WEB_URL` | `https://<tên>.netlify.app` |

`RELAY_DB_CA`: trong dashboard Supabase vào **Database → Settings → SSL Configuration → Download certificate**, mở file `.crt` bằng trình soạn văn bản và dán **toàn bộ**, kể cả hai dòng `BEGIN`/`END` (mất xuống dòng cũng được). Hàm luôn kết nối TLS và kiểm chứng chỉ bằng CA này; thiếu biến hoặc dán sai thì hàm không khởi động và mọi `/v1` lỗi, không nối trần. Chạy tại máy (`serve-local.sh`) không cần biến này.

**Chưa thử trên Supabase thật.** Khi tạo project phải kiểm: `/v1` trả lời được, và trong lúc đang gọi, SQL Editor chạy câu dưới phải ra `true` (nếu qua pooler thì câu này chỉ cho biết chặng pooler → Postgres, không chứng minh chặng hàm → pooler; chặng đó do hàm tự bắt buộc):

```
select a.usename, s.ssl, s.version from pg_stat_ssl s join pg_stat_activity a using (pid) where a.usename = 'relay_fn';
```

### 2.3 Netlify → Site configuration → Environment variables

Đánh dấu "secret", chỉ cho ngữ cảnh **Production**.

| Tên | Giá trị |
| --- | --- |
| `RELAY_FUNCTION_URL` | `https://<project ref>.supabase.co/functions/v1/relay` |
| `RELAY_GATEWAY_SECRET` | như ở Supabase (tối thiểu 32 ký tự) |
| `RELAY_IP_HASH_KEY` | `openssl rand -hex 32`, khác khóa trên (tối thiểu 32 ký tự) |
| `ALLOWED_ORIGINS` | `https://<tên>.netlify.app,app://vietexam,capacitor://localhost` (không phải bí mật; ngăn bằng dấu phẩy; `*` và `null` bị bỏ qua) |
| `RELAY_STREAM_MAX_SECONDS` | Tùy chọn: cắt luồng đếm trước khi Netlify tự cắt. **Để trống** tới khi thử trên project thử (task 1.3). |

Thiếu `RELAY_FUNCTION_URL`, hoặc một trong hai khóa ngắn hơn 32 ký tự, thì mọi `/v1` trả 500. Tên biến theo `netlify/edge-functions/relay-gateway.ts`.

Đổi biến ở Netlify thì phải triển khai lại mới có hiệu lực. Lần đầu: đặt xong biến thì vào Netlify → Deploys → **Trigger deploy** (bản build lúc import chưa có biến), rồi kiểm như ở mục 5.

### 2.4 Giới hạn chờ 30 giây của cổng

Cổng chờ Supabase trả lời tối đa **30 giây**, tính cả lúc gửi thân yêu cầu; quá hạn thì trả 500. Netlify tự cắt sau 40 giây nếu chưa có header.

- Đề gần 2 MiB trên mạng chậm (đường lên dưới khoảng 0,56 Mbit/s) sẽ nhận 500.
- Suy luận từ mã, **chưa thử**: nếu Supabase đã tạo phiên mà trả lời quá 30 giây, giáo viên thấy lỗi và bấm lại có thể sinh phiên thứ hai.
- **Khi có site thật phải thử**: tạo phiên với đề gần 2 MiB trên mạng chậm, rồi kiểm có phiên thừa không.

## 3. Thay khóa

Không thay trong giờ thi. Dùng môi trường thử và thật với khóa khác nhau.

| Khóa | Cách thay | Ảnh hưởng |
| --- | --- | --- |
| `RELAY_GATEWAY_SECRET` | Đặt giá trị mới ở Supabase và Netlify, triển khai lại web | `/v1` lỗi trong lúc hai bên lệch nhau |
| Mật khẩu `relay_fn` | Làm lại 2.1 rồi sửa `RELAY_DB_URL` | `/v1` lỗi tới khi sửa xong |
| `RELAY_IP_HASH_KEY` | Đổi ở Netlify, triển khai lại | Bộ đếm tốc độ theo IP bắt đầu lại |
| `SUPABASE_ACCESS_TOKEN` | Tạo mới, sửa secret GitHub, thu hồi token cũ | Không |
| Mật khẩu cơ sở dữ liệu | Reset trong dashboard, sửa secret GitHub | Không ảnh hưởng `relay_fn` |

Nghi bị lộ: thu hồi/thay ngay cả khóa đó, rồi xem nhật ký Supabase và Netlify.

## 4. Hạn mức gói Free

Số xem ngày 30/12/2026 ở trang giá của hai bên; kiểm lại trước mỗi kỳ thi.

| Nơi | Hạn | Hết hạn thì |
| --- | --- | --- |
| Netlify | 300 credit/tháng, hạn cứng. Triển khai bản thật 15; băng thông 20/GB; 2 mỗi 10.000 yêu cầu; tính toán 10/GB-giờ | **Mọi project trong tài khoản tạm dừng**, gồm cả web và `/v1` |
| Supabase | Cơ sở dữ liệu 500 MB; tải ra 5 GB; 500.000 lượt gọi hàm; 2 project hoạt động; nhật ký 1 ngày | Bị hạn chế theo chính sách Supabase |
| Supabase | Project ít hoạt động khoảng 1 tuần bị tạm dừng | Mở lại trong dashboard trước buổi thi |

Một lớp 60 học sinh (ước lượng trong design.md): khoảng 3.200 yêu cầu, gửi lên 47 MB, tải đề 6–10 MB (đề chữ) tới 252 MB (đề 2 MiB). Trần dung lượng của phần máy chủ là 250 MB (`relay.limits.stored_bytes`).

**Trước mỗi buổi thi:** xem credit Netlify còn lại và mục Usage của Supabase; project không bị tạm dừng; không triển khai trong ngày thi; thử tạo một phiên, nộp một bài, rồi xóa. Không có sao lưu ở gói Free (dữ liệu thi vốn chỉ giữ 24 giờ): **giáo viên kéo bài và xuất kết quả ngay sau buổi thi.**

## 5. Triển khai

- Chỉ chạy tay: Actions → **Deploy online**, từ `main`, do tài khoản chủ repo, gõ `TRIEN KHAI`. Merge hay push không tự triển khai.
- Máy nào đăng nhập `gh` bằng tài khoản chủ repo (kể cả trợ lý AI) cũng gọi được workflow; lớp chặn còn lại là bước duyệt môi trường. Vì vậy phải đặt Required reviewers ở 1.2.
- `all`: migration → hàm → nhánh `online`. `function`: chỉ hàm. `web`: chỉ web và cổng.
- CI của commit phải xanh (`check`, `e2e`, `supabase`).
- Migration chỉ thêm; không xóa cột trong cùng một bản với mã ngừng dùng cột đó.

Sau khi triển khai, kiểm: `curl -I https://<tên>.netlify.app/` có đủ header bảo mật; tạo phiên, nộp, kéo bài, xóa phiên; gọi thẳng `RELAY_FUNCTION_URL` phải nhận 404.

## 6. Quay lui (đã tập tại máy, chưa tập trên nền thật)

Lệnh, thời gian đo được và cách trở lại: [tap-quay-lui.md](tap-quay-lui.md). Không quay lui giữa giờ thi nếu còn cách khác.

**a. Lỗi do bản web/cổng mới:** Netlify → Deploys → chọn bản trước → **Publish deploy**, rồi khóa tự xuất bản (Lock) tới khi sửa xong.

**b. Lỗi do bản hàm mới:** Deploy online với `part = function`, `commit = <SHA tốt, đủ 40 ký tự, đã có trên main>`. Cơ sở dữ liệu giữ nguyên. **Không chọn SHA trước `bebfb56`** (chưa bắt buộc TLS có kiểm chứng chỉ).

**c. Lỗi do nền tảng:** chạy cách Docker trong [deploy/README.md](../../deploy/README.md). Bản Docker là **địa chỉ mới**: giáo viên tạo phiên mới và gửi link mới; bài học sinh chưa gửi **không** chuyển theo. Trước khi chuyển (khi bản cũ còn mở được):

- Sao lưu kho ở địa chỉ cũ, khôi phục ở địa chỉ mới.
- Nếu máy chủ cũ còn nhận bài: chờ học sinh thấy bài đã gửi, kéo hết và xuất kết quả.
- Dặn học sinh không xóa dữ liệu trình duyệt, giữ lại đáp án chưa gửi (chụp màn hình).

> **Việc còn mở:** `deploy/` cần một tên máy chủ có DNS để Caddy xin chứng chỉ TLS, mà dự án chưa có tên miền riêng. Phải chọn trước một địa chỉ HTTPS dùng được (và máy chạy) thì đường quay lui này mới dùng được khi cần.

**d. Gỡ cơ sở dữ liệu:** `tools/hosting/rollback.sql` **xóa mọi phiên thi và bài đang giữ**. Chỉ chạy khi chủ dự án duyệt và không còn buổi thi.
