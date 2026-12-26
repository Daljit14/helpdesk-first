# R8 setup notes: monitoring

## What works by itself

- `/api/health` returns 200 when the app can read its database, 503 when not.
- `.github/workflows/uptime.yml` checks the home page, the assistant and
  `/api/health` every 2 hours. GitHub emails the repo owner when it fails.
- Vercel keeps runtime logs, but only for about an hour on the Hobby plan.

## Owner steps

1. **Turn on error tracking.** The code supports Sentry, but
   `NEXT_PUBLIC_SENTRY_DSN` was not in Vercel's list of production variables on
   2026-12-26, so errors are probably not being recorded. Create a free Sentry
   project (Next.js), add its DSN in Vercel as `NEXT_PUBLIC_SENTRY_DSN`, redeploy,
   and set an alert rule that emails you on new issues.
2. **Before the pilot, add a faster uptime check** (every 1 to 5 minutes) on
   `https://helpdesk-first.vercel.app/api/health`, from Sentry Uptime or any other
   uptime service. Two hours is too slow once people rely on the site.
3. **Name who is on call** in `docs/ONCALL-RUNBOOK.md`.

## Still open in R8

Log drain (paid Vercel plan), linking `/status` to the uptime history, and an AI
cost dashboard. Until then, `HELP_DESK_AI_DAILY_CALL_BUDGET` caps AI use.
