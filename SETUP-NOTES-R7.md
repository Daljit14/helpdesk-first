# R7 setup notes: security headers

First part of R7. Legal pages, data export and account deletion are separate.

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
