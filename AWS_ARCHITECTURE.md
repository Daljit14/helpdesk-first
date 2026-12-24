# AWS architecture

```
Browser ──> CloudFront + AWS WAF ──> Next.js 16 on Amplify compute
   │                                     │  user token        │ IAM-signed
   │ signed upload                       ▼                    ▼
   └──────────> S3 (private)       Amplify backend: Data API ─ PostgreSQL 17
                                         └ sign-in service (Better Auth)

EventBridge Scheduler ──> Lambda ──> /api/cron/<job>
CloudWatch alarm on failures ──> SNS email
```

Region: `us-east-1`.

## Why Amplify's own backend, not RDS and Cognito

Amplify was relaunched in November 2026 with PostgreSQL, sign-in and a Data API built in. The Data API accepts the same queries as Supabase, so about 860 database calls and all row level security stay as they were. RDS with Cognito would need a VPC, a separate API layer, new sign-in screens and a monthly bill even when idle.

## Database

`migrations/20261224160000_baseline.sql` is generated from the live schema by `scripts/aws/build_baseline.py`, which holds every rewrite in one place.

- **Accounts.** Amplify gives each account a text id. `public.app_users` keeps the original UUID and links the two. `private.uid()` returns the UUID of a signed-in, confirmed, unbanned person and nothing for anyone else.
- **Old passwords.** Amplify accepts no password hashes. `private.legacy_credentials` holds each old hash until that person's first sign-in, then deletes it.
- **Status push.** A trigger fills `ticket_status_push_queue`. The app sends the rows right after the write; a daily job catches any left over.

## Application

| Path                         | Job                                                   |
| ---------------------------- | ----------------------------------------------------- |
| `lib/backend/auth.ts`        | Sign-up, sign-in, codes, resets, Google and Microsoft |
| `lib/backend/session.ts`     | Signed, HTTP-only session cookie                      |
| `lib/backend/data.ts`        | Database clients: as the user, or as the service role |
| `lib/backend/storage.ts`     | S3                                                    |
| `lib/backend/status-push.ts` | Ticket status notifications                           |
| `lib/supabase/*`             | Thin wrappers that keep existing imports working      |

The folder keeps its old name so ongoing work on `main` still merges. Nothing in it calls Supabase. The query library `@supabase/postgrest-js` remains, because AWS's own SDK is built on it; it is open-source code that only talks to AWS here.

The browser never talks to the database. It gets no key, address or token for it.

## Outside Amplify

`infra/aws/support.yaml` creates the bucket, 12 schedules, the Lambda function, its log group, an alarm and least-privilege roles. Amplify provides HTTPS certificates, the CDN and the firewall.

Amplify compute can also reach private AWS networks on paid plans. Nothing here needs that.
