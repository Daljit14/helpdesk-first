# R7 setup notes: security headers, legal pages, account data

# Part 1: security headers

## What changed

- The headers that were already enforced moved from `next.config.ts` to
  `lib/security/headers.ts`. Their values are unchanged.
- `HELP_DESK_CSP_NONCE_REPORT_ENABLED` (default off) adds a second,
  **report-only** Content Security Policy. It allows a script only if it carries
  a random value (nonce) made for that page load. It blocks nothing.
- Browsers send what it would have blocked to `/api/csp-report`. The endpoint
  is rate limited and logs one `csp_violation` line with the rule, the blocked
  origin and the first part of the page path. It never logs full URLs.
- Release gate `security_headers_present` (8 cases).

No SQL is needed.

## Owner steps

1. In Vercel, set `HELP_DESK_CSP_NONCE_REPORT_ENABLED=true` and redeploy.
2. After about a week of normal use, search the runtime logs for
   `csp_violation`. Include signed-in ticket and admin pages, and sign-up with
   Turnstile if it is on.
3. When only noise is left (browser extensions, for example), the nonce policy
   can replace the enforced one in a follow-up PR.

To roll back, unset the flag and redeploy.

## Checked

A production build in Chrome with the flag on: 11 signed-out pages had no
violations, the saved theme still loaded, and an injected inline handler was
reported. Signed-in pages and Turnstile were not covered.

## Limits

- Inline styles are still allowed (`style-src 'unsafe-inline'`).
- With the flag on, every page is rendered per request. Pages already are when
  Supabase is configured, because the layout reads the session.

# Part 2: legal pages, data export, account deletion

## Legal pages

`/legal/privacy`, `/legal/terms`, `/legal/cookies` and
`/legal/service-providers`, linked from sign-up and the navigation. Sign-up
already asked people to agree to terms that didn't exist. The text is in
`lib/legal/pages.ts`, describes what the code does today, is marked **Draft** and
is kept out of search results.

Give the lawyer these open points:

- The operator's legal name, address and a privacy contact
- Liability, governing law, and the terms section marked "Still to be written"
- `hd_sid`, a 24-hour visit counter set without asking, may need consent in some
  countries
- There is no ticket retention period
- Data processing agreements with each company listed

## Download your data

Set `HELP_DESK_ACCOUNT_DATA_ENABLED=true` and redeploy. `/account` appears, with a
link from My tickets. The file leaves out staff-only notes.

## Delete your account

1. Apply `supabase/account-deletion.sql` with `docs/RUNBOOK-PRODUCTION-SQL.md`,
   after a backup.
2. Set `HELP_DESK_ACCOUNT_DELETION_ENABLED=true` and redeploy.
3. Test with a throwaway account. To avoid waiting 14 days, set its
   `delete_after` to now in `account_deletion_requests` and call
   `/api/cron/account-deletions` with the cron secret.

People type their email to confirm and can change their mind for 14 days. The daily
job (05:00 UTC) then deletes their files, redacts their text in one transaction
and soft-deletes the sign-in.

**Kept:** that each ticket existed (title, category, dates), staff replies, files
under legal hold, and audit rows with a random ID. Staff replies can mention the
person. Backups keep the old data until they expire (30 days).

**Not covered yet:** records from the AI agent that acts for requesters
(`agent_sessions`, `agent_steps`, `answer_engine_runs`, `research_queries`). They
can't be edited yet. The feature is off, but production holds a few old `agent_sessions` rows. Solve this
before turning it on. Staff accounts can't delete themselves.

To stop: unset the flag. Scheduled deletions wait until it is on again.
