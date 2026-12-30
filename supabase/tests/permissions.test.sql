-- Task 3.4: quyền SQL (spec online-relay, design D2). Mọi thay đổi được hoàn tác ở cuối.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = extensions, public;
select no_plan();

grant relay_fn to postgres;
grant usage on schema extensions to anon, authenticated, service_role, relay_fn;

create temp table tbls as
  select c.oid, format('relay.%I', c.relname) as name,
         (select quote_ident(attname) from pg_attribute where attrelid = c.oid and attnum = 1) as col
    from pg_class c where c.relnamespace = 'relay'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f');
-- Lời gọi mọi hàm với NULL: bị từ chối quyền trước khi hàm chạy.
create temp table calls as
  select p.proname::text as fn,
         case when p.proname = 'admit' then
           $q$select relay.admit('PUT', true, 'PERMaaaaaaaaaaaaaaaaaa', 'attempts', '00000000-0000-4000-8000-000000000001', null, 'perm-ip')$q$
         else format('select relay.%I(%s)', p.proname,
           coalesce((select string_agg('null::' || format_type(a.t, null), ', ' order by a.n)
                       from unnest(p.proargtypes::oid[]) with ordinality a(t, n)), '')) end as sql
    from pg_proc p where p.pronamespace = 'relay'::regnamespace and p.prorettype <> 'trigger'::regtype;
create temp table api_functions as
  select unnest(array['admit','create_session','put_attempt','read_session','list_attempts','ack_attempts',
                      'set_reveal','close_session','delete_session','live','end_live']) as fn;
grant select on tbls, calls, api_functions to anon, authenticated, service_role, relay_fn;

select is((select count(*)::int from tbls), 7, 'đúng 7 bảng, không view ngoài danh sách');

-- Danh mục quyền: cả quyền theo cột và quyền qua PUBLIC.
select is((select count(*)::int from tbls t, unnest(array['anon','authenticated','service_role','relay_fn']) r,
             unnest(array['select','insert','update','references']) p
            where has_any_column_privilege(r, t.oid, p)), 0, 'không vai trò gọi nào có quyền cột');
select is((select count(*)::int from pg_class c, aclexplode(c.relacl) a
            where c.relnamespace = 'relay'::regnamespace and a.grantee = 0), 0, 'PUBLIC không có quyền bảng');
select is((select count(*)::int from pg_namespace n, aclexplode(n.nspacl) a
            where n.nspname = 'relay' and a.grantee = 0), 0, 'PUBLIC không có quyền schema');
select ok(not has_schema_privilege('relay_fn', 'relay', 'create'), 'relay_fn không CREATE trong relay');
select ok(not has_schema_privilege('relay_fn', 'public', 'create'), 'relay_fn không CREATE trong public');
select ok(not has_database_privilege('relay_fn', current_database(), 'create'), 'relay_fn không CREATE schema');
select ok(not has_schema_privilege('relay_fn', 'cron', 'usage'), 'relay_fn không đụng được lịch dọn');
select ok((select not (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication)
             from pg_roles where rolname = 'relay_fn'), 'relay_fn không có thuộc tính quản trị');
select is((select count(*)::int from pg_auth_members m
            where m.member = (select oid from pg_roles where rolname = 'relay_fn')), 0, 'relay_fn không là thành viên vai trò nào');

-- Thử thật: trình duyệt (anon, authenticated) và service_role bị từ chối mọi bảng, mọi thao tác, mọi hàm.
set local role anon;
select throws_ok(format(q, t.name, t.col), '42501', null, 'anon: ' || format(q, t.name, t.col))
  from tbls t, unnest(array['select * from %1$s', 'insert into %1$s default values',
                            'update %1$s set %2$s = %2$s', 'delete from %1$s', 'truncate %1$s']) q;
select throws_ok(c.sql, '42501', null, 'anon gọi ' || c.fn) from calls c;
reset role;
set local role authenticated;
select throws_ok(format(q, t.name, t.col), '42501', null, 'authenticated: ' || format(q, t.name, t.col))
  from tbls t, unnest(array['select * from %1$s', 'insert into %1$s default values',
                            'update %1$s set %2$s = %2$s', 'delete from %1$s', 'truncate %1$s']) q;
select throws_ok(c.sql, '42501', null, 'authenticated gọi ' || c.fn) from calls c;
reset role;
set local role service_role;
select throws_ok(format(q, t.name, t.col), '42501', null, 'service_role: ' || format(q, t.name, t.col))
  from tbls t, unnest(array['select * from %1$s', 'insert into %1$s default values',
                            'update %1$s set %2$s = %2$s', 'delete from %1$s', 'truncate %1$s']) q;
select throws_ok(c.sql, '42501', null, 'service_role gọi ' || c.fn) from calls c;
reset role;
set local role relay_fn;
select throws_ok(format(q, t.name, t.col), '42501', null, 'relay_fn: ' || format(q, t.name, t.col))
  from tbls t, unnest(array['select * from %1$s', 'insert into %1$s default values',
                            'update %1$s set %2$s = %2$s', 'delete from %1$s', 'truncate %1$s']) q;
select throws_ok(c.sql, '42501', null, 'relay_fn không gọi được hàm nội bộ ' || c.fn)
  from calls c where c.fn not in (select fn from api_functions);
select lives_ok(c.sql, 'relay_fn gọi được ' || c.fn) from calls c where c.fn in (select fn from api_functions);
reset role;

-- Mã giáo viên sai hoặc thiếu: mọi thao tác giáo viên bị từ chối và không đổi gì.
delete from relay.sessions;
delete from relay.rate_windows;
set local role relay_fn;
select ok(relay.create_session('PERMaaaaaaaaaaaaaaaaaa', repeat('a', 64), 'ZXhhbQ==', clock_timestamp() + interval '1 hour', 'quiz') ? 'expires_at', 'tạo phiên thử');
select is(relay.put_attempt('PERMaaaaaaaaaaaaaaaaaa', '00000000-0000-4000-8000-000000000001', 1, true, 'YWJj'), '{"stored_seq":1}'::jsonb, 'nộp bài thử');
select is(r, '{"error":"unauthorized"}'::jsonb, op || ' với mã ' || coalesce(left(tok, 1), 'NULL'))
  from (values (repeat('b', 64)), (''), (null)) v(tok),
  lateral (values
    ('list_attempts', relay.list_attempts('PERMaaaaaaaaaaaaaaaaaa', tok, 0)),
    ('ack_attempts', relay.ack_attempts('PERMaaaaaaaaaaaaaaaaaa', tok, '[{"attempt_id":"00000000-0000-4000-8000-000000000001","seq":9}]')),
    ('set_reveal', relay.set_reveal('PERMaaaaaaaaaaaaaaaaaa', tok, 'YWJj')),
    ('close_session', relay.close_session('PERMaaaaaaaaaaaaaaaaaa', tok)),
    ('delete_session', relay.delete_session('PERMaaaaaaaaaaaaaaaaaa', tok)),
    ('live', relay.live('PERMaaaaaaaaaaaaaaaaaa', tok, gen_random_uuid()))) o(op, r);
reset role;
select is((select row(closed, reveal is null)::text from relay.sessions where id = 'PERMaaaaaaaaaaaaaaaaaa'), '(f,t)', 'phiên không bị đóng, không có đáp án');
select is((select count(*)::int from relay.attempts), 1, 'bài còn nguyên');
select is((select count(*)::int from relay.live_leases), 0, 'không giữ chỗ SSE');

select * from finish();
rollback;
