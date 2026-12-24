# Triển khai web + relay (mẫu)

Chưa triển khai lên máy chủ nào. Máy chủ, tên miền và mọi khoản phí cần ZaMin duyệt trước.

## Cần có

- Máy chủ Linux có Docker Engine và Compose v2, mở cổng 80 và 443.
- Tên miền (`RELAY_DOMAIN`, dùng chung cho web và relay) trỏ DNS về máy đó (Caddy tự xin chứng chỉ TLS; tên miền sẽ hiện trong log chứng chỉ công khai).
- Máy chủ build cả hai ảnh, nên cần tải được gói npm và ảnh nền lúc deploy.

Caddy phục vụ bản web và chuyển `/v1/*` vào relay, cùng một origin. Đặt `PUBLIC_WEB_URL=https://<RELAY_DOMAIN>`.
Muốn đặt web ở chỗ khác thì host đó phải tự gửi các header bên dưới.

## Header

Mọi phản hồi có `Content-Security-Policy` (kèm `frame-ancestors 'none'`), `Strict-Transport-Security`,
`X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(self), ...`.
Kiểm sau khi deploy: `curl -I https://<RELAY_DOMAIN>/`.

Bản build web không cho gọi `http://127.0.0.1` hay `http://localhost`. Chỉ e2e đặt `VIETEXAM_LOCAL_RELAY=1`.

## Chạy

```
cp deploy/.env.example deploy/.env   # điền 3 giá trị, rồi chmod 600
deploy/deploy.sh                     # dựng ảnh từ commit đang checkout
deploy/deploy.sh rollback            # quay lại bản ngay trước
```

Relay không có secret cấu hình sẵn: token giáo viên được sinh khi tạo phiên và chỉ lưu dạng băm.

## Rollback

- Bản mới không đạt healthcheck thì `deploy.sh` tự chạy lại bản trước và thoát với mã lỗi.
- Ảnh cũ nằm trên máy chủ. Đừng `docker image prune -a`, nếu không sẽ mất đường quay lại.
- Dữ liệu trong volume `relay-data` được giữ nguyên khi đổi bản. Nếu một bản sau này đổi cấu trúc bảng, phải xét riêng.
- `rollback` đổi cả ảnh relay và ảnh web (gồm `Caddyfile`), không đổi `compose.yaml`; muốn đổi tệp này thì checkout commit cũ rồi chạy `deploy.sh`.
- Lần nâng cấp đầu tiên từ bản chưa có ảnh web không có rollback hay tự khôi phục: `git checkout <commit cũ> && deploy/deploy.sh` (`deploy.sh` in sẵn lệnh này). Dữ liệu relay nằm trong volume nên được giữ.

## Log và dữ liệu

- Relay không ghi thân request, token hay URL. Caddy không bật access log và xóa trường `request` khỏi log lỗi.
- Không sao lưu `relay-data`: chỉ chứa bản mã tạm, xóa sau 24 giờ.
- Lên bản mới làm ngắt kết nối vài giây; đừng triển khai khi lớp đang làm bài.
