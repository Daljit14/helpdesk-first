# AWS deployment

You need AWS CLI v2 with the `amplifygen3` commands, Node 22.12 or newer, and `psql` and `pg_dump` 17 or newer. Sign in with `aws login`, not long-lived keys. Never paste secrets into chat, tickets or Git.

`preview` is staging. For development, `aws amplifygen3 local run` starts the backend on your computer with Docker. The free Basic plan allows two environments per app; Pro allows five.

## 1. Preview

```bash
export AWS_REGION=us-east-1
aws sts get-caller-identity              # check it is the right account
npm ci && npm test && npm run build
aws amplifygen3 deploy                   # creates the app, backend and preview
aws amplifygen3 backend seed --env preview
```

The first deployment prints the site address. Use it below.

## 2. Files, schedules and alarms

```bash
printf %s "$(openssl rand -hex 32)" > cron.secret      # delete after step 3
aws secretsmanager create-secret --name helpdesk-first/preview/cron \
  --secret-string file://cron.secret
aws cloudformation deploy --stack-name helpdesk-first-preview \
  --template-file infra/aws/support.yaml --capabilities CAPABILITY_IAM \
  --parameter-overrides EnvironmentName=preview SiteUrl=https://<site> \
    AlertEmail=<you> CronSecretArn=<arn>
aws amplifygen3 integration connect s3 --name files --id <BucketName output> --env preview
```

Schedules start `DISABLED`. Confirm the SNS email, or alarms go nowhere.

## 3. Variables

Secrets, with `printf %s "$VALUE" | aws amplifygen3 var set <NAME> --secret --env <env>`:

- `HELP_DESK_AUTH_SECRET` and `HELP_DESK_ADMIN_SESSION_SECRET`: new, `openssl rand -hex 32` each
- `CRON_SECRET`: the value from step 2
- `HELP_DESK_CONNECTOR_KEY`, `HELP_DESK_MASTER_KEY`, `OPERATIONS_PSEUDONYM_SALT`, `VAPID_PRIVATE_KEY`: **copy the exact values from Vercel.** With new ones, encrypted fields cannot be read, ticket references change and push subscriptions stop.
- `TURNSTILE_SECRET_KEY`: from Cloudflare. It lived in Supabase until now.
- `ANTHROPIC_API_KEY`, `BREVO_API_KEY`, `UPSTASH_REDIS_REST_TOKEN` and any others in use

Plain values without `--secret`: `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_APP_URL`, `NOTIFICATIONS_FROM_EMAIL`, and each feature flag that is on in Vercel. Everything together must stay under 4 KB.

If Vercel sets `KV_REST_API_URL` and `KV_REST_API_TOKEN`, use their values for `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. Check in Upstash whether the database was created through Vercel; if so, create one directly.

## 4. Google and Microsoft

1. In Google Cloud, add the redirect address `https://<production backend>/auth/callback/google` to the existing client.
2. Put the client ID in `amplify.jsonc`, replacing `REPLACE_WITH_GOOGLE_CLIENT_ID`.
3. `printf %s "$SECRET" | aws amplifygen3 var set GOOGLE_CLIENT_SECRET --secret --scope BACKEND --env production`

Production fails to deploy without that secret. For Microsoft, add a `microsoft` block with your `tenantId`; do not add it to `trustedProviders`.

Password reset emails come from Amplify's shared sender, up to 100 a day. To use Brevo, add `platform.customEmail.smtp` with a Brevo SMTP key.

## 5. Automatic builds

Connect `Daljit14/helpdesk-first` in the Amplify console. Track `aws-migration` with `preview`. Point `production` at `main` only after the branch is merged. Vercel ignores `aws-migration` (`vercel.json`).

## 6. Check preview

- [ ] `/api/status` reports every check as working
- [ ] Sign-up, code, sign-in, reset, Google
- [ ] Ticket, attachment, staff reply, status push
- [ ] Forged address: `curl -H 'x-forwarded-for: 1.2.3.4' <site>/api/status` repeated from one machine still hits the limit
- [ ] The longest AI reply finishes within 60 seconds
- [ ] `aws amplifygen3 db lint --env preview --fail-on error`
- [ ] Each job once: `aws lambda invoke --function-name <fn> --cli-binary-format raw-in-base64-out --payload '{"job":"audit-chain"}' out.json`
- [ ] `RUN_*_ISOLATION_TEST` suites against preview
