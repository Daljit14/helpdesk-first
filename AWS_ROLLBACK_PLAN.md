# Rollback plan

## Before the cutover

Nothing to undo. Vercel and Supabase serve everyone and are not changed. To drop an environment: delete the environment with the CLI, then delete the support stack. The bucket stays on purpose; empty and delete it yourself.

## During the cutover, before the address switches

1. `alter database postgres reset default_transaction_read_only;` in Supabase
2. Take the Vercel site out of maintenance and turn its cron jobs back on
3. Leave the AWS schedules `DISABLED`

No data is lost, because nobody has written to AWS.

## After the switch

Go back if sign-in fails for more than one person, if anyone sees another person's or organization's data, if tickets cannot be created for 15 minutes, or if records are missing.

- **A bad release:** `aws amplifygen3 rollback --env production`. This does not undo database changes, so write migrations that the previous release can live with.
- **Bad data (Pro):** `aws amplifygen3 backend restore` to a time before it.
- **Back to the old system:** set the AWS site to maintenance, export rows created since the switch, copy them into Supabase, then follow the steps above. Every row keeps its UUID, so new records do not collide. Passwords set on AWS do not carry back; those people use a reset.

Going back gets harder each day people use AWS. Decide within the first 48 hours.

## Keep

- The final export, encrypted and offline, for 90 days
- Vercel and Supabase, unchanged and read-only, for at least two weeks

Do not delete either without the owner's approval.
