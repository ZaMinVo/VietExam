#!/bin/sh
# Chạy hàm `/v1` tại máy. Trước đó: supabase start. Khóa sinh ngẫu nhiên, chỉ dùng tại máy.
# Sau đó, ở cửa sổ khác:
#   set -a; . tools/hosting/.env.local; set +a; node tools/hosting/local-gateway.ts
set -eu
cd "$(dirname "$0")/../.."
project=$(sed -n 's/^project_id = "\(.*\)"/\1/p' supabase/config.toml)
db="supabase_db_$project"
env=tools/hosting/.env.local
password=$(openssl rand -hex 24)
secret=$(openssl rand -hex 32)
echo "alter role relay_fn password '$password'" | docker exec -i "$db" psql -U postgres -q -v ON_ERROR_STOP=1 >/dev/null
(
  umask 077
  cat > "$env" <<END
RELAY_GATEWAY_SECRET=$secret
RELAY_IP_HASH_KEY=$(openssl rand -hex 32)
RELAY_DB_URL=postgres://relay_fn:$password@db:5432/postgres
PUBLIC_WEB_URL=${PUBLIC_WEB_URL:-http://web.example.test}
ALLOWED_ORIGINS=${ALLOWED_ORIGINS:-http://web.example.test,app://vietexam}
END
)
exec tools/hosting/node_modules/.bin/supabase functions serve --env-file "$env"
