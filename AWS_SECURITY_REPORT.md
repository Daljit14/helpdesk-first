# Security report

Covers the `aws-migration` branch as tested locally on 2026-12-24. Nothing has been checked on AWS yet.

## Kept

- Row level security on every table, with all 179 policies equal to production's.
- Tenant isolation: the project's 12 isolation suites pass.
- Private files, quarantine, scanning, type and size limits.
- Turnstile, admin sessions, rate limits, encryption of ticket fields, audit chain.

## Stronger

- No service-role key exists. Privileged calls are signed by the app's IAM role.
- The browser has no database address, key or token. Session cookies are HTTP-only.
- `anon` and `authenticated` lose `TRUNCATE`, `REFERENCES` and `TRIGGER`, which row level security does not cover. Trigger functions can no longer be called directly.
- Sign-up codes expire after an hour or five wrong tries.
- A reset signs out every session.

## Fixed during the port

- **Forged addresses.** Vercel replaces `x-forwarded-for`; Amplify appends to it. Rate limits would have trusted a value the visitor chose. They now use the position AWS documents.
- **Unconfirmed accounts.** Email-based access (invitations, company domains) uses the confirmed address in `app_users`, never the claim in the token.
- **Microsoft accounts.** Some tenants let people claim any address. An unverified address must be confirmed by code and never links to an existing account by itself.

## Accepted or open

| Item                                                                      | Action                                                                                     |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Old password hashes sit in the new database until each person signs in    | Delete leftovers 90 days after cutover; those people use a reset                           |
| Amplify's default role is broad (`PowerUserAccess`) during builds         | Replace it with a narrower role: `aws amplifygen3 env edit --role-arn`                     |
| A revoked session lasts up to 30 more seconds                             | Accepted; saves two calls per request                                                      |
| The sign-in service sees all sign-ins from the server's address           | The app's own limits and Turnstile cover this                                              |
| Staff MFA cannot be enrolled, as before                                   | `HELP_DESK_ADMIN_REQUIRE_MFA` still blocks everyone; add two-step sign-in as separate work |
| `npm audit` reports known issues in packages, most of them present before | Update separately from the migration                                                       |
| Client address position, session limits and email links                   | Confirm on preview                                                                         |
