# desktop-shell Specification

## Purpose

Đặc tả nền cho hành vi hiện tại của vỏ ứng dụng desktop.

## Requirements

### Requirement: Phục vụ tệp nội bộ
Ứng dụng SHALL chỉ phục vụ tệp nằm trong bản web đóng gói qua `app://vietexam`.

Giải mã phần trăm; lỗi giải mã, byte NUL, host khác hoặc đường dẫn ra ngoài gốc → 404; đường dẫn không có đuôi → `index.html`.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Cách gọi: ứng dụng `apps/desktop` (Electron) nạp bản web dưới origin `app://vietexam`. Hàm thuần kiểm được ở `apps/desktop/src/policy.ts`.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Tuyến trong app
- **WHEN** mở `app://vietexam/student`
- **THEN** trả `index.html`

#### Scenario: Tệp tĩnh
- **WHEN** xin tệp `.js` có trong gói
- **THEN** trả tệp đó

#### Scenario: Thoát thư mục
- **WHEN** đường dẫn có đuôi chứa `%2e%2e%2f` ra ngoài gốc
- **THEN** 404

#### Scenario: Hàm thuần của chính sách
- **GIVEN** chữ ký công khai sau

Import từ `apps/desktop/src/policy.ts` (không cần Electron):

| Tên | Kết quả |
|---|---|
| `APP_SCHEME`, `APP_HOST`, `APP_ORIGIN` | `"app"`, `"vietexam"`, `"app://vietexam"` |
| `CONTENT_SECURITY_POLICY: string` | chuỗi CSP ở requirement dưới, các chỉ thị nối bằng `"; "` |
| `isAppUrl(url: string): boolean` | đúng khi giao thức `app:` và host `vietexam`; URL sai dạng → `false` |
| `isExternalUrl(url: string): boolean` | đúng chỉ với `https:` hoặc `mailto:` |
| `resolveAppFile(root: string, url: string): string\|null` | đường dẫn `join(root, …)`; `null` nghĩa là trả 404 |
| `isPermissionAllowed(permission: string, url: string, mediaTypes: string[] = []): boolean` | xem "Quyền thiết bị" |
| `DEBUG_SWITCHES: string[]` | 7 cờ ở "Cứng hoá bản đóng gói", không có `--` |
| `refusesToStart(isPackaged: boolean, hasSwitch: (name: string) => boolean): boolean` | đúng khi `isPackaged` và có ít nhất một cờ |

Đường dẫn không có đuôi luôn thành `index.html`, kể cả khi chứa `%2e%2e%2f`: `app://vietexam/%2e%2e%2fa` → `<root>/index.html`, còn `app://vietexam/%2e%2e%2fa.js` → `null`.

- **WHEN** người viết test gọi theo chữ ký này
- **THEN** nhận đúng kiểu kết quả đã nêu

#### Scenario: Phần cần Electron
- **GIVEN** `resolveAppFile`, `isAppUrl`, `isExternalUrl`, `isPermissionAllowed`, `refusesToStart`, `CONTENT_SECURITY_POLICY` kiểm được bằng test thường
- **WHEN** Scenario cần ứng dụng chạy thật (nạp `index.html` và tệp tĩnh, CSP chặn script hoặc `http:`, cửa sổ mới, điều hướng, xin quyền, một thể hiện, thoát mã 1, fuses, menu)
- **THEN** cần Electron/GUI; riêng cờ gỡ lỗi, một thể hiện và fuses cần bản đóng gói

### Requirement: Chính sách bảo mật nội dung
Mọi phản hồi SHALL kèm `nosniff` và CSP sau.

```
default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob:; manifest-src 'self'; worker-src 'self'; connect-src 'self' https:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
```

#### Scenario: Relay HTTPS
- **WHEN** gọi relay `https://`
- **THEN** được phép

#### Scenario: Script ngoài
- **WHEN** trang nạp script từ máy chủ khác
- **THEN** bị chặn

#### Scenario: Relay HTTP
- **WHEN** gọi `http://` ngoài `app://vietexam`
- **THEN** bị chặn

### Requirement: Điều hướng và cửa sổ mới
Ứng dụng SHALL giữ điều hướng trong app và chỉ mở ngoài URL `https:` hoặc `mailto:` bằng trình duyệt hệ thống.

Cửa sổ mới luôn bị từ chối; `will-navigate` chặn URL ngoài app; webview bị chặn.

#### Scenario: Liên kết https
- **WHEN** `window.open("https://…")`
- **THEN** không có cửa sổ app mới, mở trình duyệt

#### Scenario: Điều hướng trong app
- **WHEN** chuyển sang đường dẫn `app://vietexam/…`
- **THEN** được

#### Scenario: Giao thức khác
- **WHEN** URL `file:` hoặc `javascript:`
- **THEN** không mở gì

### Requirement: Quyền thiết bị
Ứng dụng SHALL chỉ cấp cho trang của app quyền ghi clipboard đã làm sạch và camera.

`clipboard-sanitized-write`; `media` chỉ khi `mediaTypes` khác rỗng và mọi mục là `video`. Tắt kiểm chính tả.

#### Scenario: Camera
- **WHEN** xin `video`
- **THEN** cấp

#### Scenario: Camera kèm micro
- **WHEN** xin `video` và `audio`
- **THEN** từ chối

#### Scenario: Quyền khác hoặc trang khác
- **WHEN** xin vị trí, hoặc URL không thuộc app
- **THEN** từ chối

### Requirement: Cứng hoá bản đóng gói
Bản đóng gói SHALL thoát với mã 1 khi được chạy kèm cờ gỡ lỗi, và chỉ chạy một thể hiện.

#### Scenario: Quy tắc chi tiết
- **GIVEN** các quy tắc và định dạng sau

Cờ: `remote-debugging-port`, `remote-debugging-pipe`, `inspect`, `inspect-brk`, `inspect-brk-node`, `inspect-port`, `inspect-publish-uid`. Cửa sổ 1280×832 (tối thiểu 390×600), tiêu đề "VietExam", `contextIsolation`, `sandbox`, không `nodeIntegration`. `appId vn.vietexam.app`; fuses tắt RunAsNode, NODE_OPTIONS, đối số inspect, đặc quyền `file:`; bật chỉ nạp từ asar và kiểm toàn vẹn. Gói web không có `*.map`, `sw.js`. Menu View không có reload hay devtools.

- **WHEN** gọi hành vi này
- **THEN** kết quả đúng theo các quy tắc trên

#### Scenario: Chạy thường
- **WHEN** mở ứng dụng
- **THEN** một cửa sổ

#### Scenario: Mở lần hai
- **WHEN** mở thêm khi đang chạy
- **THEN** cửa sổ cũ được đưa lên

#### Scenario: Cờ gỡ lỗi
- **WHEN** bản đóng gói chạy với `--inspect`
- **THEN** thoát mã 1

### Requirement: Địa chỉ máy chủ điền sẵn
Bản dựng app desktop và iOS SHALL điền sẵn địa chỉ máy chủ thi được chọn lúc build, mặc định `https://vietexam-web.netlify.app`, và giáo viên MUST sửa được địa chỉ đó.

#### Scenario: Dựng bình thường
- **WHEN** dựng app mà không đặt `VITE_DEFAULT_RELAY_URL`, rồi mở mục Thi online hoặc Quét bằng điện thoại
- **THEN** ô địa chỉ máy chủ có sẵn `https://vietexam-web.netlify.app`

#### Scenario: Giáo viên đổi địa chỉ
- **WHEN** giáo viên sửa ô thành một địa chỉ `https://` khác rồi tạo phiên
- **THEN** yêu cầu tạo phiên gửi tới địa chỉ vừa sửa, không gửi tới địa chỉ mặc định

#### Scenario: Đặt địa chỉ khác lúc build
- **WHEN** dựng app với `VITE_DEFAULT_RELAY_URL=https://relay.example.test`
- **THEN** ô địa chỉ có sẵn `https://relay.example.test`

#### Scenario: Đặt rỗng lúc build
- **WHEN** dựng app với `VITE_DEFAULT_RELAY_URL` được đặt là chuỗi rỗng
- **THEN** ô địa chỉ để trống

#### Scenario: Web trên trình duyệt
- **WHEN** mở bản web ở một địa chỉ `https://`
- **THEN** ô địa chỉ là chính địa chỉ đó, dù bản build có đặt `VITE_DEFAULT_RELAY_URL`

#### Scenario: Chỉ mở app
- **WHEN** mở app và chưa tạo hay kết nối phiên nào
- **THEN** app không gọi tới địa chỉ mặc định

#### Scenario: Máy chủ không trả lời
- **WHEN** tạo phiên mà địa chỉ mặc định không kết nối được
- **THEN** app báo lỗi kết nối, ô địa chỉ vẫn sửa được và kho câu hỏi không bị ảnh hưởng
