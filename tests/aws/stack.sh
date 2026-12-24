#!/usr/bin/env bash
# Starts the local rehearsal backend in a new temporary folder.
# Needs PG_BIN (Postgres 17 binaries) and POSTGREST (PostgREST 13 binary).
# Postgres refuses to run as root, so as root set PG_USER to another account.
# Stop it with the "stop" command this prints.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
port=${PGPORT_LOCAL:-55432}
dir=$(mktemp -d /tmp/hd-stack.XXXXXX)
chmod 777 "$dir"
as() { if [ "$(id -u)" = 0 ]; then su "${PG_USER:-pgr}" -c "$1"; else bash -c "$1"; fi; }
as "$PG_BIN/initdb -D $dir/data -U postgres --locale=C.UTF-8 -A trust" >/dev/null
as "$PG_BIN/pg_ctl -D $dir/data -o '-p $port -k /tmp' -l $dir/pg.log -w start" >/dev/null
psql="psql -h /tmp -p $port -X -q -v ON_ERROR_STOP=1"
$psql -U postgres postgres -c 'create database app'
$psql -U postgres app -c 'alter database app set search_path = "$user", public, extensions' \
  -f "$here/platform.sql" -c 'grant create on database app to amplify_admin'
for file in "$root"/migrations/*.sql; do $psql -U amplify_admin app -1 -f "$file"; done
secret=$(openssl rand -hex 32)
PGRST_DB_URI="postgres://authenticator@127.0.0.1:$port/app" PGRST_DB_SCHEMAS=public \
  PGRST_DB_ANON_ROLE=anon PGRST_DB_EXTRA_SEARCH_PATH="public, extensions" PGRST_DB_MAX_ROWS=1000 \
  PGRST_JWT_SECRET=$secret PGRST_SERVER_PORT=3902 nohup "$POSTGREST" >"$dir/postgrest.log" 2>&1 &
rest_pid=$!
cd "$root"
GATEWAY_DATABASE_URL="postgres://auth_service@127.0.0.1:$port/app" GATEWAY_JWT_SECRET=$secret \
  nohup node tests/aws/gateway.mjs >"$dir/gateway.log" 2>&1 &
gate_pid=$!
for _ in $(seq 40); do
  if curl -sf -H 'apikey: hpk_v1.local' localhost:3901/auth/health >/dev/null &&
    curl -s localhost:3902/ >/dev/null; then
    echo "ready: logs in $dir"
    echo "stop: kill $gate_pid $rest_pid; $PG_BIN/pg_ctl -D $dir/data stop"
    exit 0
  fi
  sleep 0.5
done
cat "$dir"/*.log
exit 1
