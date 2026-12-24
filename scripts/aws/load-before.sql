-- Foreign keys come off and go back in this same transaction, so row order does
-- not matter and Postgres re-checks every reference when they return.
create temporary table saved_fk on commit drop as
select conrelid::regclass::text as tbl, conname, pg_get_constraintdef(oid) as def
from pg_constraint
where contype = 'f' and connamespace in ('public'::regnamespace, 'private'::regnamespace);
do $$
declare r record;
begin
  for r in select * from saved_fk loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
  end loop;
  -- Triggers would stamp new times, write events and chain the audit log again.
  for r in select oid::regclass::text as tbl from pg_class
    where relkind = 'r' and relnamespace = 'public'::regnamespace loop
    execute format('alter table %s disable trigger user', r.tbl);
    execute format('delete from %s', r.tbl);
  end loop;
end $$;
delete from private.legacy_credentials;
delete from private.email_codes;
