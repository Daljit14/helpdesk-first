# Every-minute worker and the AI time limit

Goal: the AI closes a ticket within 10 to 30 minutes, or a person gets it.

Vercel's Hobby plan runs scheduled jobs at most once a day, so AI fixes waiting for
their next step could sit until 04:15 UTC, and a stalled ticket stayed with the AI
for good. Supabase can call the app every minute for free.

## What runs each minute (`/api/cron/worker`)

| Part                                  | Runs when                                                                |
| ------------------------------------- | ------------------------------------------------------------------------ |
| Next step of AI fixes                 | `HELP_DESK_AUTONOMOUS_EXECUTION_ENABLED` and its related settings are on |
| Hand-off after 30 minutes             | `HELP_DESK_AI_TICKET_DEADLINE_ENABLED=true`                              |
| Emails, push and response-time alerts | `HELP_DESK_NOTIFICATIONS_ENABLED=true`                                   |

The time limit never closes a ticket. It moves it to **Needs Human** with what the AI
found, and tells the requester and staff. It skips tickets that wait for the
requester's answer, that a person already has, or where a fix is running right now.

## Owner steps

1. After this deploys: Supabase → **Integrations** → **Vault** → add a secret named
   `CRON_SECRET` with the same value as in Vercel.
2. Run `supabase/ops/worker-schedule.sql` in the SQL Editor (needs approval: it
   changes production).
3. Two minutes later run the check at the end of that file. `status_code` must be 200.
4. In Vercel set `HELP_DESK_AI_TICKET_DEADLINE_ENABLED=true` and redeploy. Tickets
   already past the limit are handed over in the first minute.

The daily Vercel jobs stay as a backstop. To stop: `select cron.unschedule('helpdesk-worker');`
