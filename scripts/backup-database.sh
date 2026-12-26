#!/usr/bin/env bash
# Dumps the database, encrypts it, and proves the encrypted file can be read
# back. Usage: scripts/backup-database.sh <output.dump.gpg>
#
# Needs DATABASE_URL and BACKUP_PASSPHRASE in the environment. PG_DUMP and
# PG_RESTORE can point at other binaries; pg_dump must not be older than the
# server.
set -euo pipefail
umask 077

out="${1:?usage: backup-database.sh <output.dump.gpg>}"
: "${DATABASE_URL:?DATABASE_URL is not set}"
: "${BACKUP_PASSPHRASE:?BACKUP_PASSPHRASE is not set}"
if [ "${#BACKUP_PASSPHRASE}" -lt 20 ]; then
  echo "BACKUP_PASSPHRASE must be at least 20 characters." >&2
  exit 1
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

gpg_batch() {
  gpg --batch --yes --quiet --homedir "$work" --pinentry-mode loopback \
    --passphrase-fd 3 "$@" 3<<<"$BACKUP_PASSPHRASE"
}

# The app's data, sign-in accounts and file records. Supabase recreates its
# other schemas in every project. Nothing unencrypted is written to disk.
${PG_DUMP:-pg_dump} --format=custom --no-owner \
  --schema=public --schema=auth --schema=storage "$DATABASE_URL" |
  gpg_batch --symmetric --cipher-algo AES256 --output "$out"

gpg_batch --decrypt "$out" | ${PG_RESTORE:-pg_restore} --list >"$work/contents"
for table in "public tickets" "public organizations" "auth users"; do
  if ! grep -q "TABLE DATA $table " "$work/contents"; then
    echo "Backup is missing data for: $table" >&2
    rm -f "$out"
    exit 1
  fi
done

echo "Backup verified: $(grep -c 'TABLE DATA' "$work/contents") tables, $(wc -c <"$out") bytes encrypted."
