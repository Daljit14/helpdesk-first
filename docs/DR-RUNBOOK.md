# Disaster recovery runbook

Targets for the pilot (proposed, owner to confirm): lose at most **24 hours** of
data, and be back within **4 hours**.

**Restore drill: not done yet.** Do one before the pilot and record it below.
The backup script has been tested against a local Postgres, not a full Supabase
project.

## What to do first

| Problem                    | Action                                                                          |
| -------------------------- | ------------------------------------------------------------------------------- |
| Bad deploy                 | Vercel → Deployments → last good one → **Instant Rollback**. No restore needed. |
| A SQL file broke something | Use the rollback block at the end of that file.                                 |
| Rows deleted or damaged    | Restore into a **new** project, then copy back only what was lost.              |
| Project lost               | Restore into a new project and point the app at it.                             |

Never restore over the live project. Stop writes first if damage is ongoing:
turn off `HELP_DESK_TICKET_WORKFLOW_ENABLED` and `HELP_DESK_AI_ENABLED` in Vercel and
redeploy.

## Restore into a new project

1. GitHub → Actions → **Database backup** → pick a run → download
   `database-backup` and unzip it.
2. Decrypt it (asks for `BACKUP_PASSPHRASE`):

   ```bash
   gpg --decrypt helpdesk-first.dump.gpg > helpdesk-first.dump
   ```

3. Create a Supabase project: Postgres 17, `us-east-1`. Copy its session pooler
   connection string into `NEW_DB_URL`.
4. Restore the app's tables, then the accounts and file records. Supabase
   already created the `auth` and `storage` tables, so only their data goes in:

   ```bash
   pg_restore --no-owner --schema=public --section=pre-data -d "$NEW_DB_URL" helpdesk-first.dump
   pg_restore --no-owner --data-only --table=users --schema=auth -d "$NEW_DB_URL" helpdesk-first.dump
   pg_restore --no-owner --data-only --table=identities --schema=auth -d "$NEW_DB_URL" helpdesk-first.dump
   pg_restore --no-owner --schema=public --section=data -d "$NEW_DB_URL" helpdesk-first.dump
   pg_restore --no-owner --schema=public --section=post-data -d "$NEW_DB_URL" helpdesk-first.dump
   pg_restore --no-owner --data-only --table=buckets --schema=storage -d "$NEW_DB_URL" helpdesk-first.dump
   ```

   "schema public already exists" is expected. Stop on any other error.

5. Check it: compare row counts for `auth.users`, `public.tickets` and
   `public.ticket_comments`, then run `npm run sql-ledger -- status`.
6. Copy the storage buckets back, recreate the Auth settings, and update the
   Supabase variables in Vercel (handover document, section 6).
7. Sign in, open an old ticket, create a new one.
8. Delete the decrypted file. It contains personal data.

## Drill log

| Date | Backup used | Time to restore | Problems | Who |
| ---- | ----------- | --------------- | -------- | --- |
|      |             |                 |          |     |
