-- Task 3.2: kiểm quyền, giới hạn, tạo phiên, nộp bài (design D3, D4).
--
-- Hợp đồng với Edge Function: mọi hàm trả jsonb. Bị từ chối thì {"error": mã} với mã của `/v1`
-- (invalid_request, unauthorized, not_found, session_closed, rate_limited, relay_full, storage_full);
-- thành công thì đúng thân của `/v1`. Trả về thay vì ném lỗi để bộ đếm tốc độ vẫn được giữ.
-- Lỗi ném ra từ Postgres nghĩa là 500 `internal` và cả giao dịch được hoàn tác.
--
-- Edge Function làm phần SQL không thấy được: đọc thân có giới hạn byte (413), kiểm kiểu JSON,
-- sinh session_id và mã giáo viên, băm SHA-256, thêm join_url_base.
set role relay_owner;

create function relay.failed(code text) returns jsonb
  language sql immutable set search_path = ''
  as $$ select jsonb_build_object('error', code) $$;

create function relay.is_ciphertext(value text) returns boolean
  language sql immutable set search_path = ''
  as $$ select coalesce(length(value) % 4 = 0 and value ~ '^[A-Za-z0-9+/]+={0,2}$', false) $$;

-- Cửa sổ cố định bắt đầu ở lần gọi đầu. Trả false khi quá hạn.
create function relay.take(p_key text, p_limit integer, p_window interval) returns boolean
  language plpgsql set search_path = ''
  as $$
declare
  t timestamptz := relay.clock();
  n integer;
begin
  insert into relay.rate_windows as w (key, until, count) values (p_key, t + p_window, 1)
  on conflict (key) do update set
    until = case when w.until <= t then excluded.until else w.until end,
    count = case when w.until <= t then 1 else w.count + 1 end
  returning w.count into n;
  return n <= p_limit;
end $$;

-- Phiên còn hạn của giáo viên, khóa dòng. NULL error = được phép.
create function relay.teacher_session(p_session text, p_token_hash text, out session relay.sessions, out error jsonb)
  language plpgsql set search_path = ''
  as $$
begin
  select * into session from relay.sessions s where s.id = p_session for update;
  if session.id is null or session.expires_at <= relay.clock() then
    error := relay.failed('not_found');
  elsif p_token_hash is distinct from session.teacher_hash then
    error := relay.failed('unauthorized');
  end if;
end $$;

-- Bước 1 của mọi yêu cầu, gọi TRƯỚC khi đọc thân, cùng thứ tự kiểm như apps/relay.
--   p_method     phương thức HTTP
--   p_path_ok    đường dẫn có dạng /v1/sessions[/id[/action[/attempt]]]
--   p_id, p_action, p_attempt   các đoạn đường dẫn; NULL nếu không có, '' nếu rỗng
--   p_token_hash SHA-256 hex của Bearer ('' nếu header không phải Bearer); NULL nếu không có header
--   p_ip         HMAC của IP do cổng gửi
-- Trả {"route": create|put|read|delete|live|attempts|ack|reveal|close, "kind"?: quiz|scan}.
create function relay.admit(p_method text, p_path_ok boolean, p_id text, p_action text, p_attempt text, p_token_hash text, p_ip text)
  returns jsonb
  language plpgsql security definer set search_path = ''
  as $$
declare
  l relay.limits;
  s relay.sessions;
  t timestamptz := relay.clock();
  teacher boolean := false;
  route text;
begin
  select * into l from relay.limits;
  select * into s from relay.sessions x where x.id = p_id and x.expires_at > t;
  teacher := s.id is not null and p_token_hash is not distinct from s.teacher_hash;

  -- Hạn của giáo viên tách riêng: người khác cùng địa chỉ không làm cạn được.
  if teacher then
    if not relay.take('teacher ' || s.id, l.per_session_per_minute, '1 minute') then return relay.failed('rate_limited'); end if;
  elsif not relay.take('ip ' || p_ip, l.per_ip_per_minute, '1 minute') then
    return relay.failed('rate_limited');
  end if;
  if not p_path_ok then return relay.failed('not_found'); end if;

  if p_id is null then
    if p_method <> 'POST' then return relay.failed('not_found'); end if;
    if not relay.take('create ' || p_ip, l.sessions_per_ip_per_hour, '1 hour') then return relay.failed('rate_limited'); end if;
    return '{"route":"create"}'::jsonb;
  end if;
  if s.id is null then return relay.failed('not_found'); end if;

  if p_action = 'attempts' and p_attempt is not null then
    if p_method <> 'PUT' or p_attempt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
      return relay.failed('not_found');
    end if;
    if not relay.take('attempt ' || s.id || ' ' || p_attempt, l.per_attempt_per_minute, '1 minute') then
      return relay.failed('rate_limited');
    end if;
    route := 'put';
  elsif p_attempt is not null then
    return relay.failed('not_found');
  end if;

  if not teacher and not relay.take('session ' || s.id || ' ' || p_ip, l.per_session_per_minute, '1 minute') then
    return relay.failed('rate_limited');
  end if;

  if route is null and p_method = 'GET' and p_action is null then route := 'read'; end if;
  if route is null then
    if not teacher then return relay.failed('unauthorized'); end if;
    route := case p_method || ' ' || coalesce(p_action, '')
      when 'DELETE ' then 'delete'
      when 'GET live' then 'live'
      when 'GET attempts' then 'attempts'
      when 'POST ack' then 'ack'
      when 'POST reveal' then 'reveal'
      when 'POST close' then 'close'
    end;
    if route is null then return relay.failed('not_found'); end if;
  end if;
  return jsonb_build_object('route', route, 'kind', s.kind);
end $$;

-- Dọn trước khi tạo (design D6). relay.sweep() ở migration sau; plpgsql chỉ tìm nó khi chạy.
create function relay.create_session(p_id text, p_teacher_hash text, p_exam text, p_ends_at timestamptz, p_kind text)
  returns jsonb
  language plpgsql security definer set search_path = ''
  as $$
declare
  t timestamptz;
  expires timestamptz;
  u relay.usage;
  l relay.limits;
begin
  perform relay.sweep();
  t := relay.clock();
  expires := t + interval '24 hours';
  if not relay.is_ciphertext(p_exam) then return relay.failed('invalid_request'); end if;
  if p_ends_at is null or not (p_ends_at > t and p_ends_at <= expires) then return relay.failed('invalid_request'); end if;
  if p_kind is null or p_kind not in ('quiz', 'scan') then return relay.failed('invalid_request'); end if;
  -- Khóa dòng usage: hai lần tạo đồng thời không cùng lấy chỗ cuối.
  select * into u from relay.usage for update;
  select * into l from relay.limits;
  if u.sessions >= l.sessions then return relay.failed('relay_full'); end if;
  if u.bytes + octet_length(p_exam) > l.stored_bytes then return relay.failed('storage_full'); end if;
  insert into relay.sessions (id, teacher_hash, exam, ends_at, expires_at, kind)
  values (p_id, p_teacher_hash, p_exam, p_ends_at, expires, p_kind);
  return jsonb_build_object('expires_at', to_char(expires at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'));
end $$;

create function relay.put_attempt(p_session text, p_attempt text, p_seq bigint, p_submitted boolean, p_ciphertext text)
  returns jsonb
  language plpgsql security definer set search_path = ''
  as $$
declare
  s relay.sessions;
  l relay.limits;
  stored bigint;
  held bigint;
  added bigint;
  used bigint;
  next_rev bigint;
begin
  if p_attempt is null or p_attempt !~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    return relay.failed('not_found');
  end if;
  -- Khóa dòng phiên: mọi bài của một phiên được xét lần lượt. Thứ tự khóa luôn là phiên rồi usage.
  select * into s from relay.sessions x where x.id = p_session for update;
  if s.id is null or s.expires_at <= relay.clock() then return relay.failed('not_found'); end if;
  if p_seq is null or p_seq < 0 or p_seq > 9007199254740991 or p_submitted is null
     or (s.kind = 'scan' and not p_submitted) or not relay.is_ciphertext(p_ciphertext) then
    return relay.failed('invalid_request');
  end if;

  select x.seq into stored from relay.seen x where x.session_id = s.id and x.attempt_id = p_attempt;
  if stored is not null and p_seq <= stored then return jsonb_build_object('stored_seq', stored); end if;
  if s.closed or s.ends_at <= relay.clock() then return relay.failed('session_closed'); end if;

  select * into l from relay.limits;
  select octet_length(a.ciphertext) into held from relay.attempts a where a.session_id = s.id and a.attempt_id = p_attempt;
  if s.kind = 'scan' then
    -- Phiếu đã ack mà gửi bản mới thì chờ lại, nên chiếm một chỗ chờ như phiếu mới.
    if held is null and (select count(*) from relay.attempts a where a.session_id = s.id) >= l.attempts_per_session then
      return relay.failed('rate_limited');
    end if;
    if stored is null and (select count(*) from relay.seen x where x.session_id = s.id) >= l.scan_attempts_total then
      return relay.failed('rate_limited');
    end if;
  elsif stored is null and (select count(*) from relay.seen x where x.session_id = s.id) >= l.attempts_per_session then
    return relay.failed('rate_limited');
  end if;

  added := octet_length(p_ciphertext) - coalesce(held, 0);
  if added > 0 then
    select u.bytes into used from relay.usage u for update;
    if used + added > l.stored_bytes then return relay.failed('storage_full'); end if;
  end if;

  update relay.sessions x set rev = x.rev + 1 where x.id = s.id returning x.rev into next_rev;
  insert into relay.attempts (session_id, attempt_id, seq, submitted, ciphertext, rev)
  values (s.id, p_attempt, p_seq, p_submitted, p_ciphertext, next_rev)
  on conflict (session_id, attempt_id) do update
    set seq = excluded.seq, submitted = excluded.submitted, ciphertext = excluded.ciphertext, rev = excluded.rev;
  insert into relay.seen (session_id, attempt_id, seq, submitted) values (s.id, p_attempt, p_seq, p_submitted)
  on conflict (session_id, attempt_id) do update set seq = excluded.seq, submitted = excluded.submitted;
  return jsonb_build_object('stored_seq', p_seq);
end $$;

create function relay.read_session(p_session text) returns jsonb
  language plpgsql security definer set search_path = ''
  as $$
declare
  s relay.sessions;
  t timestamptz := relay.clock();
begin
  select * into s from relay.sessions x where x.id = p_session and x.expires_at > t;
  if s.id is null then return relay.failed('not_found'); end if;
  return jsonb_build_object(
      'status', case when s.closed or s.ends_at <= t then 'closed' else 'open' end,
      'exam_ciphertext', s.exam,
      'reveal_ciphertext', s.reveal)
    || case when s.kind = 'scan' then jsonb_build_object('kind', s.kind) else '{}'::jsonb end;
end $$;

grant execute on function relay.admit(text, boolean, text, text, text, text, text) to relay_fn;
grant execute on function relay.create_session(text, text, text, timestamptz, text) to relay_fn;
grant execute on function relay.put_attempt(text, text, bigint, boolean, text) to relay_fn;
grant execute on function relay.read_session(text) to relay_fn;

reset role;
