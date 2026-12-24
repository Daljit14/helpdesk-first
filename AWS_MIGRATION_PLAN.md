# AWS migration plan

Goal: run HelpDesk First on AWS with no runtime dependency on Vercel or Supabase, keeping every user, file, record and feature. Progress is in [AWS_MIGRATION_STATUS.md](AWS_MIGRATION_STATUS.md).

## What there is to move

Read from the live Supabase project on 2026-12-24 (structure and counts only).

| Item                                          | Count                                                              |
| --------------------------------------------- | ------------------------------------------------------------------ |
| Tables, all with row level security           | 88                                                                 |
| Policies                                      | 179, plus 2 on file storage                                        |
| Foreign keys, checks, unique and primary keys | 511                                                                |
| Other indexes / functions / triggers / views  | 100 / 65 / 43 / 3                                                  |
| Database size                                 | 24 MB                                                              |
| Accounts                                      | 28 (27 with a password, 2 with Google, none with Microsoft or MFA) |
| Stored files                                  | 3, about 3.6 MB                                                    |
| Scheduled jobs                                | 11                                                                 |
| Edge functions                                | 0                                                                  |
| Database webhooks                             | 1 (push when a ticket's status changes)                            |
| Live-update tables                            | 2 (`tickets`, `ticket_comments`)                                   |

The app has 38 API routes and 46 pages.

## What replaces what

| Before                                | After                                                                      |
| ------------------------------------- | -------------------------------------------------------------------------- |
| Vercel hosting and builds             | Amplify hosting, building from GitHub                                      |
| Supabase Postgres 17 and its REST API | Amplify PostgreSQL 17 and Data API                                         |
| Supabase Auth                         | Amplify sign-in (managed Better Auth)                                      |
| Supabase Storage                      | One private S3 bucket, one folder per old bucket                           |
| Supabase Realtime                     | A check every 10 seconds while the tab is visible                          |
| Supabase database webhook             | A queue table, sent right after the change                                 |
| Vercel Cron                           | EventBridge Scheduler and one Lambda function                              |
| Supabase service-role key             | The app's IAM role; there is no key                                        |
| Unchanged                             | Anthropic, Brevo, Resend, Turnstile, Sentry, VirusTotal, Upstash, web push |

## Differences to know about

1. **The address changes.** The site has no domain of its own, and `helpdesk-first.vercel.app` belongs to Vercel, so it cannot point at AWS. Buy a domain before the cutover, or accept an `amplify.app` address and keep a small redirect on Vercel for old links.
2. **Everyone signs in again once.** Existing sessions do not carry over. Old passwords keep working.
3. **Live updates take up to 10 seconds** instead of about one. Amplify has no WebSockets.
4. **A request can run for at most 60 seconds.** The longest AI replies need a check on preview.
5. **All environment variables together must fit in 4 KB.** Set only values that differ from the defaults.
6. **Data API reads return at most 1,000 rows,** as they do on Supabase by default.
7. **Four optional SQL files were never applied to production** (`sql-ledger`, `ticket-route-events`, `smart-intake-events`, and parts of three others). The baseline copies production as it is, so keep those features off until they become migrations.

## Order of work

1. Discovery. Done.
2. Code, schema and tools, rehearsed locally. Done.
3. Preview deployment on AWS with made-up data. Needs AWS access.
4. Rehearsal with a real export in `preview`, then delete it.
5. Production load, final sync and switch. Needs the owner's explicit approval.
6. Two weeks with the old system intact, then retire it.
