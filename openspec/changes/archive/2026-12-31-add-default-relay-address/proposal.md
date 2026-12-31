# Điền sẵn địa chỉ máy chủ thi trong app

Trạng thái: ZaMin đã duyệt 31/12/2026.

## Why

Trong app desktop và iOS, ô địa chỉ máy chủ để trống nên giáo viên phải tự gõ địa chỉ. Mã đã đọc biến lúc build `VITE_DEFAULT_RELAY_URL` (`apps/web/src/teacher/live/relayTeacherClient.ts:43-46`), nhưng không script build nào đặt biến này.

## What Changes

- Script `build` của `apps/desktop` và `sync` của `apps/mobile` đặt `VITE_DEFAULT_RELAY_URL=https://vietexam-web.netlify.app` khi người dựng chưa đặt biến.
- Đặt biến khác lúc build thì dùng giá trị đó; đặt rỗng thì ô để trống như trước.
- Giáo viên vẫn sửa được địa chỉ ở ô Thi online và ô Quét bằng điện thoại.
- Sửa `apps/mobile/README.md` cho khớp.

Không làm:

- Không nhớ địa chỉ giáo viên đã đổi giữa các lần mở app.
- Không viết cứng địa chỉ trong mã web: `apps/web/test/relayUrl.test.ts` yêu cầu ô để trống khi thiếu biến.
- Không đổi web chạy trên trình duyệt: web luôn dùng chính địa chỉ của nó.
- Không tự gọi máy chủ khi mở app.

## Capabilities

### Modified Capabilities

- `desktop-shell`: thêm địa chỉ máy chủ điền sẵn lúc build.

## Impact

- Mã: `apps/desktop/package.json`, `apps/mobile/package.json`, `apps/mobile/README.md`.
- Dữ liệu học sinh: đường đi không đổi, vẫn mã hóa trước khi gửi. Nhưng giáo viên không sửa ô sẽ dùng máy chủ bản thử Netlify + Supabase, nơi giữ nhật ký IP. Yêu cầu hỏi tư vấn luật và điền email liên hệ trước khi thi thật (`add-netlify-supabase-hosting`) vẫn giữ nguyên.
- Chấm điểm: không. Xuất tệp: không.
- Thư viện mới: không.
- Quay lui: gỡ biến khỏi hai script rồi dựng lại app. App đã cài vẫn đổi được địa chỉ bằng tay.
