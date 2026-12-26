# Organization setup page

Admin → **Setup** (`/admin/setup`), org admins only. One checklist: people, Microsoft 365
or Google Workspace, computers, what the organization uses, and its own guides. No flag
and no new SQL.

- It only reads. Each step links to the page that already holds the form.
- A step is **Done** only when the live data says so. A connector must be active and have
  passed its last test. Data that can't be read shows as **Unknown**.
- Steps whose feature is off show **Not available yet** and don't count:
  `HELP_DESK_CONNECTOR_KEY`, `HELP_DESK_DEVICE_AGENT_ENABLED`,
  `HELP_DESK_ORG_ENVIRONMENT_ENABLED`, `HELP_DESK_KNOWLEDGE_GOVERNANCE_ENABLED`.
- Finishing setup doesn't switch on AI actions. That stays an owner decision
  (`docs/PILOT-TURN-ON.md`).
