#!/bin/sh
# Kiểm khói ghi đồng thời: hai kết nối thật, chỉ trên Supabase tại máy. Xóa dữ liệu relay tại máy sau khi chạy.
set -eu
DB=supabase_db_vietexam-hosting
q() { docker exec -i "$DB" psql -X -q -At -v ON_ERROR_STOP=1 -U postgres -d postgres "$@"; }
S=CONCaaaaaaaaaaaaaaaaaa
T=$(printf 'a%.0s' $(seq 64))
tmp=$(mktemp -d)
trap 'q -c "delete from relay.sessions; update relay.limits set attempts_per_session = 200" >/dev/null; rm -rf "$tmp"' EXIT
q -c "grant relay_fn to postgres" >/dev/null
fail() { echo "KHÔNG ĐẠT: $1"; exit 1; }

# $1 giữ khóa 2 giây sau khi ghi, $2 đến trong lúc đó và phải chờ.
race() {
  q -c "begin; set local role relay_fn; select $1; select pg_sleep(2); commit;" >"$tmp/a" &
  first=$!
  sleep 0.7
  q -c "set role relay_fn; select $2;" >"$tmp/b"
  wait "$first"
}
put() { echo "relay.put_attempt('$S', '00000000-0000-4000-8000-$1', $2, true, 'YWJj$3')"; }
reset() {
  q -c "delete from relay.sessions; set role relay_fn; select relay.create_session('$S', '$T', 'ZXhhbQ==', clock_timestamp() + interval '1 hour', 'quiz');" >/dev/null
}

for order in "5 6" "6 5"; do
  set -- $order
  reset
  race "$(put 000000000001 "$1" ZA==)" "$(put 000000000001 "$2" ZA==)"
  got=$(q -c "select a.seq || ',' || s.seq from relay.attempts a join relay.seen s using (session_id, attempt_id)")
  [ "$got" = "6,6" ] || fail "thứ tự $order: seq lưu = $got"
  echo "ĐẠT: seq $1 rồi $2 đồng thời -> lưu 6 (trả: $(grep -h stored_seq "$tmp/a" "$tmp/b" | tr '\n' ' '))"
done

reset
q -c "update relay.limits set attempts_per_session = 1" >/dev/null
race "$(put 000000000001 1 ZA==)" "$(put 000000000002 1 ZA==)"
n=$(q -c "select count(*) from relay.seen")
[ "$n" = 1 ] && grep -q rate_limited "$tmp/b" || fail "chỗ cuối: $n lượt, lượt sau trả $(cat "$tmp/b")"
echo "ĐẠT: hai lượt mới giành chỗ cuối -> lưu 1, lượt kia rate_limited"

got=$(q -c "select (u.bytes = (select sum(octet_length(exam)) from relay.sessions) + (select sum(octet_length(ciphertext)) from relay.attempts))::text from relay.usage u")
[ "$got" = true ] || fail "tổng byte lệch"
echo "ĐẠT: tổng byte khớp dữ liệu lưu"
