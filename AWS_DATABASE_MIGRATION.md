# Database, account and file migration

Exports contain personal data and password hashes. Run these on your own computer, keep the folder on an encrypted disk, and delete it when done. `migration-data/` is ignored by Git.

## Export (read-only)

```bash
export SOURCE_DATABASE_URL='...'     # Supabase > Connect > Session pooler
scripts/aws/export-source.sh         # writes migration-data/<time>/
```

It makes a full backup, checks that it can be read, exports rows, accounts and the file list, and records a fingerprint of every table. Prove the backup by restoring it once: `pg_restore --no-owner -d <empty database> backup.dump`. Expect complaints about missing Supabase roles; compare row counts, not exit codes.

## Load

```bash
export TARGET_DATABASE_URL='...'     # from: aws amplifygen3 db connect --print
scripts/aws/load-target.sh migration-data/<time>
node scripts/aws/import-accounts.mjs --dry-run
node scripts/aws/import-accounts.mjs
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... BUCKET_NAME=... \
  node scripts/aws/copy-files.mjs migration-data/<time>
```

- The load is one transaction: everything lands or nothing does.
- Foreign keys come off and go back on in that transaction, so Postgres re-checks every reference. Triggers stay off so times and audit entries are not rewritten.
- It then compares every row of every table with the source, by hash.
- Id counters move past the highest id in use.
- Files are compared by SHA-256 after the copy.
- `--replace` loads again. It refuses once someone has signed in on AWS.

`import-accounts.mjs` sends no email.

## Cutover

Allow one hour. Nothing here runs without the owner's written approval.

1. A day before: rehearse against `preview` with a fresh export, then remove that data.
2. Announce the window. Set the Vercel site to maintenance and turn off its cron jobs.
3. In Supabase, stop writes: `alter database postgres set default_transaction_read_only = on;` then end open sessions.
4. Export, load with `--replace`, import accounts, copy files. All four must print `verified` or `0 failed`.
5. Run `python3 -I scripts/aws/verify_schema.py` on snapshots of both databases.
6. Smoke test: a staff sign-in, a requester sign-in, an old attachment, a new ticket.
7. Switch the address. Redeploy the support stack with `SchedulesState=ENABLED`.

No ticket, user or file can be lost, because the old site accepts no writes from step 3 onward.

## Rebuilding the baseline

If the production schema changes before the cutover, and before the baseline has been applied anywhere that matters:

```bash
psql "$SOURCE_DATABASE_URL" -XAtq -f scripts/aws/snapshot.sql > snapshot.json
python3 -I scripts/aws/build_baseline.py snapshot.json > migrations/20261224160000_baseline.sql
```

Afterwards, write a new migration instead.
