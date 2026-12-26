# Stop AI button

Admin → **Stop AI** (`/admin/ai-control`). No flag and no new SQL: it uses the existing
`ai_kill_switches` table and takes effect within about 5 seconds.

| Button            | Who can stop   | Who can start again | What stops                                                                          |
| ----------------- | -------------- | ------------------- | ----------------------------------------------------------------------------------- |
| This organization | Any staff      | Org admin           | AI agent and AI fixes. Agent chats go to a person at their next step                |
| Everywhere        | Platform admin | Platform admin      | The same in every organization, plus assistant answers, ticket sorting and research |

- Tickets, guides and staff replies keep working.
- Each press is written to `operations_audit` (`ai.stop`, `ai.resume`).
- Automatic safety stops are kept apart: this page can't clear them.
- If the switch can't be read, AI counts as stopped and people get the guides.
- A fix that is already running on a computer can't be recalled. No new one starts.

## Owner step

"Everywhere" needs a platform admin. Production had none on 2026-12-26.

# Newer AI models

`lib/ai/model-request.ts` builds the request each model accepts. Haiku 5.5 and Sonnet 5.6
reject or drop settings that Haiku 4.5 uses, so changing `HELP_DESK_AI_MODEL` before this
code is live would break AI answers.

1. Run GitHub → Actions → **Model check** (needs the `ANTHROPIC_API_KEY` repository
   secret; one run costs cents). It sends the fixed test questions to the real model.
2. If it passes, set `HELP_DESK_AI_MODEL=claude-haiku-5-5` in Vercel and redeploy.
3. To go back, remove that variable and redeploy.

The 542-case benchmark uses scripted AI replies. It proves the safety rules, not a model.
