# Thiết kế: Netlify + Supabase cho thi online

## Context

Relay hiện tại (`apps/relay/src/server.ts`, `store.ts`) là một tiến trình Node. Ba thứ dựa vào việc chỉ có một tiến trình: bộ đếm tốc độ trong bộ nhớ, danh sách kết nối SSE trong bộ nhớ, và giao dịch SQLite đồng bộ. Hàm serverless không có cả ba.

Những sự thật của phần khách quyết định thiết kế:

- Web học sinh và trang quét luôn gọi `/v1` ở chính địa chỉ đang mở.
- App desktop kiểm `join_url_base` phải cùng origin với địa chỉ relay đã nhập. Vì vậy app phải nhập địa chỉ Netlify, không nhập địa chỉ Supabase.
- `subscribeLiveCounts` nối lại sau 1,5 giây khi mạng lỗi, khi mã trả về không phải 2xx, hoặc khi luồng bị cắt bằng lỗi. Khi luồng **kết thúc êm**, nó chuyển sang `closed` và **không** nối lại.
- Màn thi: SSE chỉ cập nhật số đếm; giáo viên bấm nút để kéo bài. Màn quét phiếu: mỗi sự kiện SSE kích hoạt việc tự kéo ảnh.
- Học sinh gửi lại với mọi lỗi khác 409, giãn từ 1 tới 10 giây; bài chưa gửi nằm trong IndexedDB.

Nguồn số liệu ghi ở cuối tài liệu. Chỗ chưa chạy thử được ghi rõ.

## Goals / Non-Goals

**Goals:** không phải tự chạy máy chủ; `/v1` không đổi; máy chủ không thấy nội dung; quay lui được về Docker.

**Non-Goals:** xem "Phần không làm" trong proposal.

## Decisions

### D1. Đường đi: Netlify Edge Function làm cổng, rồi tới Supabase Edge Function

```
Trình duyệt / app ── /v1/* ──> Netlify Edge Function (cổng)
                                  │ IP đã băm, chữ ký, đường dẫn gốc trong header
                                  ▼
                          Supabase Edge Function `relay`
                                  │ vai trò DB chỉ được EXECUTE
                                  ▼
                          Hàm Postgres trong schema `relay` ──> bảng
```

| Phương án | Được | Vướng |
|---|---|---|
| A. Rewrite trong `netlify.toml` | Ít mã nhất; Netlify ký sẵn bằng `x-nf-sign` | Bị cắt sau 26 giây; tài liệu không nói header nào mang IP thật; chữ ký không gắn với đường dẫn hay IP; mã phiên nằm trong URL ở nhật ký Supabase |
| **B. Netlify Edge Function (chọn)** | Có `context.ip`; băm IP trước khi gửi; nối được các đoạn SSE; chuyển lỗi nền tảng Supabase về dạng `/v1` | Thêm một đoạn mã và hai khóa ở Netlify; giới hạn 50 ms CPU mỗi yêu cầu |
| C. Cổng gọi thẳng Postgres, bỏ Supabase Function | Bớt một chặng, không tốn lượt gọi hàm | Khóa cơ sở dữ liệu nằm ở Netlify; lệch yêu cầu "hàm serverless" ở Supabase |

Không dùng chuyển hướng 307 sang Supabase: trình duyệt bỏ `Authorization` khi sang origin khác, và app cũ sẽ gặp lỗi kiểm origin.

Cổng làm các việc sau, không làm gì thêm:

1. Trả `OPTIONS` 204 tại chỗ, để không tốn lượt gọi Supabase.
2. Tạo yêu cầu mới, không sao chép header lạ từ khách. Đường dẫn Supabase luôn cố định; phương thức, đường dẫn gốc và mã giáo viên đi trong header riêng để không nằm trong URL ở nhật ký Supabase.
3. Gửi `HMAC(khóa băm IP, context.ip)`, không gửi IP gốc.
4. Ký `HMAC(khóa cổng, thời điểm | phương thức | đường dẫn | IP băm | đoạn SSE)`. Chữ ký có hạn 60 giây.
5. Ghim vùng bằng `x-region: ap-southeast-1` để hàm nằm cạnh cơ sở dữ liệu.
6. Đặt CORS và các header chung cho mọi phản hồi. Phản hồi thiếu dấu nhận biết của hàm (402, 540, 544, 546, 502, 504...) thành 500 `internal`.

Cổng và hàm được viết bằng `Request`/`Response` chuẩn, phần gọi mạng, đồng hồ và biến môi trường truyền từ ngoài vào. Nhờ vậy test chạy được bằng Node, không cần `netlify-cli`.

### D2. Bảng và quyền

Schema `relay`, không khai báo cho Data API. Tắt hẳn Data API của project.

| Bảng | Nội dung | Ghi chú |
|---|---|---|
| `sessions` | mã phiên, băm mã giáo viên, bản mã đề, bản mã đáp án, `ends_at`, `expires_at`, `closed`, `rev`, `kind` | như SQLite |
| `attempts` | mã phiên, mã lượt, `seq`, `submitted`, bản mã, `rev` | khóa chính (phiên, lượt), xóa theo phiên |
| `seen` | mã phiên, mã lượt, `seq`, `submitted` | còn lại sau ack để chống gửi lại |
| `usage` | một dòng: tổng byte, số phiên | sửa trong cùng giao dịch |
| `limits` | một dòng: các hạn mức | thay cho tham số `limits` |
| `rate_windows` | khóa bộ đếm, lúc bắt đầu, số lần | `UNLOGGED`; chỉ chứa IP đã băm |
| `live_leases` | mã phiên, mã luồng, hạn | `UNLOGGED`; hết hạn sau 30 giây |

| Ai | Được làm | Không được |
|---|---|---|
| Trình duyệt, app | Gọi `/v1` ở Netlify | Mọi truy cập bảng, hàm SQL, khóa Supabase |
| `anon`, `authenticated`, `PUBLIC` | Không gì cả | Đọc, ghi, gọi hàm |
| `relay_fn` (vai trò của Edge Function) | `EXECUTE` trên các hàm được liệt kê | Đọc hoặc ghi thẳng bảng |
| `relay_owner` (không đăng nhập được) | Sở hữu bảng và hàm `SECURITY DEFINER`, `search_path` rỗng | Dùng từ bên ngoài |
| Chủ dự án trong dashboard | Toàn quyền quản trị; chỉ thấy bản mã | Giải mã |

RLS bật trên mọi bảng và không có policy. RLS chỉ là lớp thứ hai; lớp chính là thu hồi quyền, vì RLS không áp dụng cho chủ bảng và không chặn việc gọi hàm.

Edge Function nối bằng `RELAY_DB_URL` của `relay_fn` qua pooler, dùng tham số ràng buộc. Supabase tự đặt sẵn `SUPABASE_DB_URL` và khóa quản trị trong môi trường hàm; mã của ta không đọc chúng và có test quét mã để giữ điều này. Rủi ro còn lại: ai sửa được mã hàm thì dùng được khóa đó.

Không gọi Postgres qua Data API bằng khóa quản trị: khóa đó bỏ qua RLS, mạnh hơn mức cần.

### D3. Giữ đúng thứ tự và tính nguyên tử

Mỗi yêu cầu đi hai bước:

1. `relay.admit(...)`: tính hạn tốc độ, kiểm mã giáo viên, kiểm phiên, đúng thứ tự của relay hiện tại, **trước** khi đọc thân. Bộ đếm được giữ kể cả khi bước 2 lỗi.
2. Hàm đọc thân có đếm byte và dừng khi quá giới hạn, kiểm dạng, rồi gọi đúng một hàm SQL cho thao tác đó.

`relay.put_attempt` khóa dòng phiên bằng `FOR UPDATE`, so `seq`, kiểm đóng/hết giờ, kiểm số lượt, khóa dòng `usage`, kiểm dung lượng, tăng `rev`, ghi `attempts` và `seen`. Mọi hàm khóa theo thứ tự phiên rồi `usage` để tránh khóa chéo. Hai yêu cầu cùng lượt đến ngược thứ tự vẫn giữ `seq` lớn nhất.

Bản mã giữ kiểu `text`, không đổi sang nhị phân, để trả lại đúng từng ký tự. Tổng byte tính bằng `octet_length` như relay.

Mã giáo viên: hàm tính SHA-256, SQL so sánh với băm đã lưu. Khác relay ở chỗ phép so sánh trong SQL không bảo đảm thời gian hằng. Chấp nhận được vì thứ bị so là băm của 32 byte ngẫu nhiên.

### D4. Giới hạn không dựa vào bộ nhớ

- Các hạn của relay giữ nguyên con số, trừ dung lượng. Cửa sổ cố định bắt đầu ở lần gọi đầu, tính bằng một câu `INSERT ... ON CONFLICT DO UPDATE` trong Postgres.
- IP chỉ lấy từ cổng đã ký. `X-Forwarded-For` do khách gửi bị bỏ qua ở cả hai nơi.
- Gọi thẳng địa chỉ Supabase: thiếu chữ ký hợp lệ thì trả 404 `not_found` trước khi chạm cơ sở dữ liệu. **Không chặn được việc tốn lượt gọi**, vì Supabase tính cả lượt bị từ chối.
- Thêm một luật giới hạn tốc độ của Netlify cho `/v1/*` ở mức 10.000 lần mỗi 60 giây mỗi IP, làm lưới ngoài. Phản hồi 429 của lưới này không theo dạng `/v1`; khách cũ vẫn thử lại.

### D5. Đếm trực tiếp (SSE)

Không giữ được một luồng Supabase cho cả buổi: giới hạn là 150 giây ở gói Free, 400 giây ở gói trả phí.

- Supabase Function gửi sự kiện đầu ngay, sau đó hỏi `rev` và số đếm mỗi 2 giây. Có thay đổi thì gửi sự kiện; mỗi 15 giây gửi một dòng chú thích giữ kết nối. Khách cũ bỏ qua dòng này.
- Mỗi đoạn dừng ở 120 giây và báo lý do bằng dòng chú thích: hết đoạn, hoặc phiên không còn.
- **Cổng nối đoạn:** hết đoạn thì cổng gọi đoạn kế tiếp với `rev` cuối, còn luồng tới trình duyệt vẫn mở. Khách cũ không thấy gì.
- Khi không nối được đoạn mới, hoặc gần chạm giới hạn của Netlify, cổng **cắt luồng bằng lỗi**, không đóng êm. Khách cũ hiện "Đang kết nối lại" rồi tự nối sau 1,5 giây.
- Phiên bị xóa hoặc hết hạn thì đóng êm, như hiện nay.
- Hạn 5 luồng dùng `live_leases`. Luồng rớt đột ngột chiếm chỗ thêm tối đa 30 giây.

**Chưa chạy thử:** Netlify không công bố thời lượng tối đa của luồng, và chưa biết việc cắt bằng lỗi có tới trình duyệt thành lỗi đọc hay thành kết thúc êm. Đây là cổng dừng ở bước thử nghiệm.

Nếu thành kết thúc êm, bản cũ sẽ hiện "Mất kết nối" và ngừng đếm. Không mất bài: màn thi vẫn kéo bằng nút; màn quét phải bấm nhận tay hoặc mở lại. Bản web mới tự nối lại; app desktop cũ cần cập nhật.

Phương án khác đã loại: Supabase Realtime (khách cũ không dùng được, trình duyệt phải giữ khóa Supabase); hỏi định kỳ thay SSE (phải đổi khách).

### D6. Xóa sau 24 giờ

- Mọi câu đọc và ghi đều kiểm `expires_at`, nên dữ liệu hết hạn không trả ra dù chưa kịp xóa.
- `pg_cron` chạy `relay.sweep()` mỗi phút: xóa phiên, cửa sổ tốc độ, chỗ SSE, và nhật ký của chính cron. Tạo phiên mới cũng gọi dọn.
- Bật autovacuum dày hơn cho `attempts` và phần TOAST của nó. Một lớp 60 học sinh ghi đè khoảng 47 MB nên không để mặc định.
- Dữ liệu đã xóa còn trong trang cũ tới khi vacuum ghi đè, và trong WAL tới khi quay vòng. Đây là bản mã; muốn đọc phải có link chứa khóa.
- Gói Free không có sao lưu. Gói Pro sao lưu hằng ngày giữ 7 ngày, tức **bản mã có thể còn quá 24 giờ**. Chưa thấy tài liệu cho tắt.
- Project Free bị tạm dừng sau khoảng 7 ngày ít hoạt động. Lúc đó phiên cũ đã hết hạn từ lâu. Khi mở lại, lần dọn đầu xóa phần sót.

### D7. Nhật ký

Mã của ta chỉ ghi tên loại lỗi, như relay. Ngoài ra:

| Nơi | Giữ gì | Bao lâu |
|---|---|---|
| Netlify | IP, URL, trình duyệt | Xem được 24 giờ (Free) hoặc 7 ngày (Pro); DPA ghi nhật ký CDN giữ 30 ngày và lưu trữ tới 13 tháng |
| Supabase | Phương thức, đường dẫn cố định, trạng thái, IP của Netlify nếu có | Xem được 1 ngày (Free), 7 ngày (Pro) |

Không nơi nào nhận khóa giải mã, vì trình duyệt không gửi phần sau `#`. Không tắt được nhật ký Netlify theo tài liệu đã đọc, nên trang quyền riêng tư phải nói rõ. Postgres: vai trò `relay_fn` tắt ghi câu lệnh và tham số khi lỗi, nếu Supabase cho đặt; kiểm ở bước thử nghiệm.

### D8. Web tĩnh trên Netlify

- Build: `npm ci --ignore-scripts --workspace=apps/web --workspace=packages/core`, rồi `npm --workspace=apps/web run build`; thư mục ra `apps/web/dist`. Cách bắt Netlify dùng đúng lệnh cài này được kiểm ở bước thử nghiệm.
- Header chép nguyên văn từ `deploy/Caddyfile`; có test so hai nơi. CSP không nới thêm. `connect-src 'self' https:` giữ nguyên vì giáo viên có thể nhập relay khác.
- `/assets/*` thiếu thì 404, không trả `index.html`. Đường dẫn khác về `/index.html` với mã 200.
- Tắt Pretty URLs, để `/index.html` và `/privacy.html` không bị chuyển hướng và chế độ mất mạng không hỏng.
- Netlify theo dõi nhánh `online`, không theo `main`: mỗi lần triển khai tốn 15 credit, gói Free chỉ có 300 mỗi tháng. Bản xem trước không có khóa thật.

### D9. Test hợp đồng

`tests/contract/` chỉ nói chuyện qua HTTP và một giao diện nhỏ: địa chỉ, đổi hạn mức, đặt giờ, dọn, xem dữ liệu lưu.

| Đích | Cách chạy | Khi nào |
|---|---|---|
| Relay trong tiến trình | `startRelay` với `now` và `limits` | mọi `npm test` |
| Relay trong Docker | dựng ảnh từ `apps/relay/Dockerfile`; bỏ nhóm cần đổi giờ, đổi hạn mức hoặc đọc kho | trước khi phát hành |
| Supabase tại máy | `supabase start` + `supabase functions serve` + cổng chạy bằng Node | job CI riêng, trước khi gộp |
| Netlify + Supabase thật (thử) | nhóm kiểm nhanh, không cần quyền quản trị | sau mỗi lần triển khai |

Đích Docker chạy qua HTTP nên không đổi được hạn mức khi đang chạy (chỉ đặt được tổng byte lúc khởi chạy bằng `RELAY_MAX_STORED_BYTES`) và không đọc được kho. Task 2.4 phải ghi các kịch bản đó là bỏ qua ở đích này, kèm lý do.

Đồng hồ của phần mới nằm trong hàm SQL `relay.clock()`. Test thay hàm này trong cơ sở dữ liệu tại máy. Bản thật không có cửa sau nào để đổi giờ.

Cần Docker và Supabase CLI. Không cần cài Deno riêng, vì CLI chạy Edge Function trong Docker. Test cũ của relay giữ nguyên.

### D10. Quay lui

Web Netlify không đổi được địa chỉ relay của học sinh, vì học sinh luôn dùng cùng origin. Có ba mức:

1. Lỗi do bản mới: chọn lại bản triển khai trước trong Netlify và triển khai lại hàm Supabase của phiên bản cũ. Lược đồ chỉ thêm, không xóa cột trong cùng một bản.
2. Lỗi do nền tảng: chạy cách Docker hiện có. Dự án không có tên miền riêng, nên bản Docker là một địa chỉ mới: giáo viên mở địa chỉ đó, tạo phiên mới và gửi link mới cho học sinh. Dữ liệu trong trình duyệt gắn với địa chỉ cũ, nên bài học sinh chưa gửi KHÔNG chuyển theo; kho câu hỏi và phiên của giáo viên cũng không tự xuất hiện ở địa chỉ mới.

Việc nên làm trước khi chuyển (khi bản cũ còn mở được):

- Giáo viên sao lưu kho ở địa chỉ cũ rồi khôi phục ở địa chỉ mới.
- Nếu máy chủ cũ còn nhận bài: chờ học sinh thấy bài đã gửi, giáo viên kéo hết bài và xuất kết quả.
- Dặn học sinh không xóa dữ liệu trình duyệt và giữ lại đáp án của bài chưa gửi (ví dụ chụp màn hình) để làm lại hoặc đối chiếu.

Phiên đang mở không chuyển được giữa hai máy chủ. Không quay lui giữa giờ thi nếu còn cách khác.

## Capacity

Đo bằng `packages/core/src/crypto.ts` ngày 30/12/2026: bài 40 câu có thân PUT 15,2 đến 15,7 KB. Đề chữ 40 câu ước lượng 51 đến 83 KB. Giả định mỗi học sinh sửa 10 lần: 51 PUT + 2 GET = 53 yêu cầu.

| Một lớp 60 học sinh | Lượng |
|---|---|
| Yêu cầu học sinh | 3.180 |
| Yêu cầu giáo viên và đoạn SSE (45 phút) | khoảng 40 |
| Học sinh gửi lên | khoảng 47 MB |
| Tải đề hai lần, đề chữ | 6 đến 10 MB |
| Tải đề hai lần, đề tối đa 2 MiB | khoảng 252 MB |
| Bản mã còn lưu | khoảng 1 MB, đề có ảnh thì thêm tối đa khoảng 4 MB |

## Risks / Trade-offs

- [Netlify Free hết credit thì cả web lẫn `/v1` dừng tới kỳ sau] → theo dõi credit; dùng gói trả phí cho buổi thi thật; giữ Docker sẵn sàng.
- [Người lạ gọi dồn làm hết hạn mức] → luật tốc độ của Netlify, chữ ký cổng, giới hạn phiên; không loại bỏ hoàn toàn.
- [Luồng SSE hoặc CPU 50 ms của cổng không đủ cho 45 phút] → thử trước khi viết phần chính; cổng chủ động cắt sớm nếu cần.
- [Đề 2 MiB, 60 học sinh cùng mở, hàm có 256 MB bộ nhớ] → test tải riêng cho trường hợp này.
- [Hai nhà cung cấp, thêm khóa phải giữ] → khóa tách theo môi trường, có hướng dẫn thay khóa.
- [Dữ liệu ở nước ngoài] → chưa có ý kiến pháp lý; chủ dự án quyết định.

## Migration Plan

Thử nghiệm riêng → test hợp đồng → mã → bản thử → test tải → chủ dự án xác nhận → bản thật. Các bước ở `tasks.md`.

## Open Questions

Các câu hỏi đã được trả lời ngày 30/12/2026, xem mục "Quyết định của chủ dự án" trong `proposal.md`. Còn lại trước khi thi thật: tư vấn luật về vùng dữ liệu, email liên hệ quyền riêng tư, và các mục chỉ thử được trên nền tảng thật.

## Nguồn

- Supabase: https://supabase.com/docs/guides/functions/limits , https://supabase.com/pricing , https://supabase.com/docs/guides/functions/logging , https://supabase.com/docs/guides/api/securing-your-api , https://supabase.com/docs/guides/platform/backups , https://supabase.com/docs/guides/platform/free-project-pausing , https://supabase.com/docs/guides/platform/http-status-codes , https://supabase.com/docs/guides/functions/regional-invocation , https://supabase.com/docs/guides/cron
- Netlify: https://docs.netlify.com/manage/routing/redirects/rewrites-proxies/ , https://docs.netlify.com/build/edge-functions/limits/ , https://docs.netlify.com/build/edge-functions/api/ , https://docs.netlify.com/manage/security/secure-access-to-sites/rate-limiting/ , https://docs.netlify.com/manage/monitoring/observability/overview/ , https://www.netlify.com/pdf/netlify-dpa.pdf , https://docs.netlify.com/manage/billing/resume-paused-projects/ , https://docs.netlify.com/manage/routing/redirects/redirect-options/
