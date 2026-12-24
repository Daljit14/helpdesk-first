-- Prints "table|rows|hash of every row" for each table in public, plus accounts.
-- Identical output from source and target means identical content.
\set ON_ERROR_STOP on
set timezone = 'UTC';
set extra_float_digits = 1;
select format(
  'select %L || ''|'' || count(*) || ''|'' || coalesce(md5(string_agg(h, '''' order by h collate "C")), ''-'') from (select md5(t::text) h from public.%I t) s;',
  c.relname, c.relname)
from pg_class c
where c.relnamespace = 'public'::regnamespace and c.relkind = 'r'
  and c.relname not in ('app_users', 'ticket_status_push_queue')
order by c.relname collate "C"
\gexec
select format(
  'select ''accounts|'' || count(*) || ''|'' || coalesce(md5(string_agg(h, '''' order by h collate "C")), ''-'') from (select md5(concat_ws(''~'', id, email, email_confirmed_at, last_sign_in_at, created_at, raw_user_meta_data, raw_app_meta_data)) h from %s) s;',
  case when to_regclass('public.app_users') is null
    then 'auth.users where deleted_at is null and email is not null' else 'public.app_users' end)
\gexec
