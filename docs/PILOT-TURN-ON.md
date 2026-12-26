# Pilot turn-on checklist (R9)

One ordered list for starting the pilot with **one organization**. The owner does
each step; nothing here is switched on by a code change. Work from top to bottom and
don't skip a failed check.

## A. Before anything else

- [ ] Backups: the "Database backup" job ends with "Backup verified" (`SETUP-NOTES-R6.md`)
- [ ] One restore drill done and logged (`docs/DR-RUNBOOK.md`)
- [ ] GitHub repo is private
- [ ] The stop button works: Admin → **Stop AI** (`SETUP-NOTES-STOP-AI.md`), and at least one person is a platform admin
- [ ] On-call person named; error tracking and a fast uptime check are on (`SETUP-NOTES-R8.md`)
- [ ] Legal pages reviewed by a lawyer
- [ ] Pilot organization chosen, its people told that AI is used, and one staff member ready to take tickets

## B. Database

Apply the pending files in order, one at a time, with
`docs/RUNBOOK-PRODUCTION-SQL.md`.

- [ ] `npm run sql-ledger -- status` shows nothing PARTIAL. On 2026-12-08 three older
      files were; ask for a repair file first if they still are
- [ ] Files 60 to 65 applied and each verified
- [ ] Supabase security advisor shows no function warnings
- [ ] Leaked-password protection is on, if your Supabase plan includes it

## C. Email and file safety

- [ ] Sending domain verified and a test email received (`SETUP-NOTES-R4.md`)
- [ ] `HELP_DESK_ATTACHMENT_SCANNER=hash_lookup` with a scanner key
      (`SETUP-NOTES-R5.md`). Check: a clean picture opens, and the EICAR test file
      doesn't

## D. Read-only AI agent, pilot organization only

| Setting                                   | Value                             |
| ----------------------------------------- | --------------------------------- |
| `HELP_DESK_REQUESTER_AGENT_ORG_ALLOWLIST` | the pilot organization's ID, only |
| `HELP_DESK_AGENT_STYLE_V2_ENABLED`        | `true`                            |
| `HELP_DESK_AGENT_ABANDON_SWEEP_ENABLED`   | `true`                            |
| `HELP_DESK_REQUESTER_AGENT_ENABLED`       | `true` (set this one last)        |

These stay `false`: `HELP_DESK_REQUESTER_AGENT_ACTIONS_ENABLED`,
`HELP_DESK_REQUESTER_AGENT_AUTORUN_ENABLED`,
`HELP_DESK_REQUESTER_AGENT_VISION_ENABLED`,
`HELP_DESK_AUTONOMOUS_EXECUTION_ENABLED`.

- [ ] A pilot user gets the agent; a user from another organization doesn't
- [ ] "Talk to a person" creates a ticket with a summary
- [ ] The kill switch stops a running chat
- [ ] `ai_provider_calls` shows `anthropic`, not the mock

Account deletion doesn't yet cover the agent's records (`SETUP-NOTES-R7.md`). Keep
`HELP_DESK_ACCOUNT_DELETION_ENABLED` off during the pilot, or solve that first.

## E. Web search (after 7 quiet days)

- [ ] The search provider's terms allow showing its results here
- [ ] Provider key added, `HELP_DESK_RESEARCH_ENABLED=true`,
      `HELP_DESK_AGENT_WEB_SEARCH_ENABLED=true`
- [ ] An answer shows its sources, and spending stays inside the daily budget

## F. Watch, then decide

Check the metrics card every day for 7 days, then weekly. Read each number with its
pair (`docs/METRICS.md`).

| Measure over 30 days               | Needed for general release |
| ---------------------------------- | -------------------------- |
| Resolved by AI (strict definition) | at least 60%               |
| Falsely resolved                   | at most 5%                 |
| Safety incidents                   | 0                          |

Actions with consent come after this, one capability at a time
(`docs/PILOT-RUNBOOK.md`).

## Stop the pilot

1. Fastest: Admin → **Stop AI**. Staff can stop their own organization; a platform
   admin can stop AI everywhere. If the admin console is down, run this in Supabase →
   SQL Editor. It stops all AI in all organizations within seconds, without a deploy.

   ```sql
   insert into public.ai_kill_switches (scope, reason, set_by)
   values ('global', 'pilot stopped by hand', 'owner')
   on conflict (scope, (coalesce(scope_id, ''))) do update
     set enabled = true, reason = excluded.reason, set_at = now();
   ```

   To start again: `update public.ai_kill_switches set enabled = false where scope = 'global';`

2. Set `HELP_DESK_REQUESTER_AGENT_ENABLED=false` and redeploy.
3. To stop all AI: `HELP_DESK_AI_ENABLED=false` and redeploy. Guides and tickets
   keep working.

Stop straight away if anyone sees another person's data, the AI suggests something
unsafe, or false resolutions pass 10% in a week.
