-- Task 3.1: schema, bảng, vai trò, quyền (design D2, D4, D6; spec online-relay).
-- Chỉ thêm. Quay lui: tools/hosting/rollback.sql.

-- relay_owner sở hữu mọi thứ và không đăng nhập được. relay_fn là vai trò của Edge Function; migration
-- không đặt mật khẩu (không để bí mật trong repo): người vận hành đặt bằng ALTER ROLE khi triển khai.
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'relay_owner') then
    create role relay_owner nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'relay_fn') then
    create role relay_fn login noinherit;
  end if;
end $$;
grant relay_owner to postgres;

-- Design D7: lỗi SQL của relay_fn không ghi câu lệnh hay tham số. Nền tảng không cho đặt mục nào thì
-- bỏ qua mục đó và báo NOTICE; kiểm lại trên project thử. (log_error_verbosity không đặt được.)
do $$
declare
  setting text;
begin
  foreach setting in array array['log_statement = ''none''', 'log_min_error_statement = ''panic''',
                                 'log_parameter_max_length_on_error = 0'] loop
    begin
      execute 'alter role relay_fn set ' || setting;
    exception when insufficient_privilege then
      raise notice 'relay_fn: không đặt được %', setting;
    end;
  end loop;
end $$;

create extension if not exists pg_cron;

create schema relay authorization relay_owner;
revoke all on schema relay from public;
grant usage on schema relay to relay_fn;

-- Hàm mới mặc định cho PUBLIC gọi; thu hồi cho mọi hàm relay_owner tạo (không làm được theo từng schema).
alter default privileges for role relay_owner revoke execute on functions from public;

set role relay_owner;

create table relay.sessions (
  id text primary key check (id ~ '^[A-Za-z0-9_-]{22}$'),
  teacher_hash text not null check (teacher_hash ~ '^[0-9a-f]{64}$'),
  exam text not null,
  reveal text,
  ends_at timestamptz not null,
  expires_at timestamptz not null,
  closed boolean not null default false,
  rev bigint not null default 0,
  kind text not null default 'quiz' check (kind in ('quiz', 'scan'))
);
create index sessions_expires_at on relay.sessions (expires_at);

create table relay.attempts (
  session_id text not null references relay.sessions (id) on delete cascade,
  attempt_id text not null,
  seq bigint not null check (seq between 0 and 9007199254740991),
  submitted boolean not null,
  ciphertext text not null,
  rev bigint not null,
  primary key (session_id, attempt_id)
);
create index attempts_session_rev on relay.attempts (session_id, rev);
-- Bài bị ghi đè liên tục (một lớp khoảng 47 MB): dọn dày hơn mặc định, cả phần TOAST.
alter table relay.attempts set (
  autovacuum_vacuum_scale_factor = 0.02, autovacuum_vacuum_threshold = 50,
  toast.autovacuum_vacuum_scale_factor = 0.02, toast.autovacuum_vacuum_threshold = 50
);

-- Còn lại sau ack: bản gửi lại muộn không làm bài sống lại và số đếm vẫn đúng.
create table relay.seen (
  session_id text not null references relay.sessions (id) on delete cascade,
  attempt_id text not null,
  seq bigint not null,
  submitted boolean not null,
  primary key (session_id, attempt_id)
);

create table relay.usage (
  one boolean primary key default true check (one),
  bytes bigint not null default 0,
  sessions bigint not null default 0
);
insert into relay.usage default values;

create table relay.limits (
  one boolean primary key default true check (one),
  per_ip_per_minute integer not null default 10000,
  per_session_per_minute integer not null default 6000,
  per_attempt_per_minute integer not null default 120,
  sessions_per_ip_per_hour integer not null default 20,
  attempts_per_session integer not null default 200,
  scan_attempts_total integer not null default 2000,
  sessions integer not null default 500,
  live_streams_per_session integer not null default 5,
  stored_bytes bigint not null default 262144000
);
insert into relay.limits default values;

-- Khóa đếm chỉ chứa IP đã băm ở cổng, mã phiên, mã lượt.
create unlogged table relay.rate_windows (
  key text primary key,
  until timestamptz not null,
  count integer not null
);

create unlogged table relay.live_leases (
  session_id text not null references relay.sessions (id) on delete cascade,
  stream_id uuid not null,
  expires_at timestamptz not null,
  primary key (session_id, stream_id)
);

-- Lớp thứ hai: RLS bật, không policy. Lớp chính là không cấp quyền bảng cho ai.
alter table relay.sessions enable row level security;
alter table relay.attempts enable row level security;
alter table relay.seen enable row level security;
alter table relay.usage enable row level security;
alter table relay.limits enable row level security;
alter table relay.rate_windows enable row level security;
alter table relay.live_leases enable row level security;

-- Đồng hồ duy nhất của phần máy chủ (design D9). Test thay hàm này trong cơ sở dữ liệu tại máy.
create function relay.clock() returns timestamptz
  language sql volatile set search_path = ''
  as $$ select date_trunc('milliseconds', clock_timestamp()) $$;

-- usage được sửa bằng trigger, trong cùng giao dịch, kể cả khi xóa dây chuyền.
create function relay.count_session() returns trigger
  language plpgsql security definer set search_path = ''
  as $$
declare
  added bigint := 0;
  step integer := 0;
begin
  if tg_op <> 'DELETE' then added := octet_length(new.exam) + coalesce(octet_length(new.reveal), 0); end if;
  if tg_op <> 'INSERT' then added := added - octet_length(old.exam) - coalesce(octet_length(old.reveal), 0); end if;
  if tg_op = 'INSERT' then step := 1; elsif tg_op = 'DELETE' then step := -1; end if;
  if added <> 0 or step <> 0 then
    update relay.usage set bytes = bytes + added, sessions = sessions + step;
  end if;
  return null;
end $$;
create trigger count_session after insert or delete or update of exam, reveal on relay.sessions
  for each row execute function relay.count_session();

create function relay.count_attempt() returns trigger
  language plpgsql security definer set search_path = ''
  as $$
declare
  added bigint := 0;
begin
  if tg_op <> 'DELETE' then added := octet_length(new.ciphertext); end if;
  if tg_op <> 'INSERT' then added := added - octet_length(old.ciphertext); end if;
  if added <> 0 then update relay.usage set bytes = bytes + added; end if;
  return null;
end $$;
create trigger count_attempt after insert or delete or update of ciphertext on relay.attempts
  for each row execute function relay.count_attempt();

reset role;
