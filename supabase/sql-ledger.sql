-- R0 SQL ledger. Additive, idempotent migration; apply before any later file.
-- Every supabase/*.sql file from this one onwards records itself in
-- public.app_sql_ledger as its last statement, so production can answer
-- "which files ran, which version, and when". Files that predate the ledger
-- are detected from the schema by `npm run sql-ledger -- status`.
-- Service role only; nothing in the app reads or writes this table.

create table if not exists public.app_sql_ledger (
  file_name text not null,
  checksum text not null,
  applied_at timestamptz not null default now(),
  applied_by text not null default current_user,
  primary key (file_name, checksum)
);

alter table public.app_sql_ledger enable row level security;

revoke all on public.app_sql_ledger from public, anon, authenticated;
grant all on public.app_sql_ledger to service_role;

drop policy if exists "Service role manages the SQL ledger"
  on public.app_sql_ledger;
create policy "Service role manages the SQL ledger"
  on public.app_sql_ledger for all
  to service_role
  using (true) with check (true);

create or replace function public.app_sql_ledger_record(
  p_file_name text,
  p_checksum text
)
returns void
language sql
set search_path = ''
as $$
  insert into public.app_sql_ledger (file_name, checksum)
  values (p_file_name, p_checksum)
  on conflict (file_name, checksum)
  do update set applied_at = now(), applied_by = current_user;
$$;

revoke all on function public.app_sql_ledger_record(text, text)
  from public, anon, authenticated;

-- Rollback (drops the ledger history only; no app data):
-- drop function if exists public.app_sql_ledger_record(text, text);
-- drop table if exists public.app_sql_ledger;

do $$ begin if to_regprocedure('public.app_sql_ledger_record(text,text)') is not null then perform public.app_sql_ledger_record('sql-ledger.sql', 'sha256:fe4b455e36c4bb49fcb7dbd8a182688c44e9ce9b3d4991819eb8d53bd4d1b98a'); end if; end $$; -- sql-ledger:self
