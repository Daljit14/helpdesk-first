-- Calls the app's worker every minute. Free, and works on Vercel Hobby, whose
-- own cron jobs run at most once a day.
--
-- Before running this, save the app's CRON_SECRET in Supabase → Integrations →
-- Vault as a secret named CRON_SECRET. Never paste it into this file.
-- Safe to run again: it replaces the existing schedule.

create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$ begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'CRON_SECRET') then
    raise exception 'Save CRON_SECRET in Vault first';
  end if;
end $$;

select cron.schedule(
  'helpdesk-worker',
  '* * * * *',
  $job$select net.http_get(
    url := 'https://helpdesk-first.vercel.app/api/cron/worker',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' ||
        (select decrypted_secret from vault.decrypted_secrets where name = 'CRON_SECRET')
    ),
    timeout_milliseconds := 55000
  )$job$
);

-- pg_cron keeps a row for every run; one week is enough.
select cron.schedule(
  'helpdesk-worker-history',
  '7 5 * * *',
  $job$delete from cron.job_run_details where end_time < now() - interval '7 days'$job$
);

-- Check, two minutes later (expect status_code 200):
-- select status_code, content, created from net._http_response order by created desc limit 3;

-- Stop:
-- select cron.unschedule('helpdesk-worker');
-- select cron.unschedule('helpdesk-worker-history');
