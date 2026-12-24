-- pg_dump output empties the search path; put it back.
set search_path = public, extensions;
do $$
declare r record;
begin
  for r in select * from pg_temp.saved_fk loop
    execute format('alter table %s add constraint %I %s', r.tbl, r.conname, r.def);
  end loop;
  for r in select c.oid::regclass::text as tbl from pg_catalog.pg_class c
    where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace loop
    execute format('alter table %s enable trigger user', r.tbl);
  end loop;
end $$;
-- Every id counter must sit at or past the highest id in use, whatever the
-- source's counters said, or the first new rows would collide.
do $$
declare r record; top bigint;
begin
  for r in
    select s.oid::regclass::text as seq, d.refobjid::regclass::text as tbl, a.attname as col
    from pg_catalog.pg_class s
    join pg_catalog.pg_depend d on d.objid = s.oid and d.deptype in ('a', 'i')
      and d.refclassid = 'pg_catalog.pg_class'::regclass
    join pg_catalog.pg_attribute a on a.attrelid = d.refobjid and a.attnum = d.refobjsubid
    where s.relkind = 'S' and s.relnamespace = 'public'::regnamespace
  loop
    execute format('select max(%I) from %s', r.col, r.tbl) into top;
    if top is not null then
      perform setval(r.seq::regclass, greatest(top, (select last_value from pg_catalog.pg_sequences
        where format('%I.%I', schemaname, sequencename)::regclass = r.seq::regclass)));
    end if;
  end loop;
end $$;
