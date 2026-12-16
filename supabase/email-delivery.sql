-- R4 email delivery. Additive, idempotent migration.
-- Apply after notifications-sla.sql (and db-security-hardening.sql).
-- Adds provider bookkeeping to the outbox, a 'skipped' status for rows the
-- dispatcher drops because the recipient opted out or the address is
-- suppressed, and the bounce/complaint suppression list written by
-- /api/webhooks/email. Until it runs, the dispatcher still works: skipped rows
-- are parked as 'dead' and provider ids are not stored.

alter table public.notification_outbox
  add column if not exists provider text;
alter table public.notification_outbox
  add column if not exists provider_message_id text;
create index if not exists notification_outbox_provider_message_idx
  on public.notification_outbox(provider_message_id);

alter table public.notification_outbox
  drop constraint if exists notification_outbox_status_check;
alter table public.notification_outbox
  add constraint notification_outbox_status_check
  check (status in ('pending', 'sending', 'sent', 'failed', 'dead', 'skipped'));

create table if not exists public.email_suppressions (
  email text primary key check (email = lower(email)),
  reason text not null check (reason in ('bounce', 'complaint')),
  provider text not null,
  provider_message_id text,
  provider_event_id text,
  created_at timestamptz not null default now()
);

-- Service role only: no grants or policies for client roles.
alter table public.email_suppressions enable row level security;
revoke all on public.email_suppressions from anon, authenticated;
grant select, insert, update, delete on public.email_suppressions to service_role;
drop policy if exists email_suppressions_service_role on public.email_suppressions;
create policy email_suppressions_service_role on public.email_suppressions
  for all to service_role using (true) with check (true);

-- Rollback:
-- drop table if exists public.email_suppressions;
-- update public.notification_outbox set status = 'dead' where status = 'skipped';
-- alter table public.notification_outbox
--   drop constraint if exists notification_outbox_status_check;
-- alter table public.notification_outbox
--   add constraint notification_outbox_status_check
--   check (status in ('pending', 'sending', 'sent', 'failed', 'dead'));
-- drop index if exists public.notification_outbox_provider_message_idx;
-- alter table public.notification_outbox drop column if exists provider_message_id;
-- alter table public.notification_outbox drop column if exists provider;

do $$ begin if to_regprocedure('public.app_sql_ledger_record(text,text)') is not null then perform public.app_sql_ledger_record('email-delivery.sql', 'sha256:9559c4462d728811da67491e2e84176415e83244827bfe980b6b6198229b1d50'); end if; end $$; -- sql-ledger:self
