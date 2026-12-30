-- Kiểm khói hành vi các hàm qua vai trò relay_fn. Hoàn tác ở cuối.
begin;
create extension if not exists pgtap with schema extensions;
grant relay_fn to postgres;
grant usage on schema extensions to relay_fn;
set local search_path = extensions, public;
delete from relay.sessions;
delete from relay.rate_windows;
update relay.limits set per_attempt_per_minute = 2, sessions_per_ip_per_hour = 2, sessions = 1;
set local role relay_fn;
select no_plan();

-- Tạo phiên
select is(relay.admit('POST', true, null, null, null, null, 'ip1'), '{"route":"create"}'::jsonb, 'admit tạo');
select is(relay.create_session('FLOWaaaaaaaaaaaaaaaaaa', repeat('a', 64), 'ZXhhbQ==', clock_timestamp() + interval '25 hours', 'quiz'), '{"error":"invalid_request"}'::jsonb, 'ends_at quá 24 giờ');
select is(relay.create_session('FLOWaaaaaaaaaaaaaaaaaa', repeat('a', 64), 'khong phai', clock_timestamp() + interval '1 hour', 'quiz'), '{"error":"invalid_request"}'::jsonb, 'không phải bản mã');
select matches(relay.create_session('FLOWaaaaaaaaaaaaaaaaaa', repeat('a', 64), 'ZXhhbQ==', clock_timestamp() + interval '1 hour', 'quiz') ->> 'expires_at', '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$', 'expires_at dạng ISO');
select is(relay.create_session('FLOWbbbbbbbbbbbbbbbbbb', repeat('a', 64), 'ZXhhbQ==', clock_timestamp() + interval '1 hour', 'quiz'), '{"error":"relay_full"}'::jsonb, 'đủ số phiên');
select is(relay.admit('POST', true, null, null, null, null, 'ip1'), '{"route":"create"}'::jsonb, 'lần tạo 2');
select is(relay.admit('POST', true, null, null, null, null, 'ip1'), '{"error":"rate_limited"}'::jsonb, 'quá hạn tạo');

-- Thứ tự kiểm
select is(relay.admit('GET', true, 'NONEaaaaaaaaaaaaaaaaaa', null, null, null, 'ip2'), '{"error":"not_found"}'::jsonb, 'phiên không có');
select is(relay.admit('GET', false, null, null, null, null, 'ip2'), '{"error":"not_found"}'::jsonb, 'đường dẫn lạ');
select is(relay.admit('GET', true, 'FLOWaaaaaaaaaaaaaaaaaa', null, null, null, 'ip2'), '{"route":"read","kind":"quiz"}'::jsonb, 'học sinh đọc');
select is(relay.admit('GET', true, 'FLOWaaaaaaaaaaaaaaaaaa', 'attempts', null, repeat('b', 64), 'ip2'), '{"error":"unauthorized"}'::jsonb, 'sai mã');
select is(relay.admit('GET', true, 'FLOWaaaaaaaaaaaaaaaaaa', 'khac', null, null, 'ip2'), '{"error":"unauthorized"}'::jsonb, 'thao tác lạ, không mã: 401');
select is(relay.admit('GET', true, 'FLOWaaaaaaaaaaaaaaaaaa', 'khac', null, repeat('a', 64), 'ip2'), '{"error":"not_found"}'::jsonb, 'thao tác lạ, có mã: 404');
select is(relay.admit('DELETE', true, 'FLOWaaaaaaaaaaaaaaaaaa', null, null, repeat('a', 64), 'ip2') ->> 'route', 'delete', 'route delete');
select is(relay.admit('PUT', true, 'FLOWaaaaaaaaaaaaaaaaaa', 'attempts', '00000000-0000-4000-8000-000000000001', null, 'ip2') ->> 'route', 'put', 'nộp 1');
select is(relay.admit('PUT', true, 'FLOWaaaaaaaaaaaaaaaaaa', 'attempts', '00000000-0000-4000-8000-000000000001', null, 'ip3') ->> 'route', 'put', 'nộp 2');
select is(relay.admit('PUT', true, 'FLOWaaaaaaaaaaaaaaaaaa', 'attempts', '00000000-0000-4000-8000-000000000001', null, 'ip2'), '{"error":"rate_limited"}'::jsonb, 'quá hạn mỗi lượt');

-- Công bố, 5 luồng, đóng, xóa
select is(relay.set_reveal('FLOWaaaaaaaaaaaaaaaaaa', repeat('a', 64), 'ZGFwYW4='), '{}'::jsonb, 'công bố');
select is(relay.read_session('FLOWaaaaaaaaaaaaaaaaaa'), '{"status":"open","exam_ciphertext":"ZXhhbQ==","reveal_ciphertext":"ZGFwYW4="}'::jsonb, 'thân đọc phiên');
select is((select count(*)::int from generate_series(1, 5) i where relay.live('FLOWaaaaaaaaaaaaaaaaaa', repeat('a', 64), ('00000000-0000-4000-8000-00000000000' || i)::uuid) ? 'joined'), 5, '5 luồng');
select is(relay.live('FLOWaaaaaaaaaaaaaaaaaa', repeat('a', 64), '00000000-0000-4000-8000-000000000006'), '{"error":"rate_limited"}'::jsonb, 'luồng thứ 6');
select ok(relay.live('FLOWaaaaaaaaaaaaaaaaaa', repeat('a', 64), '00000000-0000-4000-8000-000000000001') ? 'joined', 'luồng cũ gia hạn được');
select is(relay.end_live('FLOWaaaaaaaaaaaaaaaaaa', '00000000-0000-4000-8000-000000000001'), '{}'::jsonb, 'trả chỗ');
select ok(relay.live('FLOWaaaaaaaaaaaaaaaaaa', repeat('a', 64), '00000000-0000-4000-8000-000000000006') ? 'joined', 'chỗ trống dùng lại');
select is(relay.close_session('FLOWaaaaaaaaaaaaaaaaaa', repeat('a', 64)), '{"status":"closed"}'::jsonb, 'đóng');
select is(relay.put_attempt('FLOWaaaaaaaaaaaaaaaaaa', '00000000-0000-4000-8000-000000000001', 1, true, 'YWJj'), '{"error":"session_closed"}'::jsonb, 'nộp sau khi đóng');
select is(relay.delete_session('FLOWaaaaaaaaaaaaaaaaaa', repeat('a', 64)), '{}'::jsonb, 'xóa');
select is(relay.live('FLOWaaaaaaaaaaaaaaaaaa', repeat('a', 64), '00000000-0000-4000-8000-000000000006'), '{"error":"not_found"}'::jsonb, 'luồng biết phiên đã xóa');
reset role;
select is((select row(bytes, sessions)::text from relay.usage), '(0,0)', 'bộ đếm về 0');
select * from finish();
rollback;
