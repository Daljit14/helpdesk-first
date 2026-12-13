# R1 — database security hardening

R1 clears the Supabase Security Advisor warnings for functions: mutable
`search_path`, and `SECURITY DEFINER` functions that `anon` (or, for
server-only functions, `authenticated`) can execute. It adds two release
gates. No app code, feature flags or environment variables change, so
`.env.example` is unchanged.

## What ships

- `supabase/db-security-hardening.sql` (idempotent, self-records in
  `app_sql_ledger`; order.ts position 63, after `smart-intake-events.sql`):
  1. `alter function … set search_path = ''` on the 27 trigger functions
     that had none. Their bodies already schema-qualify every table.
     Also `accept_invitation` gets `search_path = public, extensions`:
     it calls `digest()`, which Supabase installs in `extensions`, so with
     `public` alone accepting an invitation fails.
  2. `revoke execute … from public, anon, authenticated` on all 34
     functions that `RETURNS trigger`. Triggers still fire; nobody can call
     them as RPCs.
  3. Signed-in RPCs (`confirm_ticket_resolved`, `escalate_ticket`,
     `user_verify_ticket`, `handoff_ticket`, `record_ai_attempt_failed`,
     `user_reopen_ticket`, `user_rate_ticket`, `record_step_outcome`,
     `accept_invitation`, `claim_domain_membership`, `is_org_member`,
     `is_org_staff`, `is_org_admin`): revoked from `public, anon`, granted
     to `authenticated`. Each checks `auth.uid()` (and, for tickets, the
     owner) inside.
  4. Server-only definer functions (metrics, retention, device jobs,
     budgets, `approved_guide_slugs`, `operations_traffic_snapshot`,
     `audit_chain_rows`, …): revoked from `public, anon, authenticated`,
     granted to `service_role`. The app already calls each through the
     service-role client.
  5. `alter policy … to authenticated` on the 47 RLS policies that call
     `is_org_*`. They had no role, so they ran for `anon` too; with `anon`
     unable to execute `is_org_*`, an anon read would error instead of
     returning no rows.
- The same `search_path` pin is added to the function definitions in the
  original files, so a fresh install or a re-run matches.
- Ledger probes for `alter function … set search_path`, `revoke execute`
  and `alter policy … to`, so `npm run sql-ledger -- status` reports this
  file as applied only when every grant, pin and policy role is in place.

## Release gates

Both run on a Supabase-shaped PGlite database that applies every SQL file
with Supabase's default grants (new public functions executable by
`anon` and `authenticated`).

- `no_anon_security_definer` (5 cases): no definer function executable by
  `anon`; no trigger function callable; every public function pins
  `search_path`; `authenticated` can execute exactly the 13 signed-in RPCs;
  anon reads of every RLS table never fail inside a policy.
- `rpc_rejects_cross_tenant` (13 cases): the owner can escalate their own
  ticket (control); each of the 8 ticket RPCs fails for another user in the
  same org and for an admin of another org, and leaves the ticket and its
  step outcomes unchanged; `is_org_*` return false for another org;
  `accept_invitation` rejects another email's token and the invitee can
  accept their own; `claim_domain_membership`
  only matches the caller's verified domain; `anon` gets `permission denied`
  on all 13 RPCs.

Benchmark `2026-12-13.1`: 506 cases, 55 gates.

## Owner steps

1. **Leaked-password protection:** Supabase dashboard → Authentication →
   Sign In / Providers → Email → turn on "Prevent use of leaked passwords".
   (Not available from SQL.)
2. **Apply on staging first** (R2/R3), after `sql-ledger.sql`,
   `ticket-route-events.sql` and `smart-intake-events.sql`:
   paste `supabase/db-security-hardening.sql` into the SQL editor and run
   it. Then `npm run sql-ledger -- status` should show it applied.
3. **Exit check:** Security Advisor on staging shows 0 "Function Search
   Path Mutable" and 0 "Security Definer function executable by anon"
   warnings. Smoke-test sign-in, the requester portal and the admin queue.
4. Production: same file, via the R3 runbook (backup/export first).

## Rollback

Each section is a grant or setting, so it can be undone without data
loss: `grant execute on function public.<fn>(<args>) to anon;`,
`alter function public.<fn>() reset search_path;`,
`alter policy "<name>" on public.<table> to public;`. Rolling back brings
the advisor warnings back.
