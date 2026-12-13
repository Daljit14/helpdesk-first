/** Catalog checks behind the `no_anon_security_definer` release gate. */
export const DB_SECURITY_CASE_IDS = [
  "db_security_no_anon_security_definer",
  "db_security_trigger_functions_not_callable",
  "db_security_search_path_pinned",
  "db_security_authenticated_rpcs_allowlisted",
  "db_security_anon_reads_do_not_fail",
] as const;

/** Signed-in RPCs that act on one ticket the caller must own. */
export const TICKET_RPC_CALLS = {
  confirm_ticket_resolved: "public.confirm_ticket_resolved($1)",
  escalate_ticket: "public.escalate_ticket($1, 'cross-tenant probe')",
  user_verify_ticket: "public.user_verify_ticket($1, true)",
  handoff_ticket:
    "public.handoff_ticket($1, 'cross-tenant probe', 'cross-tenant probe')",
  record_ai_attempt_failed: "public.record_ai_attempt_failed($1)",
  user_reopen_ticket: "public.user_reopen_ticket($1, 'cross-tenant probe')",
  user_rate_ticket: "public.user_rate_ticket($1, 5, 'cross-tenant probe')",
  record_step_outcome:
    "public.record_step_outcome($1, 'wifi-not-connecting', 0, 'worked')",
} as const;

/** Behavioural checks behind the `rpc_rejects_cross_tenant` release gate. */
export const RPC_CROSS_TENANT_CASE_IDS = [
  "rpc_cross_tenant_owner_control",
  ...Object.keys(TICKET_RPC_CALLS).map(
    (name) => `rpc_cross_tenant_${name}` as const
  ),
  "rpc_cross_tenant_is_org_helpers",
  "rpc_cross_tenant_accept_invitation",
  "rpc_cross_tenant_claim_domain_membership",
  "rpc_cross_tenant_anon_denied",
] as const;

/** SECURITY DEFINER functions signed-in users may call; nothing else. */
export const AUTHENTICATED_DEFINER_RPCS = [
  ...Object.keys(TICKET_RPC_CALLS),
  "accept_invitation",
  "claim_domain_membership",
  "is_org_member",
  "is_org_staff",
  "is_org_admin",
].sort();
