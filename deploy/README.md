# Triển khai relay (mẫu)

Chưa triển khai lên máy chủ nào. Máy chủ, tên miền và mọi khoản phí cần ZaMin duyệt trước.

## Cần có

- Máy chủ Linux có Docker Engine và Compose v2, mở cổng 80 và 443.
- Tên miền của relay trỏ DNS về máy đó (Caddy tự xin chứng chỉ TLS; tên miền sẽ hiện trong log chứng chỉ công khai).
- Bản web chạy trên HTTPS: trình duyệt chỉ cho mã hóa trên HTTPS.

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
- `rollback` chỉ đổi ảnh relay, không đổi `compose.yaml` hay `Caddyfile`; muốn đổi hai tệp này thì checkout commit cũ rồi chạy `deploy.sh`.

## Log và dữ liệu

- Relay không ghi thân request, token hay URL. Caddy không bật access log và xóa trường `request` khỏi log lỗi.
- Không sao lưu `relay-data`: chỉ chứa bản mã tạm, xóa sau 24 giờ.
- Lên bản mới làm ngắt kết nối vài giây; đừng triển khai khi lớp đang làm bài.
