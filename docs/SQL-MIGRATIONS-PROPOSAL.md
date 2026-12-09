# Proposal: move to Supabase CLI migrations

Status: proposal only. Nothing switches until the owner approves.

## Why

Production SQL has been applied by hand from `supabase/*.sql`, and
`supabase_migrations.schema_migrations` is empty. The R0 ledger proves state
after the fact; CLI migrations record it as it happens and give staging and
production the same history.

## Plan

1. Wait for R2 (staging project or branch).
2. Run the R0 ledger on production; every file must be `applied` except
   those R3 applies.
3. `supabase db dump --schema public,storage > supabase/migrations/<ts>_baseline.sql`
   from production (schema only, no data). Review that it contains no
   secrets or seed rows.
4. `supabase migration repair --status applied <ts>` on production so the
   baseline is recorded without being re-run.
5. Restore the baseline into staging and diff it against the 62 files
   applied in `lib/sql-ledger/order.ts` order (`supabase db diff`).
6. New changes become `supabase/migrations/<ts>_<name>.sql`; CI runs
   `supabase db push --dry-run` against staging. Keep the self-record line
   so `app_sql_ledger` stays complete.
7. Move the legacy files to `supabase/legacy/` after one release; keep the
   ledger gate pointed at them.

## Risks

- The dump reflects hand edits made in production; review the diff in step
  5 before trusting it.
- `migration repair` on the wrong project marks unapplied SQL as applied.
  Run it only with the project ref confirmed.
