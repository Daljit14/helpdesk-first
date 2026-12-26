# On-call runbook

**On call:** _not named yet (owner to fill in: name, phone, hours)_
**Backup:** _not named yet_

## First 10 minutes

1. Open <https://helpdesk-first.vercel.app> and `/api/health`.
2. Vercel → `helpdesk-first` → **Deployments**. Did it start after a deploy? If so,
   **Instant Rollback** to the previous one, then investigate.
3. Vercel → **Logs**, errors only. Copy what you need: logs expire after about an
   hour.
4. Check <https://status.supabase.com>, <https://www.vercel-status.com> and
   <https://status.anthropic.com>.

## By symptom

| What you see                      | Likely cause                                       | Do this                                                                           |
| --------------------------------- | -------------------------------------------------- | --------------------------------------------------------------------------------- |
| Whole site down                   | Bad deploy or Vercel outage                        | Roll back, or wait for Vercel                                                     |
| `/api/health` is 503, pages load  | Database down or paused                            | Supabase → project → restore it if paused (Free plan pauses idle projects)        |
| Assistant fails, rest works       | Anthropic outage, bad key, or daily budget reached | Check the key and `HELP_DESK_AI_DAILY_CALL_BUDGET`. People can still open tickets |
| Assistant gives unsafe advice     | AI fault                                           | Set `HELP_DESK_AI_ENABLED=false`, redeploy, treat as severity 1                   |
| Nobody gets email                 | Brevo or Resend                                    | `/admin/notifications` → failed rows → replay                                     |
| New code doesn't go live          | Failed build, or Vercel's daily deployment limit   | Read the build log, or wait for the limit to reset                                |
| Someone saw another person's data | Security incident                                  | Severity 1, see below                                                             |

## Severity

| Level | Meaning                                      | Respond within (proposed) |
| ----- | -------------------------------------------- | ------------------------- |
| 1     | Data exposed, unsafe AI action, or site down | 30 minutes                |
| 2     | A main feature is broken                     | 4 working hours           |
| 3     | Minor or cosmetic                            | Next working day          |

For a **data exposure**: turn off the affected feature, don't delete anything,
write down times and affected people, and tell the owner at once. The owner
decides who must be notified; some laws allow only 72 hours.

## Incident record

```text
What happened:
Started / noticed / fixed:
Who was affected:
Cause:
What we did:
What will stop it happening again:
```

Data loss or a lost project: `docs/DR-RUNBOOK.md`.
