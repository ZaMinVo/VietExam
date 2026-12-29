# Đặc tả trước khi viết mã

Đổi hành vi thì đi theo thứ tự:

1. Tạo change trong `openspec/changes/<động-từ-...>/`, nhánh đặt cùng tên.
2. Viết yêu cầu kèm Scenario: điều kiện, thao tác, kết quả người dùng thấy.
3. `OPENSPEC_TELEMETRY=0 npm run spec:validate`.
4. Chủ dự án duyệt đặc tả. Chưa duyệt thì chưa viết mã.
5. Viết test theo Scenario, rồi viết mã cho tới khi test đạt.
6. Mở PR; CI xanh và được review rồi mới merge.
7. Sau merge, archive change để đặc tả hiện hành ở `openspec/specs/` được cập nhật.

Lỗi nhỏ không đổi hành vi đã đặc tả: đặt `skip_specs: true` trong `.openspec.yaml`. Các miễn trừ khác ghi ở AGENTS.md.
