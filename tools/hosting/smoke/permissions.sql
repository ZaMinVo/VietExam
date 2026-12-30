-- Kiểm khói của bước cơ sở dữ liệu (không thay cho test quyền 3.4). Mọi thay đổi được hoàn tác ở cuối.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;
select no_plan();

select has_schema('relay');
select ok((select count(*) from pg_tables where schemaname = 'relay') = 7, '7 bảng');
select ok((select count(*) from pg_proc where pronamespace = to_regnamespace('relay')) > 10, 'có hàm');
select ok((select bool_and(relrowsecurity) from pg_class where relnamespace = to_regnamespace('relay') and relkind = 'r'), 'RLS bật trên mọi bảng');
select is((select count(*)::int from pg_policies where schemaname = 'relay'), 0, 'không có policy');

-- anon, authenticated, service_role: không schema, không bảng, không hàm.
select ok(not has_schema_privilege(r, 'relay', 'usage'), r || ': không USAGE') from unnest(array['anon','authenticated','service_role']) r;
select is((select count(*)::int from pg_tables t, unnest(array['anon','authenticated','service_role']) r, unnest(array['select','insert','update','delete','truncate','references','trigger']) p
  where t.schemaname = 'relay' and has_table_privilege(r, format('%I.%I', t.schemaname, t.tablename), p)), 0, 'vai trò công khai: không quyền bảng');
select is((select count(*)::int from pg_proc f, unnest(array['anon','authenticated','service_role']) r
  where f.pronamespace = to_regnamespace('relay') and has_function_privilege(r, f.oid, 'execute')), 0, 'vai trò công khai: không gọi được hàm nào');
select is((select count(*)::int from pg_proc f, aclexplode(coalesce(f.proacl, acldefault('f', f.proowner))) a
  where f.pronamespace = to_regnamespace('relay') and a.grantee = 0), 0, 'PUBLIC: không EXECUTE');

-- relay_fn: chỉ EXECUTE đúng danh sách, không đọc ghi bảng.
select is((select count(*)::int from pg_tables t, unnest(array['select','insert','update','delete','truncate','references','trigger']) p
  where t.schemaname = 'relay' and has_table_privilege('relay_fn', format('%I.%I', t.schemaname, t.tablename), p)), 0, 'relay_fn: không quyền bảng');
select set_eq($$ select proname::text from pg_proc where pronamespace = to_regnamespace('relay') and has_function_privilege('relay_fn', oid, 'execute') $$,
  array['admit','create_session','put_attempt','read_session','list_attempts','ack_attempts','set_reveal','close_session','delete_session','live','end_live'], 'relay_fn: đúng danh sách hàm');
select ok((select bool_and(prosecdef and pg_get_userbyid(proowner) = 'relay_owner' and proconfig @> array['search_path=""'])
  from pg_proc where pronamespace = to_regnamespace('relay') and has_function_privilege('relay_fn', oid, 'execute')), 'SECURITY DEFINER, chủ relay_owner, search_path rỗng');
select ok((select not rolcanlogin from pg_roles where rolname = 'relay_owner'), 'relay_owner không đăng nhập được');
select is((select count(*)::int from cron.job where jobname = 'relay-sweep' and schedule = '* * * * *' and active), 1, 'lịch dọn mỗi phút');

-- Thử thật bằng từng vai trò. postgres tại máy cần được cấp quyền SET ROLE (hoàn tác ở cuối).
grant relay_fn to postgres;
grant usage on schema extensions to anon, authenticated, relay_fn;
set local role anon;
select throws_ok('select 1 from relay.sessions', '42501', null, 'anon đọc bảng: bị từ chối');
select throws_ok($$ select relay.read_session('AAAAAAAAAAAAAAAAAAAAAA') $$, '42501', null, 'anon gọi hàm: bị từ chối');
reset role;
set local role authenticated;
select throws_ok('select 1 from relay.attempts', '42501', null, 'authenticated đọc bảng: bị từ chối');
select throws_ok($$ select relay.put_attempt('AAAAAAAAAAAAAAAAAAAAAA', '00000000-0000-4000-8000-000000000000', 1, false, 'YWJj') $$, '42501', null, 'authenticated gọi hàm: bị từ chối');
reset role;
set local role relay_fn;
select throws_ok('select 1 from relay.attempts', '42501', null, 'relay_fn SELECT attempts: bị từ chối');
select throws_ok('delete from relay.sessions', '42501', null, 'relay_fn DELETE sessions: bị từ chối');
select throws_ok('select relay.sweep()', '42501', null, 'relay_fn không gọi được sweep');
select is(relay.read_session('AAAAAAAAAAAAAAAAAAAAAA'), '{"error":"not_found"}'::jsonb, 'relay_fn gọi hàm được liệt kê');
reset role;

-- Một lượt thi ngắn, dung lượng, hết hạn.
delete from relay.sessions;
set local role relay_fn;
select ok(relay.create_session('SMOKEaaaaaaaaaaaaaaaaa', repeat('a', 64), 'ZXhhbQ==', relay_clock + interval '1 hour', 'quiz') ? 'expires_at', 'tạo phiên')
  from (select clock_timestamp() as relay_clock) c;
select is(relay.put_attempt('SMOKEaaaaaaaaaaaaaaaaa', '00000000-0000-4000-8000-000000000001', 2, true, 'YWJjZA=='), '{"stored_seq":2}'::jsonb, 'nộp seq 2');
select is(relay.put_attempt('SMOKEaaaaaaaaaaaaaaaaa', '00000000-0000-4000-8000-000000000001', 1, false, 'eHl6eHl6'), '{"stored_seq":2}'::jsonb, 'seq cũ không ghi đè');
select is(relay.live('SMOKEaaaaaaaaaaaaaaaaa', repeat('a', 64), gen_random_uuid()) - 'rev', '{"joined":1,"submitted":1}'::jsonb, 'đếm trực tiếp');
select is(relay.list_attempts('SMOKEaaaaaaaaaaaaaaaaa', repeat('b', 64), 0), '{"error":"unauthorized"}'::jsonb, 'sai băm mã giáo viên');
select is(relay.list_attempts('SMOKEaaaaaaaaaaaaaaaaa', repeat('a', 64), 0) -> 'items' -> 0 ->> 'seq', '2', 'giáo viên kéo bài');
reset role;
select is((select bytes from relay.usage), 16::bigint, 'tổng byte = đề 8 + bài 8');
update relay.limits set stored_bytes = 16;
select is(relay.put_attempt('SMOKEaaaaaaaaaaaaaaaaa', '00000000-0000-4000-8000-000000000001', 3, true, 'YWJjZGVmZ2g='), '{"error":"storage_full"}'::jsonb, 'vượt hạn byte');
select is((select seq from relay.attempts), 2::bigint, 'bản cũ còn nguyên');
set local role relay_fn;
select is(relay.ack_attempts('SMOKEaaaaaaaaaaaaaaaaa', repeat('a', 64), '[{"attempt_id":"00000000-0000-4000-8000-000000000001","seq":2}]'), '{"deleted":1}'::jsonb, 'ack');
reset role;
select is((select bytes from relay.usage), 8::bigint, 'ack giải phóng chỗ');

-- Dọn đúng phiên hết hạn (đúng expires_at cũng tính là hết hạn), giữ phiên còn hạn.
create or replace function relay.clock() returns timestamptz language sql volatile set search_path = '' as $$ select timestamptz '2030-01-01 00:00:00+00' $$;
delete from relay.sessions;
insert into relay.sessions (id, teacher_hash, exam, ends_at, expires_at, kind) values
  ('OLDaaaaaaaaaaaaaaaaaaa', repeat('a', 64), 'ZXhhbQ==', '2029-12-31 01:00+00', '2030-01-01 00:00+00', 'quiz'),
  ('NEWaaaaaaaaaaaaaaaaaaa', repeat('a', 64), 'ZXhhbQ==', '2030-01-01 00:30+00', '2030-01-01 00:00:00.001+00', 'quiz');
insert into relay.attempts values ('OLDaaaaaaaaaaaaaaaaaaa', '00000000-0000-4000-8000-000000000001', 1, true, 'YWJjZA==', 1);
insert into relay.seen values ('OLDaaaaaaaaaaaaaaaaaaa', '00000000-0000-4000-8000-000000000001', 1, true);
insert into relay.live_leases values ('OLDaaaaaaaaaaaaaaaaaaa', gen_random_uuid(), '2030-01-01 00:00:10+00');
delete from relay.rate_windows;
insert into relay.rate_windows values ('old', '2030-01-01 00:00+00', 1), ('new', '2030-01-01 00:00:01+00', 1);
select is(relay.read_session('OLDaaaaaaaaaaaaaaaaaaa'), '{"error":"not_found"}'::jsonb, 'đúng expires_at: 404 trước khi dọn');
select relay.sweep();
select results_eq('select id from relay.sessions', array['NEWaaaaaaaaaaaaaaaaaaa'], 'chỉ xóa phiên hết hạn');
select is((select (select count(*) from relay.attempts) + (select count(*) from relay.seen) + (select count(*) from relay.live_leases))::int, 0, 'xóa cả bài, seen, chỗ SSE');
select results_eq('select key from relay.rate_windows', array['new'], 'xóa cửa sổ tốc độ hết hạn');
select is((select row(bytes, sessions)::text from relay.usage), '(8,1)', 'bộ đếm dung lượng khớp sau khi dọn');

select * from finish();
rollback;
