# Runbook — applying SQL to production

The owner runs this. Devin and CI never write to production. Run it on
staging first (same steps, staging project ref and connection string),
then run the full test and gate suite against staging before touching
production.

You need: the repo at the commit you are applying, Node 20+, `psql`, the
[Supabase CLI](https://supabase.com/docs/guides/local-development/cli/getting-started),
and the database connection string from Supabase → Project Settings →
Database → Connection string (URI, session pooler). Keep it in your shell
only:

```bash
export SUPABASE_DB_URL='postgresql://postgres.<ref>:<password>@<host>:5432/postgres'
```

## 1. Find what is pending (read-only)

```bash
npm run sql-ledger -- status
```

It prints every `supabase/*.sql` file as applied / PARTIAL / NOT APPLIED
and the ordered list still to run. Stop if anything before the pending
files is PARTIAL: that means production drifted, and needs a review first.

Pending as of this runbook (files added since the ledger, in order):

| #   | File                        | Ledger checksum once applied                                              | Rollback                                                                                           |
| --- | --------------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| 60  | `sql-ledger.sql`            | `sha256:fe4b455e36c4bb49fcb7dbd8a182688c44e9ce9b3d4991819eb8d53bd4d1b98a` | Drops the ledger only; no app data.                                                                |
| 61  | `ticket-route-events.sql`   | `sha256:b29056f8f8cf6370a9b504544e241f54d45d25ab40fc8de21ae393790e20971f` | Drops `ticket_route_events` (routing history). Review before running.                              |
| 62  | `smart-intake-events.sql`   | `sha256:9320f0eb0586d65bfe345c839f24ca77142cce7d17d8615e9e12093df6f2bab0` | Re-add the old event-type check from `wave-1-2-remediation.sql`; delete rows with new types first. |
| 63  | `db-security-hardening.sql` | `sha256:57119ee74273b0d6e59edac9cf1e7481bf9f732e69a815e45cb8be8ab955a64c` | Re-grant / reset per `SETUP-NOTES-R1.md`; brings the advisor warnings back.                        |
| 64  | `email-delivery.sql`        | `sha256:9559c4462d728811da67491e2e84176415e83244827bfe980b6b6198229b1d50` | Drops `email_suppressions` (bounce list) and the provider columns; `skipped` rows become `dead`.   |
| 65  | `account-deletion.sql`      | `sha256:1f0819c80e34bfefad5f3eeff8812376fcbbe860829b08011020a85260c0dd92` | Drops the deletion requests and `redact_account`; already deleted content does not come back.      |

Each file ends with commented rollback statements; the column above is a
summary. A test fails if this table drifts from `lib/sql-ledger/order.ts`
or from a file's self-record checksum.

## 2. Confirm a backup

Do not continue until one of these is true and written in the change log.

- **Pro plan or higher:** Supabase → Database → Backups shows a completed
  backup from the last 24 hours (or PITR is on).
- **Free plan (no automatic backups):** take one now and check it:

  ```bash
  mkdir -p backup
  supabase db dump --db-url "$SUPABASE_DB_URL" -f backup/roles.sql --role-only
  supabase db dump --db-url "$SUPABASE_DB_URL" -f backup/schema.sql
  supabase db dump --db-url "$SUPABASE_DB_URL" -f backup/data.sql --use-copy --data-only
  ls -lh backup && grep -cE '^COPY "?public"?\.' backup/data.sql
  ```

  The three files must be non-empty and `data.sql` must contain `COPY`
  lines for the public tables. Store them off the laptop (encrypted);
  they contain personal data.

  The dumps hold database rows only, not Storage files. Copy the
  attachment buckets too, so a restore into a new project keeps
  attachments:

  ```bash
  # Supabase CLI v3+: storage commands target the local stack unless --remote is set.
  supabase login
  for b in ticket-attachments ticket-attachments-private ticket-attachments-quarantine; do
    supabase storage cp -r --experimental --remote=<ref> "ss:///$b" "backup/storage/$b"
  done
  ```

## 3. Apply, one file at a time, in order

For each pending file, in the table's order:

```bash
psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
  -f supabase/<file>.sql
```

`--single-transaction` means a failing statement rolls back the whole
file. If it fails: stop, keep the error, do not run later files.

(SQL editor alternative: paste the whole file into a new query and run
it. If it reports an error, stop and check step 4 before retrying.)

After `sql-ledger.sql` succeeds, record the files that ran before the
ledger existed (one-off):

```bash
npm run -s sql-ledger -- status --backfill
```

Review the printed `insert into public.app_sql_ledger …` statement and run
it with `psql`. Those rows use checksum `schema-detected` because the
revision that ran before the ledger is unknown.

## 4. Verify each file

Right after each file, run its one-row check (read-only):

```bash
npm run -s sql-ledger -- verify supabase/<file>.sql > verify.sql
psql "$SUPABASE_DB_URL" -f verify.sql
```

Expected: `applied = t`, `missing = 0`. If `missing_keys` lists objects,
the file did not fully apply: roll back (step 5) or fix forward before
the next file. Then confirm the ledger row:

```sql
select file_name, checksum, applied_at, applied_by
from public.app_sql_ledger
where file_name = '<file>.sql';
```

The checksum must equal the table in step 1.

When every file is done:

1. `npm run sql-ledger -- status` shows every file applied.
2. After `db-security-hardening.sql`: Supabase → Advisors → Security
   shows 0 "Function Search Path Mutable" and 0 security-definer warnings
   for `anon`.
3. After `email-delivery.sql`: `select count(*) from public.email_suppressions`
   returns 0 rows without error.
4. Smoke test on the live site: sign in, open a ticket from the requester
   portal, open the admin queue, send one assistant message.

## 5. Roll back

- **One file, right after it ran:** run that file's commented rollback
  statements (end of the file) with `psql`, then delete its ledger row:
  `delete from public.app_sql_ledger where file_name = '<file>.sql';`
- **Anything worse:** restore the step 2 backup (Pro: Database → Backups →
  Restore; Free: `psql` the `roles.sql`, `schema.sql` and `data.sql` dumps
  into a fresh project per Supabase's "Backup and restore using the CLI"
  guide, copy the attachment files back (each top-level entry
  separately, so object keys keep their original paths), then repoint the
  app's environment variables). None of the pending files touch Storage, so a
  per-file rollback leaves attachments alone.

  ```bash
  for b in ticket-attachments ticket-attachments-private ticket-attachments-quarantine; do
    for entry in "backup/storage/$b"/*; do
      [ -e "$entry" ] || continue
      supabase storage cp -r --experimental --remote=<new-ref> \
        "$entry" "ss:///$b/$(basename "$entry")"
    done
  done
  ```

Write down what ran, when, the ledger rows, and any rollback in the
change log for the release.
