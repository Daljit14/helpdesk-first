-- Starting data for an empty preview or local backend. Safe to run again.
-- Production gets its rows from the data migration instead.
insert into public.organizations (id, name)
values ('00000000-0000-0000-0000-000000000001', 'HelpDesk First')
on conflict (id) do nothing;
