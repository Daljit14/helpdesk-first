#!/usr/bin/env bash
# Back up the Supabase database and export what the move needs. Read-only.
#
#   SOURCE_DATABASE_URL  Supabase session-pooler URL (Dashboard > Connect).
#                        Set it in your own shell; never paste it anywhere else.
# Usage: scripts/aws/export-source.sh [output-folder]
#
# The output holds personal data and password hashes. Keep it on an encrypted
# disk, never in Git, and delete it when the move is finished.
set -euo pipefail
: "${SOURCE_DATABASE_URL:?set SOURCE_DATABASE_URL}"
umask 077
out=${1:-migration-data/$(date -u +%Y%m%dT%H%M%SZ)}
mkdir -p "$out"
here=$(cd "$(dirname "$0")" && pwd)
run() { PGOPTIONS='-c default_transaction_read_only=on -c timezone=UTC' "$@"; }
sql() { run psql "$SOURCE_DATABASE_URL" -X -v ON_ERROR_STOP=1 -q "$@"; }

tool=$(pg_dump --version | grep -oE '[0-9]+' | head -1)
server=$(sql -At -c "select current_setting('server_version_num')::int / 10000")
[ "$tool" -ge "$server" ] || { echo "pg_dump $server or newer is needed (found $tool)"; exit 1; }

echo "1/4 full backup"
run pg_dump "$SOURCE_DATABASE_URL" --format=custom --no-owner \
  --schema=public --schema=auth --schema=storage --file="$out/backup.dump"
pg_restore --list "$out/backup.dump" >"$out/backup.contents.txt"
[ "$(grep -c 'TABLE DATA public' "$out/backup.contents.txt")" -gt 0 ]

echo "2/4 application rows"
run pg_dump "$SOURCE_DATABASE_URL" --data-only --no-owner --no-privileges \
  --schema=public --file="$out/public-data.sql"

echo "3/4 accounts and files list"
sql -c "\copy (select id, email, email_confirmed_at, last_sign_in_at, banned_until, coalesce(raw_user_meta_data,'{}'), coalesce(raw_app_meta_data,'{}'), created_at, coalesce(updated_at,created_at) from auth.users where deleted_at is null and email is not null order by id) to '$out/users.csv' csv"
sql -c "\copy (select id, encrypted_password from auth.users where deleted_at is null and email is not null and encrypted_password ~ '^\\\$2[aby]\\\$' order by id) to '$out/passwords.csv' csv"
sql -c "\copy (select bucket_id, name, coalesce(metadata->>'mimetype','application/octet-stream'), coalesce(metadata->>'size','0') from storage.objects order by 1,2) to '$out/files.csv' csv"
skipped=$(sql -At -c "select count(*) from auth.users where deleted_at is not null or email is null")
[ "$skipped" = 0 ] || echo "WARNING: $skipped account(s) have no email or are deleted and were left out"

echo "4/4 fingerprints"
sql -At -f "$here/fingerprint.sql" >"$out/source.fingerprint"
(cd "$out" && sha256sum backup.dump public-data.sql users.csv passwords.csv files.csv source.fingerprint >SHA256SUMS)
echo "done: $out ($(wc -l <"$out/users.csv") accounts, $(wc -l <"$out/files.csv") files)"
