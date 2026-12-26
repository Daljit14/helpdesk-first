# R6 setup notes: backups without a paid plan

Supabase's Free plan has no automatic backups. `.github/workflows/backup.yml`
makes one every day at 07:41 UTC, encrypts it, checks it can be read back, and
keeps it in GitHub for 30 days. Until the two secrets below exist it only
prints a warning. It refuses to run in a public repository.

## Owner steps (about 5 minutes)

1. Supabase → **Connect** → **Session pooler** → copy the connection string and
   put your database password in it. Use the session pooler: GitHub can't reach
   the direct address. If you don't know the password, reset it under
   Project Settings → Database, then check the site still works, because the
   `POSTGRES_*` variables in Vercel use it too.
2. Make a long random passphrase (20+ characters) in your password manager and
   **keep it there**. Without it the backups can't be opened by anyone.
3. GitHub → repo **Settings** → **Secrets and variables** → **Actions** → add:
   - `BACKUP_DATABASE_URL`: the string from step 1
   - `BACKUP_PASSPHRASE`: the passphrase from step 2
4. GitHub → **Actions** → **Database backup** → **Run workflow**. It should end
   with "Backup verified".

GitHub emails you if a scheduled run fails.

## Limits

- Up to 24 hours of data can be lost. Supabase Pro adds its own daily backups;
  point-in-time recovery costs extra.
- **Uploaded files are not included**, only their records. Copy the three
  storage buckets with the commands in `docs/RUNBOOK-PRODUCTION-SQL.md`, step 2.
- The copy lives with GitHub. Download one each month and keep it elsewhere.
- GitHub pauses scheduled jobs in repositories with no activity for 60 days.

Restoring: `docs/DR-RUNBOOK.md`.
