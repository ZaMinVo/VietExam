## ADDED Requirements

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
- **WHEN** đường dẫn chứa `%2e%2e%2f` ra ngoài gốc
- **THEN** 404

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
