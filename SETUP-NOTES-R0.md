# R0 — SQL ledger and truth audit

R0 adds a read-only way to prove which `supabase/*.sql` files a database
has, a ledger table that future files write to, and the
`sql_ledger_matches_schema` release gate. Nothing here changes app
behaviour, and no feature flags are added.

## What ships

- `lib/sql-ledger/` — parses every SQL file into catalog probes (tables,
  columns, RLS, policies, functions and their bodies, triggers, indexes,
  constraints, check-constraint values, storage buckets) and scores them.
- `lib/sql-ledger/order.ts` — the canonical apply order of all 62 files.
  New files must be appended here; the gate fails otherwise.
- `scripts/sql-ledger.ts` — `npm run sql-ledger -- <command>`:
  - `status [--json] [--backfill]` — runs the detection SELECT and prints
    a per-file table plus the ordered list still to run. `--backfill` also
    prints an owner-run `insert` that records detected files in the ledger.
  - `query` — prints the detection SELECT so it can be run in the Supabase
    SQL editor without any token.
  - `evaluate rows.json` — scores `(file, key, ok)` rows exported from the
    SQL editor as JSON.
  - `stamp supabase/<file>.sql` — writes the file's self-record line.
- `supabase/sql-ledger.sql` — `public.app_sql_ledger (file_name, checksum,
applied_at, applied_by)` and `public.app_sql_ledger_record(text, text)`.
  RLS on, service role only, function `search_path = ''`, execute revoked
  from `public`, `anon` and `authenticated`.
- `ticket-route-events.sql` and `smart-intake-events.sql` now end with a
  self-record line.
- Gate `sql_ledger_matches_schema` (7 cases, benchmark `2026-12-09.1`:
  488 cases, 53/53 gates).

## Self-record convention for every new SQL file

1. Write the migration idempotently (`if not exists`, `drop … if exists`
   before `create policy`, `create or replace function`).
2. Append the file to `SQL_APPLY_ORDER` in `lib/sql-ledger/order.ts`.
3. Add a last line `-- sql-ledger:self`, then run
   `npm run sql-ledger -- stamp supabase/<file>.sql`. Re-run `stamp` after
   every edit; the gate fails on a stale checksum.

The line is a `do` block that calls `app_sql_ledger_record` only when the
ledger exists, so files still run on a database without the ledger.

## Owner steps (production)

Nothing is applied by this PR. To check production read-only:

```bash
# Option A — personal access token (supabase.com/dashboard/account/tokens)
SUPABASE_ACCESS_TOKEN=... SUPABASE_PROJECT_REF=kpgkggvjtpsugitfiihz \
  npm run sql-ledger -- status

# Option B — no token: paste the query into the SQL editor
npm run -s sql-ledger -- query > ledger-query.sql
# run it, export the result as JSON to rows.json, then:
npm run sql-ledger -- evaluate rows.json
```

Expected result: files 1–59 applied; `sql-ledger.sql`,
`ticket-route-events.sql` and `smart-intake-events.sql` not applied.
Applying them is R3 (staging first, then the production runbook). After
`sql-ledger.sql` is applied, `status --backfill` prints the insert that
records the 59 earlier files with checksum `schema-detected`, because
the revision that ran before the ledger is unknown.

## Notes

- `ai-telemetry-invalid.sql` and `investigation-step-policy.sql` were later
  folded into `knowledge-governance.sql` and `investigation.sql`, so they
  show as applied wherever those ran.
- A file not yet run can show PARTIAL when an earlier file already created
  some of its objects; only `applied` is a claim that it ran.
- Function bodies are compared byte-for-byte with `pg_proc.prosrc`, so a
  hand-edited function in production shows its file as PARTIAL.
- Moving to Supabase CLI migrations: see `docs/SQL-MIGRATIONS-PROPOSAL.md`.
  Not switched until the owner approves.

## Rollback

`supabase/sql-ledger.sql` ends with commented rollback statements. The
ledger holds no app data.
