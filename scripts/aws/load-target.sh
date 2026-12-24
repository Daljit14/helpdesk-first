#!/usr/bin/env bash
# Load an export into the Amplify database. One transaction: it all lands or
# nothing does.
#
#   TARGET_DATABASE_URL  Amplify connection (aws amplifygen3 db connect --print)
# Usage: scripts/aws/load-target.sh <export-folder> [--replace]
#   --replace  empty the target's tables first. For repeat rehearsals and for
#              the final sync; refused once people have signed in on AWS.
set -euo pipefail
: "${TARGET_DATABASE_URL:?set TARGET_DATABASE_URL}"
data=$(cd "${1:?export folder}" && pwd)
replace=${2:-}
here=$(cd "$(dirname "$0")" && pwd)
(cd "$data" && sha256sum --quiet -c SHA256SUMS)
sql() { psql "$TARGET_DATABASE_URL" -X -v ON_ERROR_STOP=1 -q "$@"; }

live=$(sql -At -c "select (select count(*) from public.tickets) + (select count(*) from public.app_users)")
if [ "$live" != 0 ]; then
  [ "$replace" = --replace ] || { echo "target already has data; pass --replace to load again"; exit 1; }
  adopted=$(sql -At -c "select count(*) from public.app_users u where u.backend_user_id is not null and (u.raw_app_meta_data->'providers') ? 'email' and u.email_confirmed_at is not null and not exists (select 1 from private.legacy_credentials c where c.user_id = u.id)")
  [ "$adopted" = 0 ] || [ "${ALLOW_REPLACE_LIVE:-}" = yes ] || {
    echo "$adopted account(s) already signed in on AWS; replacing would lose their new passwords."; exit 1; }
fi

work=$(mktemp)
trap 'unlink "$work"' EXIT
{
  cat "$here/load-before.sql"
  echo "\\copy public.app_users (id,email,email_confirmed_at,last_sign_in_at,banned_until,raw_user_meta_data,raw_app_meta_data,created_at,updated_at) from '$data/users.csv' csv"
  echo "\\copy private.legacy_credentials (user_id,password_hash) from '$data/passwords.csv' csv"
  # Not needed inside our own transaction, and one is unknown to older servers.
  grep -vE '^(SET (statement_timeout|lock_timeout|idle_in_transaction_session_timeout|transaction_timeout) =|\\(un)?restrict )' "$data/public-data.sql"
  cat "$here/load-after.sql"
} >"$work"
PGOPTIONS='-c timezone=UTC' sql -1 -f "$work" >/dev/null

sql -At -f "$here/fingerprint.sql" >"$data/target.fingerprint"
if diff "$data/source.fingerprint" "$data/target.fingerprint"; then
  echo "verified: $(wc -l <"$data/source.fingerprint") tables have identical rows"
else
  echo "MISMATCH: lines starting with < are the source, > the target"; exit 1
fi
