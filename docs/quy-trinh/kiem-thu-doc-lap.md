# Kiểm thử độc lập

- Người viết test theo Scenario khác người viết mã. Người viết mã không sửa test đó; thấy test sai thì báo người viết test.
- Test viết từ đặc tả và hành vi người dùng thấy, không chép lại cách cài đặt.
- Sửa lỗi phải có test đỏ trước khi sửa và xanh sau khi sửa.
- Không xóa, bỏ qua hay nới assertion để CI đạt.
- Người kiểm chạy trên bản cài sạch (`npm ci --ignore-scripts`), ghi lệnh, mã thoát và dòng tổng kết; nói rõ phần chưa kiểm.
- Thay đổi đụng dữ liệu người dùng, quyền hoặc bảo mật cần thêm một lượt kiểm riêng về mất dữ liệu và lộ dữ liệu.
- Dữ liệu kiểm thử là dữ liệu giả. Không dùng tên, số báo danh, ảnh phiếu của học sinh thật.
