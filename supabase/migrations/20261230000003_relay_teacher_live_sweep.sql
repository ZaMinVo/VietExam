-- Task 3.3: thao tác giáo viên, đếm trực tiếp, dọn theo lịch (design D5, D6). Cùng hợp đồng jsonb
-- như migration trước. Mỗi hàm giáo viên tự kiểm lại mã giáo viên, không dựa vào relay.admit.
set role relay_owner;

create function relay.list_attempts(p_session text, p_token_hash text, p_after bigint) returns jsonb
  language plpgsql security definer set search_path = ''
  as $$
declare
  c record;
  items jsonb;
  cursor_rev bigint;
begin
  c := relay.teacher_session(p_session, p_token_hash);
  if c.error is not null then return c.error; end if;
  select coalesce(jsonb_agg(jsonb_build_object('attempt_id', a.attempt_id, 'seq', a.seq, 'submitted', a.submitted,
           'ciphertext', a.ciphertext, 'rev', a.rev) order by a.rev), '[]'), max(a.rev)
    into items, cursor_rev
    from relay.attempts a where a.session_id = p_session and a.rev > coalesce(p_after, 0);
  return jsonb_build_object('items', items, 'cursor', coalesce(cursor_rev, p_after, 0)::text);
end $$;

-- p_acked: [{"attempt_id": uuid, "seq": số}], Edge Function đã kiểm dạng.
create function relay.ack_attempts(p_session text, p_token_hash text, p_acked jsonb) returns jsonb
  language plpgsql security definer set search_path = ''
  as $$
declare
  c record;
  n bigint;
begin
  c := relay.teacher_session(p_session, p_token_hash);
  if c.error is not null then return c.error; end if;
  delete from relay.attempts a
   where a.session_id = p_session and a.submitted
     and exists (select 1 from jsonb_to_recordset(p_acked) as e(attempt_id text, seq bigint)
                  where e.attempt_id = a.attempt_id and a.seq <= e.seq);
  get diagnostics n = row_count;
  return jsonb_build_object('deleted', n);
end $$;

create function relay.set_reveal(p_session text, p_token_hash text, p_reveal text) returns jsonb
  language plpgsql security definer set search_path = ''
  as $$
declare
  c record;
  added bigint;
  used bigint;
begin
  c := relay.teacher_session(p_session, p_token_hash);
  if c.error is not null then return c.error; end if;
  if not relay.is_ciphertext(p_reveal) then return relay.failed('invalid_request'); end if;
  added := octet_length(p_reveal) - coalesce(octet_length((c.session).reveal), 0);
  if added > 0 then
    select u.bytes into used from relay.usage u for update;
    if used + added > (select l.stored_bytes from relay.limits l) then return relay.failed('storage_full'); end if;
  end if;
  update relay.sessions s set reveal = p_reveal where s.id = p_session;
  return '{}'::jsonb;
end $$;

create function relay.close_session(p_session text, p_token_hash text) returns jsonb
  language plpgsql security definer set search_path = ''
  as $$
declare
  c record;
begin
  c := relay.teacher_session(p_session, p_token_hash);
  if c.error is not null then return c.error; end if;
  update relay.sessions s set closed = true where s.id = p_session;
  return '{"status":"closed"}'::jsonb;
end $$;

create function relay.delete_session(p_session text, p_token_hash text) returns jsonb
  language plpgsql security definer set search_path = ''
  as $$
declare
  c record;
begin
  c := relay.teacher_session(p_session, p_token_hash);
  if c.error is not null then return c.error; end if;
  delete from relay.sessions s where s.id = p_session;
  return '{}'::jsonb;
end $$;

-- Gọi khi mở luồng và ở mỗi lần hỏi (2 s): giữ chỗ 30 giây và trả số đếm. `rev` đổi là có thay đổi.
-- not_found: phiên bị xóa hoặc hết hạn, đóng luồng êm. rate_limited: đã đủ 5 luồng.
create function relay.live(p_session text, p_token_hash text, p_stream uuid) returns jsonb
  language plpgsql security definer set search_path = ''
  as $$
declare
  s relay.sessions;
  c record;
  t timestamptz := relay.clock();
begin
  select * into s from relay.sessions x where x.id = p_session and x.expires_at > t;
  if s.id is null then return relay.failed('not_found'); end if;
  if p_token_hash is distinct from s.teacher_hash then return relay.failed('unauthorized'); end if;

  update relay.live_leases x set expires_at = t + interval '30 seconds'
   where x.session_id = p_session and x.stream_id = p_stream and x.expires_at > t;
  if not found then
    -- Chỗ mới: khóa dòng phiên để hai luồng không cùng lấy chỗ cuối.
    c := relay.teacher_session(p_session, p_token_hash);
    if c.error is not null then return c.error; end if;
    s := c.session;
    if (select count(*) from relay.live_leases x
         where x.session_id = p_session and x.stream_id <> p_stream and x.expires_at > t)
       >= (select l.live_streams_per_session from relay.limits l) then
      return relay.failed('rate_limited');
    end if;
    insert into relay.live_leases (session_id, stream_id, expires_at) values (p_session, p_stream, t + interval '30 seconds')
    on conflict (session_id, stream_id) do update set expires_at = excluded.expires_at;
  end if;

  return (select jsonb_build_object('rev', s.rev, 'joined', count(*), 'submitted', count(*) filter (where x.submitted))
            from relay.seen x where x.session_id = p_session);
end $$;

create function relay.end_live(p_session text, p_stream uuid) returns jsonb
  language plpgsql security definer set search_path = ''
  as $$
begin
  delete from relay.live_leases x where x.session_id = p_session and x.stream_id = p_stream;
  return '{}'::jsonb;
end $$;

-- SKIP LOCKED: không chờ dòng đang được dùng (tránh khóa chéo với nộp bài và tạo phiên); lần sau dọn tiếp.
create function relay.sweep() returns void
  language plpgsql security definer set search_path = ''
  as $$
declare
  t timestamptz := relay.clock();
begin
  delete from relay.sessions s where s.id in
    (select x.id from relay.sessions x where x.expires_at <= t for update skip locked);
  delete from relay.rate_windows w where w.key in
    (select x.key from relay.rate_windows x where x.until <= t for update skip locked);
  delete from relay.live_leases v where (v.session_id, v.stream_id) in
    (select x.session_id, x.stream_id from relay.live_leases x where x.expires_at <= t for update skip locked);
end $$;

grant execute on function relay.list_attempts(text, text, bigint) to relay_fn;
grant execute on function relay.ack_attempts(text, text, jsonb) to relay_fn;
grant execute on function relay.set_reveal(text, text, text) to relay_fn;
grant execute on function relay.close_session(text, text) to relay_fn;
grant execute on function relay.delete_session(text, text) to relay_fn;
grant execute on function relay.live(text, text, uuid) to relay_fn;
grant execute on function relay.end_live(text, uuid) to relay_fn;

reset role;

-- Mỗi phút: dọn dữ liệu hết hạn và nhật ký của chính việc này (cron thuộc postgres, không phải relay_owner).
select cron.schedule('relay-sweep', '* * * * *', $job$
  select relay.sweep();
  delete from cron.job_run_details d
   where d.jobid = (select j.jobid from cron.job j where j.jobname = 'relay-sweep')
     and d.end_time < now() - interval '1 hour';
$job$);
