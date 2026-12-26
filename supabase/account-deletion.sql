-- R7: self-service account deletion.
-- Run after email-delivery.sql. Idempotent.
--
-- A person asks to delete their account; after a grace period the service role
-- calls redact_account(), which removes their content in one transaction. The
-- app then soft-deletes the auth user, so ids in audit rows keep pointing at a
-- row that no longer identifies anyone. Audit rows are never deleted.

create table if not exists public.account_deletion_requests (
  -- No foreign key: this row is the record that the deletion happened.
  user_id uuid primary key,
  requested_at timestamptz not null default now(),
  delete_after timestamptz not null,
  redacted_at timestamptz,
  completed_at timestamptz,
  check (delete_after >= requested_at)
);
create index if not exists account_deletion_requests_due_idx
  on public.account_deletion_requests (delete_after)
  where completed_at is null;

alter table public.account_deletion_requests enable row level security;
revoke all on public.account_deletion_requests from public, anon, authenticated;
grant all on public.account_deletion_requests to service_role;
drop policy if exists account_deletion_requests_service_role
  on public.account_deletion_requests;
create policy account_deletion_requests_service_role
  on public.account_deletion_requests
  for all to service_role using (true) with check (true);

-- Ticket events stay immutable with one exception: the comment excerpt can be
-- removed. Any other change, in the same update or on its own, is refused.
create or replace function public.ticket_system_events_immutable()
returns trigger language plpgsql
set search_path = '' as $$
begin
  if tg_op = 'UPDATE'
    and old.detail ? 'preview'
    and new.detail = old.detail - 'preview'
    and to_jsonb(new) - 'detail' = to_jsonb(old) - 'detail' then
    return new;
  end if;
  raise exception 'ticket_system_events are immutable';
end;
$$;

create or replace function public.redact_account(target uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  removed constant text := '[Removed: account deleted]';
  target_email text;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service role required';
  end if;
  perform 1 from public.account_deletion_requests
    where user_id = target and completed_at is null and delete_after <= now()
    for update;
  if not found then
    raise exception 'no deletion is due for this account';
  end if;
  -- Staff accounts own organization records; an admin must hand them over.
  if exists (select 1 from public.organization_members
      where user_id = target and role <> 'requester')
    or exists (select 1 from public.platform_admins where user_id = target)
    or exists (select 1 from public.admin_profiles where user_id = target) then
    raise exception 'staff accounts cannot be deleted this way';
  end if;

  select lower(email) into target_email from auth.users where id = target;

  update public.ticket_system_events e
    set detail = e.detail - 'preview'
    where e.detail ? 'preview'
      and (e.actor_id = target or e.ticket_id in
        (select id from public.tickets where user_id = target));
  update public.ticket_comments set message = removed where author_id = target;
  update public.ticket_investigations
    set context = '{}'::jsonb, hypotheses = '[]'::jsonb,
      evidence = null, escalation_package = null
    where user_id = target;
  update public.ticket_investigation_turns
    set hypotheses = '[]'::jsonb, next_steps = '[]'::jsonb
    where ticket_id in (select id from public.tickets where user_id = target);
  update public.ticket_attachments
    set original_name = 'removed', sha256 = null, scan_detail = null,
      status = 'deleted', deleted_at = coalesce(deleted_at, now()),
      storage_path = null, quarantine_path = null
    where uploader_id = target and not legal_hold;
  delete from public.notification_outbox
    where recipient_user_id = target
      or ticket_id in (select id from public.tickets where user_id = target);
  update public.tickets
    set message = removed, diagnostic_answers = '[]'::jsonb,
      satisfaction_comment = null, attachment_path = null
    where user_id = target;

  delete from public.agent_outcome_feedback where user_id = target;
  delete from public.bookmarks where user_id = target;
  delete from public.guide_progress where user_id = target;
  delete from public.guide_ratings where user_id = target;
  delete from public.notification_preferences where user_id = target;
  delete from public.outage_subscriptions where user_id = target;
  delete from public.push_subscriptions where user_id = target;
  delete from public.verification_links where user_id = target;
  delete from public.organization_members where user_id = target;
  delete from public.organization_invitations where email = target_email;
  update public.devices
    set status = 'revoked', revoked_at = coalesce(revoked_at, now()),
      revoke_reason = 'account deleted', user_id = null
    where user_id = target;

  update public.account_deletion_requests
    set redacted_at = now() where user_id = target;
end;
$$;
revoke execute on function public.redact_account(uuid) from public, anon, authenticated;
grant execute on function public.redact_account(uuid) to service_role;

-- Rollback (deleted content does not come back):
-- drop function if exists public.redact_account(uuid);
-- drop table if exists public.account_deletion_requests;
-- create or replace function public.ticket_system_events_immutable()
-- returns trigger language plpgsql set search_path = '' as $r$
-- begin raise exception 'ticket_system_events are immutable'; end; $r$;

do $$ begin if to_regprocedure('public.app_sql_ledger_record(text,text)') is not null then perform public.app_sql_ledger_record('account-deletion.sql', 'sha256:1f0819c80e34bfefad5f3eeff8812376fcbbe860829b08011020a85260c0dd92'); end if; end $$; -- sql-ledger:self
