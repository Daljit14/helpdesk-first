# R4 — email notifications and SLA alerts

R4 ships switched off. Nothing sends until
`HELP_DESK_NOTIFICATIONS_ENABLED=true` and an email provider key are set.

## What ships

- `lib/notifications/email.ts` — `EmailProvider` interface with a Resend
  adapter (`RESEND_API_KEY`) and the existing Brevo adapter
  (`BREVO_API_KEY`). `NOTIFICATIONS_EMAIL_PROVIDER=resend|brevo` picks one;
  unset keeps today's behaviour (Brevo if its key is set, else Resend).
- `lib/notifications/dispatch.ts` — delivers from `notification_outbox`:
  atomic claim, 5 attempts with exponential backoff, dead-letter + replay,
  and an idempotency key per row (`notification-outbox/<id>`) so a retried
  Resend call cannot send twice. Re-checks `notification_preferences` and
  the suppression list at send time; those rows become `skipped`.
- `app/api/webhooks/email/route.ts` — Resend webhook. Verifies the Svix
  signature (`RESEND_WEBHOOK_SECRET`), then adds the address to
  `email_suppressions` after a permanent bounce or a spam complaint.
  Temporary and undetermined bounces are ignored. Returns 404 while the secret is unset.
- Templates (`lib/notifications/templates.ts`, `email-html.ts`): ticket
  created, staff reply, status change, "your step" reminder
  (`agent.user_step_pending`, D8.3), verification request, SLA breach.
- SLA engine: per-priority targets in `lib/tickets/sla.ts` (overridable per
  org in `organization_policies.sla_targets`); `lib/notifications/sla-scan.ts`
  warns 10 minutes before first-response breach and alerts staff by email +
  push on first-response and resolution breaches. `/admin/notifications`
  shows SLA alert, skipped and dead counts.
- Gates: `outbox_delivers_once` (5 cases) and `email_respects_preferences`
  (7 cases). Benchmark `2026-12-14.1`.

## SQL

`supabase/email-delivery.sql` (after `notifications-sla.sql`): provider
columns on the outbox, the `skipped` status and `email_suppressions`
(service role only, RLS on). Apply with `docs/RUNBOOK-PRODUCTION-SQL.md` (row 64),
staging first. Before it runs the dispatcher still works: skipped rows are
parked as `dead` and provider ids are not stored.

## Owner steps

### 1. Sending domain (Resend)

Resend only delivers to other people from a verified domain. Use a
subdomain such as `mail.example.org` so the root domain's mail is untouched.

1. Resend → Domains → Add domain → `mail.example.org`, region us-east-1.
2. Add the records Resend shows at your DNS host. They look like this; copy
   the exact values from Resend:

   | Type | Name                        | Value                                            | Purpose       |
   | ---- | --------------------------- | ------------------------------------------------ | ------------- |
   | TXT  | `resend._domainkey.mail`    | `p=MIGfMA0...` (from Resend)                     | DKIM          |
   | MX   | `send.mail`                 | `feedback-smtp.us-east-1.amazonses.com` 10       | SPF / bounces |
   | TXT  | `send.mail`                 | `v=spf1 include:amazonses.com ~all`              | SPF           |
   | TXT  | `_dmarc.mail` (or `_dmarc`) | `v=DMARC1; p=none; rua=mailto:dmarc@example.org` | DMARC         |

3. Wait for Resend to show the domain as Verified (minutes to hours).
4. DMARC: start at `p=none`, read the reports for two weeks, then move to
   `p=quarantine`. Only one `v=spf1` record may exist per name; merge if one
   is already there.

Until a domain is verified, keep Brevo (`NOTIFICATIONS_EMAIL_PROVIDER=brevo`).

### 2. Keys and webhook (Vercel, Production)

| Variable                          | Value                                        |
| --------------------------------- | -------------------------------------------- |
| `NOTIFICATIONS_EMAIL_PROVIDER`    | `resend`                                     |
| `RESEND_API_KEY`                  | Resend → API Keys → "Sending access" key     |
| `NOTIFICATIONS_FROM_EMAIL`        | `HelpDesk First <support@mail.example.org>`  |
| `RESEND_WEBHOOK_SECRET`           | Resend → Webhooks → endpoint signing secret  |
| `HELP_DESK_NOTIFICATIONS_ENABLED` | `true` (last, after the SQL and a test send) |

Webhook: Resend → Webhooks → Add endpoint →
`https://helpdesk-first.vercel.app/api/webhooks/email`, events
`email.bounced` and `email.complained`.

### 3. SLA scan frequency

`vercel.json` runs `/api/cron/notifications-dispatch` once a day (the Hobby
plan limit), which is too slow for 5-minute Urgent targets. Call it every
5 minutes from pg_cron + pg_net (commented block in
`supabase/notifications-sla.sql`) or another scheduler, with
`Authorization: Bearer $CRON_SECRET`.

### 4. Check

1. Sign in as a test requester and create a ticket: one email arrives, and
   `/admin/notifications` shows the row as Sent.
2. Turn off email under the requester's notification preferences, trigger a
   reply: no email, push still arrives.
3. Send to `bounced@resend.dev`: the address appears in
   `public.email_suppressions` and later sends to it are Skipped.

## Rollback

Set `HELP_DESK_NOTIFICATIONS_ENABLED=false` (stops all sends). SQL rollback
is at the end of `supabase/email-delivery.sql`.
