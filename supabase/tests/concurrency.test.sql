-- Task 3.4: ghi đồng thời (design D3). CHỈ chạy với Supabase tại máy: nối hai kết nối thật bằng dblink
-- (mật khẩu mặc định của bản tại máy), có commit thật và XÓA dữ liệu relay, hạn mức về mặc định khi xong.
-- Không chạy trong một giao dịch: hai kết nối kia phải thấy dữ liệu.
create extension if not exists pgtap with schema extensions;
create extension if not exists dblink with schema extensions;
set search_path = extensions, public;

do $$ begin
  if exists (select 1 from relay.sessions where id !~ '^(CONC|PERM|SMOKE)') then
    raise exception 'relay.sessions có dữ liệu không phải của test: dừng để không xóa nhầm';
  end if;
end $$;
grant relay_fn to postgres;

select format('host=%s port=%s dbname=%s user=postgres password=postgres',
  coalesce(host(inet_server_addr()), '127.0.0.1'), current_setting('port'), current_database()) as dsn \gset
select dblink_connect('a', :'dsn');
select dblink_connect('b', :'dsn');

-- a chạy p_first và GIỮ giao dịch; b gửi p_second. waited = b phải chờ khóa của a.
create function pg_temp.race(p_first text, p_second text, out first text, out second text, out waited boolean)
  language plpgsql as $$
declare
  bpid int;
begin
  select x into bpid from extensions.dblink('b', 'select pg_backend_pid()') t(x int);
  perform extensions.dblink_exec('a', 'begin');
  select x into first from extensions.dblink('a', p_first) t(x text);
  perform extensions.dblink_send_query('b', p_second);
  waited := false;
  for i in 1..300 loop
    perform pg_stat_clear_snapshot();
    if exists (select 1 from pg_stat_activity s where s.pid = bpid and s.wait_event_type = 'Lock') then
      waited := true;
      exit;
    end if;
    exit when extensions.dblink_is_busy('b') = 0;
    perform pg_sleep(0.01);
  end loop;
  perform extensions.dblink_exec('a', 'commit');
  select x into second from extensions.dblink_get_result('b') t(x text);
  perform * from extensions.dblink_get_result('b') t(x text);
end $$;

-- Trạng thái sạch: một phiên quiz CONCA (đề 8 byte), hạn mức mặc định.
create function pg_temp.reset() returns void language plpgsql as $$
begin
  delete from relay.sessions;
  delete from relay.rate_windows;
  delete from relay.limits;
  insert into relay.limits default values;
  insert into relay.sessions (id, teacher_hash, exam, ends_at, expires_at)
  values ('CONCAaaaaaaaaaaaaaaaaa', repeat('a', 64), 'ZXhhbQ==', now() + interval '1 hour', now() + interval '2 hours');
end $$;
create function pg_temp.put(p_session text, p_attempt int, p_seq int, p_body text default 'YWJj') returns text language sql as $$
  select format('select relay.put_attempt(%L, %L, %s, true, %L)::text',
    p_session || repeat('a', 22 - length(p_session)), '00000000-0000-4000-8000-' || lpad(p_attempt::text, 12, '0'), p_seq, p_body)
$$;
create function pg_temp.teacher(p_fn text, p_extra text default '') returns text language sql as $$
  select format('select relay.%s(%L, %L%s)::text', p_fn, 'CONCAaaaaaaaaaaaaaaaaa', repeat('a', 64), p_extra)
$$;
create function pg_temp.create_s(p_id text) returns text language sql as $$
  select format('select relay.create_session(%L, %L, %L, now() + interval ''1 hour'', ''quiz'')::text',
    p_id || repeat('a', 22 - length(p_id)), repeat('a', 64), 'ZXhhbQ==')
$$;
create function pg_temp.usage_ok() returns boolean language sql as $$
  select u.bytes = coalesce((select sum(octet_length(exam) + coalesce(octet_length(reveal), 0)) from relay.sessions), 0)
                 + coalesce((select sum(octet_length(ciphertext)) from relay.attempts), 0)
     and u.sessions = (select count(*) from relay.sessions)
    from relay.usage u
$$;

select dblink_exec('a', 'set role relay_fn');
select dblink_exec('b', 'set role relay_fn');
select plan(43);

-- 1-2. Cùng lượt, hai thứ tự đến: giữ seq lớn nhất.
select pg_temp.reset();
select * into temp r from pg_temp.race(pg_temp.put('CONCA', 1, 5), pg_temp.put('CONCA', 1, 6));
select ok(waited, 'seq 5 rồi 6: lượt sau phải chờ') from r;
select is((select row(a.seq, s.seq)::text from relay.attempts a join relay.seen s using (session_id, attempt_id)), '(6,6)', 'seq 5 rồi 6: lưu 6');
drop table r;
select pg_temp.reset();
select * into temp r from pg_temp.race(pg_temp.put('CONCA', 1, 6, 'bmV3'), pg_temp.put('CONCA', 1, 5, 'b2xk'));
select is(second::jsonb, '{"stored_seq":6}'::jsonb, 'seq 6 rồi 5: lượt cũ nhận stored_seq 6') from r;
select is((select row(seq, ciphertext)::text from relay.attempts), '(6,bmV3)', 'seq 6 rồi 5: bản mã mới còn nguyên');
drop table r;

-- 3. Gửi trùng đồng thời: một bài, tính byte một lần.
select pg_temp.reset();
select * into temp r from pg_temp.race(pg_temp.put('CONCA', 1, 1), pg_temp.put('CONCA', 1, 1));
select is((select count(*)::int from relay.attempts), 1, 'gửi trùng: một bài');
select ok(pg_temp.usage_ok(), 'gửi trùng: tổng byte đúng');
drop table r;

-- 4. rev theo đúng thứ tự commit, con trỏ kéo bài không bỏ sót.
select pg_temp.reset();
select * into temp r from pg_temp.race(pg_temp.put('CONCA', 1, 1), pg_temp.put('CONCA', 2, 1));
select ok(waited, 'hai lượt cùng phiên được xét lần lượt') from r;
select is((select string_agg(rev::text, ',' order by attempt_id) from relay.attempts), '1,2', 'rev theo thứ tự commit');
drop table r;

-- 5. Chỗ lượt cuối của phiên.
select pg_temp.reset();
update relay.limits set attempts_per_session = 1;
select * into temp r from pg_temp.race(pg_temp.put('CONCA', 1, 1), pg_temp.put('CONCA', 2, 1));
select is(second::jsonb, '{"error":"rate_limited"}'::jsonb, 'chỗ lượt cuối: lượt sau rate_limited') from r;
select is((select count(*)::int from relay.seen), 1, 'chỗ lượt cuối: chỉ một lượt');
drop table r;

-- 6. Byte cuối, hai PHIÊN khác nhau (khóa dòng usage).
select pg_temp.reset();
insert into relay.sessions (id, teacher_hash, exam, ends_at, expires_at)
  values ('CONCBaaaaaaaaaaaaaaaaa', repeat('a', 64), 'ZXhhbQ==', now() + interval '1 hour', now() + interval '2 hours');
update relay.limits set stored_bytes = 20;
select * into temp r from pg_temp.race(pg_temp.put('CONCA', 1, 1), pg_temp.put('CONCB', 2, 1));
select ok(waited, 'byte cuối: phiên kia phải chờ') from r;
select is(second::jsonb, '{"error":"storage_full"}'::jsonb, 'byte cuối: phiên kia storage_full') from r;
select is((select bytes from relay.usage), 20::bigint, 'byte cuối: không vượt hạn');
drop table r;

-- 7. Chỗ phiên cuối.
select pg_temp.reset();
update relay.limits set sessions = 2;
select * into temp r from pg_temp.race(pg_temp.create_s('CONCB'), pg_temp.create_s('CONCC'));
select ok(waited, 'chỗ phiên cuối: lần tạo sau phải chờ') from r;
select is(second::jsonb, '{"error":"relay_full"}'::jsonb, 'chỗ phiên cuối: relay_full') from r;
select is((select count(*)::int from relay.sessions), 2, 'chỗ phiên cuối: không vượt');
drop table r;

-- 8. Tạo phiên và nộp bài giành byte cuối (đề 8 + đề 8 = 16, không còn chỗ cho bài 4 byte).
select pg_temp.reset();
update relay.limits set stored_bytes = 16;
select * into temp r from pg_temp.race(pg_temp.create_s('CONCB'), pg_temp.put('CONCA', 1, 1));
select is(second::jsonb, '{"error":"storage_full"}'::jsonb, 'tạo phiên lấy byte cuối: bài nộp storage_full') from r;
select ok(pg_temp.usage_ok() and (select bytes = 16 from relay.usage), 'tạo + nộp: không vượt hạn');
drop table r;

-- 9. Đóng rồi nộp; nộp rồi đóng.
select pg_temp.reset();
select * into temp r from pg_temp.race(pg_temp.teacher('close_session'), pg_temp.put('CONCA', 1, 1));
select ok(waited, 'đóng trước: bài nộp phải chờ') from r;
select is(second::jsonb, '{"error":"session_closed"}'::jsonb, 'đóng trước: session_closed') from r;
select is((select count(*)::int from relay.attempts), 0, 'đóng trước: không lọt bài');
drop table r;
select pg_temp.reset();
select * into temp r from pg_temp.race(pg_temp.put('CONCA', 1, 1), pg_temp.teacher('close_session'));
select is(second::jsonb, '{"status":"closed"}'::jsonb, 'nộp trước: đóng thành công') from r;
select is((select count(*)::int from relay.attempts), 1, 'nộp trước: bài được giữ');
drop table r;

-- 10. Xóa phiên trong lúc nộp, cả hai thứ tự.
select pg_temp.reset();
select * into temp r from pg_temp.race(pg_temp.teacher('delete_session'), pg_temp.put('CONCA', 1, 1));
select is(second::jsonb, '{"error":"not_found"}'::jsonb, 'xóa trước: not_found') from r;
select ok(pg_temp.usage_ok() and (select bytes = 0 from relay.usage), 'xóa trước: không còn byte');
drop table r;
select pg_temp.reset();
select * into temp r from pg_temp.race(pg_temp.put('CONCA', 1, 1), pg_temp.teacher('delete_session'));
select ok(waited, 'nộp trước: xóa phải chờ') from r;
select ok((select count(*) = 0 from relay.attempts) and (select count(*) = 0 from relay.seen) and pg_temp.usage_ok(), 'nộp rồi xóa: sạch, không lệch byte');
drop table r;

-- 11. ack và bản mới hơn đến cùng lúc: bản mới không bị xóa mất.
select pg_temp.reset();
select relay.put_attempt('CONCAaaaaaaaaaaaaaaaaa', '00000000-0000-4000-8000-000000000001', 1, true, 'b2xk');
\set ack '''[{"attempt_id":"00000000-0000-4000-8000-000000000001","seq":1}]'''
select * into temp r from pg_temp.race(pg_temp.teacher('ack_attempts', format(', %L', :ack)), pg_temp.put('CONCA', 1, 2, 'bmV3'));
select ok(waited, 'ack trước: bản mới phải chờ') from r;
select is((select row(seq, ciphertext)::text from relay.attempts), '(2,bmV3)', 'ack trước: bản mới còn');
drop table r;
select pg_temp.reset();
select relay.put_attempt('CONCAaaaaaaaaaaaaaaaaa', '00000000-0000-4000-8000-000000000001', 1, true, 'b2xk');
select * into temp r from pg_temp.race(pg_temp.put('CONCA', 1, 2, 'bmV3'), pg_temp.teacher('ack_attempts', format(', %L', :ack)));
select is(second::jsonb, '{"deleted":0}'::jsonb, 'bản mới trước: ack cũ không xóa') from r;
select ok(pg_temp.usage_ok(), 'ack: tổng byte đúng');
drop table r;

-- 12. Công bố đáp án và nộp bài giành byte cuối.
select pg_temp.reset();
update relay.limits set stored_bytes = 12;
select * into temp r from pg_temp.race(pg_temp.teacher('set_reveal', ', ''YWJj'''), pg_temp.put('CONCA', 1, 1));
select is(second::jsonb, '{"error":"storage_full"}'::jsonb, 'đáp án lấy byte cuối: bài storage_full') from r;
select ok(pg_temp.usage_ok(), 'đáp án + nộp: tổng byte đúng');
drop table r;

-- 12b. Đáp án và bài của PHIÊN KHÁC giành byte cuối (khóa dòng usage trong set_reveal).
select pg_temp.reset();
insert into relay.sessions (id, teacher_hash, exam, ends_at, expires_at)
  values ('CONCBaaaaaaaaaaaaaaaaa', repeat('a', 64), 'ZXhhbQ==', now() + interval '1 hour', now() + interval '2 hours');
update relay.limits set stored_bytes = 20;
select * into temp r from pg_temp.race(pg_temp.put('CONCB', 1, 1), pg_temp.teacher('set_reveal', ', ''YWJj'''));
select is(second::jsonb, '{"error":"storage_full"}'::jsonb, 'phiên kia lấy byte cuối: đáp án storage_full') from r;
select ok(pg_temp.usage_ok() and (select bytes = 20 from relay.usage), 'đáp án khác phiên: không vượt hạn');
drop table r;

-- 13. Bộ đếm tốc độ không mất lượt khi đến cùng lúc.
select pg_temp.reset();
update relay.limits set per_attempt_per_minute = 1;
\set admit '''select relay.admit(''''PUT'''', true, ''''CONCAaaaaaaaaaaaaaaaaa'''', ''''attempts'''', ''''00000000-0000-4000-8000-000000000001'''', null, ''''ip1'''')::text'''
select * into temp r from pg_temp.race(:admit, :admit);
select ok(waited, 'bộ đếm: lượt sau phải chờ') from r;
select is(second::jsonb, '{"error":"rate_limited"}'::jsonb, 'bộ đếm: lượt thứ hai quá hạn 1') from r;
drop table r;

-- 14. Chỗ SSE cuối.
select pg_temp.reset();
update relay.limits set live_streams_per_session = 1;
select * into temp r from pg_temp.race(pg_temp.teacher('live', ', gen_random_uuid()'), pg_temp.teacher('live', ', gen_random_uuid()'));
select is(second::jsonb, '{"error":"rate_limited"}'::jsonb, 'chỗ SSE cuối: luồng sau rate_limited') from r;
select is((select count(*)::int from relay.live_leases), 1, 'chỗ SSE cuối: một chỗ');
drop table r;

-- 15. Dọn không chờ phiên đang bị khóa, lần sau dọn tiếp; tạo phiên không bị chặn.
select pg_temp.reset();
update relay.sessions set expires_at = now() - interval '1 second';
select dblink_exec('a', 'reset role');
select dblink_exec('b', 'reset role');
select * into temp r from pg_temp.race('select id from relay.sessions for update', 'select relay.sweep()::text');
select ok(not waited, 'sweep bỏ qua dòng đang khóa, không chờ') from r;
drop table r;
select * into temp r from pg_temp.race('select id from relay.sessions for update', pg_temp.create_s('CONCB'));
select ok(not waited and second::jsonb ? 'expires_at', 'tạo phiên không chờ phiên hết hạn đang khóa') from r;
select relay.sweep();
select is((select string_agg(left(id, 5), ',') from relay.sessions), 'CONCB', 'lần dọn sau xóa phiên hết hạn');
select ok(pg_temp.usage_ok(), 'sau dọn: tổng byte đúng');
drop table r;

select * from finish();
select dblink_disconnect('a');
select dblink_disconnect('b');
delete from relay.sessions;
delete from relay.rate_windows;
delete from relay.limits;
insert into relay.limits default values;
revoke relay_fn from postgres;
drop extension dblink;
