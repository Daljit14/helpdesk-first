# R3 — pending SQL: staging first, then the production runbook

R3 ships the procedure for applying the SQL files production does not
have yet. It changes no app code, feature flags, environment variables or
SQL, so `.env.example` is unchanged and no release gate is added (the
brief lists none for R3).

## What ships

- `docs/RUNBOOK-PRODUCTION-SQL.md` — backup confirmed → apply in order →
  verification query per file → rollback. The owner executes it.
- `npm run sql-ledger -- verify supabase/<file>.sql` — prints a one-row,
  read-only check `(file, applied, missing, missing_keys)` for a file,
  built from the same catalog probes as `status`.
- `lib/sql-ledger/runbook.test.ts` — fails when the runbook's pending table
  drifts from `lib/sql-ledger/order.ts` or from a file's self-record
  checksum, so editing a pending file forces a runbook update.

## Files to apply, in order

1. `sql-ledger.sql` (R0)
2. `ticket-route-events.sql` (E6a ticket routing)
3. `smart-intake-events.sql` (E6 smart-intake events)
4. `db-security-hardening.sql` (R1; needs PR #178 merged)

Then run `status --backfill` once to record files 1–59.

## Owner steps

### Staging (blocked on R2: needs the plan upgrade and a staging project)

1. Create the staging project (R2) and load the production schema into it
   (`supabase db dump` from production, `psql` into staging). The schema
   dump has no `storage.buckets` rows, so also run the
   `insert into storage.buckets …` statements from `cloud-features.sql` and
   `secure-attachments.sql` (both idempotent); `npm run sql-ledger -- status`
   must then show files 1–59 applied before you continue.
2. Follow `docs/RUNBOOK-PRODUCTION-SQL.md` against staging's
   `SUPABASE_DB_URL`.
3. Point a preview deployment at staging and run the full suite:
   `npm test`, `npm run eval:autonomy` (55/55 gates), `npm run test:e2e`.
4. Security Advisor on staging: 0 mutable `search_path`, 0 anon
   security-definer warnings.

### Production

Only after staging passes: follow the same runbook with production's
`SUPABASE_DB_URL`, in a quiet hour, with the backup step confirmed and
logged. Devin does not run it.

## Rollback

Per file: the commented rollback statements at the end of each SQL file
plus deleting its `app_sql_ledger` row. Otherwise restore the step-2
backup (runbook §5).
