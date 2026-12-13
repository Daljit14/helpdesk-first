-- R1: database security hardening (Supabase Security Advisor).
-- Idempotent: every statement can be re-run. Apply after
-- smart-intake-events.sql (see lib/sql-ledger/order.ts); staging first.
--
-- 1. Pin search_path on every function the advisor reports as mutable.
--    Each body already schema-qualifies its tables, so '' is safe.
alter function public.recalc_guide_rating_totals() set search_path = '';
alter function public.tickets_track_lifecycle() set search_path = '';
alter function public.tickets_track_resolution() set search_path = '';
alter function public.tickets_guard_resolution_columns() set search_path = '';
alter function public.ticket_system_events_immutable() set search_path = '';
alter function public.prevent_knowledge_revision_mutation() set search_path = '';
alter function public.attachment_events_immutable() set search_path = '';
alter function public.autonomy_rows_immutable() set search_path = '';
alter function public.autonomy_runs_guard() set search_path = '';
alter function public.resolution_runs_guard_transition() set search_path = '';
alter function public.shadow_decisions_review_only() set search_path = '';
alter function public.pilot_reviews_review_only() set search_path = '';
alter function public.identity_bindings_immutable() set search_path = '';
alter function public.research_queries_immutable() set search_path = '';
alter function public.research_sources_immutable() set search_path = '';
alter function public.guard_organization_key_updates() set search_path = '';
alter function public.device_diagnostics_append_only() set search_path = '';
alter function public.device_shadow_review_only() set search_path = '';
alter function public.device_jobs_terminal_immutable() set search_path = '';
alter function public.record_exclusions_append_only() set search_path = '';
alter function public.agent_steps_immutable() set search_path = '';
alter function public.agent_sessions_terminal_immutable() set search_path = '';
alter function public.capability_autonomy_outcomes_immutable() set search_path = '';
alter function public.capability_autonomy_transitions_immutable() set search_path = '';
alter function public.tickets_guard_delete() set search_path = '';
alter function public.answer_engine_append_only() set search_path = '';
alter function public.answer_engine_feedback_owner_check() set search_path = '';
-- accept_invitation calls digest(), which Supabase installs in the
-- extensions schema; with search_path = public the call cannot resolve.
alter function public.accept_invitation(text) set search_path = public, extensions;

-- 2. Trigger functions run from their triggers only; nobody calls them.
revoke execute on function public.recalc_guide_rating_totals() from public, anon, authenticated;
revoke execute on function public.tickets_track_lifecycle() from public, anon, authenticated;
revoke execute on function public.tickets_track_resolution() from public, anon, authenticated;
revoke execute on function public.tickets_guard_resolution_columns() from public, anon, authenticated;
revoke execute on function public.ticket_system_events_immutable() from public, anon, authenticated;
revoke execute on function public.prevent_knowledge_revision_mutation() from public, anon, authenticated;
revoke execute on function public.attachment_events_immutable() from public, anon, authenticated;
revoke execute on function public.autonomy_rows_immutable() from public, anon, authenticated;
revoke execute on function public.autonomy_runs_guard() from public, anon, authenticated;
revoke execute on function public.resolution_runs_guard_transition() from public, anon, authenticated;
revoke execute on function public.shadow_decisions_review_only() from public, anon, authenticated;
revoke execute on function public.pilot_reviews_review_only() from public, anon, authenticated;
revoke execute on function public.identity_bindings_immutable() from public, anon, authenticated;
revoke execute on function public.research_queries_immutable() from public, anon, authenticated;
revoke execute on function public.research_sources_immutable() from public, anon, authenticated;
revoke execute on function public.guard_organization_key_updates() from public, anon, authenticated;
revoke execute on function public.device_diagnostics_append_only() from public, anon, authenticated;
revoke execute on function public.device_shadow_review_only() from public, anon, authenticated;
revoke execute on function public.device_jobs_terminal_immutable() from public, anon, authenticated;
revoke execute on function public.record_exclusions_append_only() from public, anon, authenticated;
revoke execute on function public.agent_steps_immutable() from public, anon, authenticated;
revoke execute on function public.agent_sessions_terminal_immutable() from public, anon, authenticated;
revoke execute on function public.capability_autonomy_outcomes_immutable() from public, anon, authenticated;
revoke execute on function public.capability_autonomy_transitions_immutable() from public, anon, authenticated;
revoke execute on function public.tickets_guard_delete() from public, anon, authenticated;
revoke execute on function public.answer_engine_append_only() from public, anon, authenticated;
revoke execute on function public.answer_engine_feedback_owner_check() from public, anon, authenticated;
revoke execute on function public.tickets_log_events() from public, anon, authenticated;
revoke execute on function public.tickets_guard_ai_resolution() from public, anon, authenticated;
revoke execute on function public.enforce_org_research_vendor_domain_limit() from public, anon, authenticated;
revoke execute on function public.prevent_staff_caller_verification_mutation() from public, anon, authenticated;
revoke execute on function public.org_action_policy_events_immutable() from public, anon, authenticated;
revoke execute on function public.audit_chain_anchors_immutable() from public, anon, authenticated;
revoke execute on function public.audit_chain_before_insert() from public, anon, authenticated;

-- 3. SECURITY DEFINER RPCs. Signed-in requesters call these; each checks
--    auth.uid() (and org membership via the ticket's owner) inside. The
--    is_org_* helpers back RLS policies for signed-in users only.
revoke execute on function public.confirm_ticket_resolved(uuid) from public, anon;
grant execute on function public.confirm_ticket_resolved(uuid) to authenticated;
revoke execute on function public.escalate_ticket(uuid, text) from public, anon;
grant execute on function public.escalate_ticket(uuid, text) to authenticated;
revoke execute on function public.user_verify_ticket(uuid, boolean) from public, anon;
grant execute on function public.user_verify_ticket(uuid, boolean) to authenticated;
revoke execute on function public.handoff_ticket(uuid, text, text) from public, anon;
grant execute on function public.handoff_ticket(uuid, text, text) to authenticated;
revoke execute on function public.record_ai_attempt_failed(uuid) from public, anon;
grant execute on function public.record_ai_attempt_failed(uuid) to authenticated;
revoke execute on function public.user_reopen_ticket(uuid, text) from public, anon;
grant execute on function public.user_reopen_ticket(uuid, text) to authenticated;
revoke execute on function public.user_rate_ticket(uuid, integer, text) from public, anon;
grant execute on function public.user_rate_ticket(uuid, integer, text) to authenticated;
revoke execute on function public.record_step_outcome(uuid, text, integer, text) from public, anon;
grant execute on function public.record_step_outcome(uuid, text, integer, text) to authenticated;
revoke execute on function public.accept_invitation(text) from public, anon;
grant execute on function public.accept_invitation(text) to authenticated;
revoke execute on function public.claim_domain_membership() from public, anon;
grant execute on function public.claim_domain_membership() to authenticated;
revoke execute on function public.is_org_member(uuid) from public, anon;
grant execute on function public.is_org_member(uuid) to authenticated;
revoke execute on function public.is_org_staff(uuid) from public, anon;
grant execute on function public.is_org_staff(uuid) to authenticated;
revoke execute on function public.is_org_admin(uuid) from public, anon;
grant execute on function public.is_org_admin(uuid) to authenticated;

-- 4. Server-only SECURITY DEFINER functions: the service-role client only.
revoke execute on function public.operations_traffic_snapshot() from public, anon, authenticated;
grant execute on function public.operations_traffic_snapshot() to service_role;
revoke execute on function public.analytics_retention_rollup() from public, anon, authenticated;
grant execute on function public.analytics_retention_rollup() to service_role;
revoke execute on function public.admin_operations_metrics(uuid) from public, anon, authenticated;
grant execute on function public.admin_operations_metrics(uuid) to service_role;
revoke execute on function public.admin_resolution_metrics(uuid) from public, anon, authenticated;
grant execute on function public.admin_resolution_metrics(uuid) to service_role;
revoke execute on function public.admin_workflow_metrics(uuid) from public, anon, authenticated;
grant execute on function public.admin_workflow_metrics(uuid) to service_role;
revoke execute on function public.approved_guide_slugs(uuid) from public, anon, authenticated;
grant execute on function public.approved_guide_slugs(uuid) to service_role;
revoke execute on function public.purge_expired_attachments() from public, anon, authenticated;
grant execute on function public.purge_expired_attachments() to service_role;
revoke execute on function public.lease_device_jobs(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.lease_device_jobs(uuid, integer, integer) to service_role;
revoke execute on function public.reclaim_expired_device_jobs(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.reclaim_expired_device_jobs(uuid, uuid, uuid) to service_role;
revoke execute on function public.cancel_device_job(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.cancel_device_job(uuid, uuid, uuid, text) to service_role;
revoke execute on function public.expire_device_jobs_for_device(uuid, uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.expire_device_jobs_for_device(uuid, uuid, uuid, text) to service_role;
revoke execute on function public.agent_org_cost_today(uuid) from public, anon, authenticated;
grant execute on function public.agent_org_cost_today(uuid) to service_role;
revoke execute on function public.answer_engine_consume_budget(uuid, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.answer_engine_consume_budget(uuid, integer, integer, integer) to service_role;
revoke execute on function public.audit_chain_rows(text, uuid, timestamptz, bigint, integer) from public, anon, authenticated;
grant execute on function public.audit_chain_rows(text, uuid, timestamptz, bigint, integer) to service_role;

-- 5. Policies that call is_org_* had no role, so they also ran for anon.
--    anon can never satisfy them (auth.uid() is null); scoping them to
--    authenticated keeps anon reads returning no rows instead of failing
--    now that anon cannot execute is_org_*.
alter policy "Members can view their organization" on public.organizations to authenticated;
alter policy "Org admins read domains" on public.organization_domains to authenticated;
alter policy "Org admins read invitations" on public.organization_invitations to authenticated;
alter policy "Org admins read members" on public.organization_members to authenticated;
alter policy "Org members read org tickets" on public.tickets to authenticated;
alter policy "Org members read ticket events" on public.ticket_events to authenticated;
alter policy "Organization members read comments" on public.ticket_comments to authenticated;
alter policy "Organization members read actions" on public.ticket_actions to authenticated;
alter policy "Organization members read system events" on public.ticket_system_events to authenticated;
alter policy "Organization members read attachment policies" on public.attachment_policies to authenticated;
alter policy "Organization members read attachments" on public.ticket_attachments to authenticated;
alter policy "Organization members read attachment events" on public.attachment_events to authenticated;
alter policy "Organization members read step outcomes" on public.ticket_step_outcomes to authenticated;
alter policy "Organization members read organization policies" on public.organization_policies to authenticated;
alter policy "Organization members read investigations" on public.ticket_investigations to authenticated;
alter policy "Organization members read turns" on public.ticket_investigation_turns to authenticated;
alter policy "Organization members read knowledge drafts" on public.knowledge_drafts to authenticated;
alter policy "Organization members read knowledge health findings" on public.knowledge_health_findings to authenticated;
alter policy "Organization admins read learning events" on public.knowledge_learning_events to authenticated;
alter policy "Staff read resolution runs" on public.resolution_runs to authenticated;
alter policy "Staff read resolution steps" on public.resolution_steps to authenticated;
alter policy "Staff read resolution events" on public.resolution_events to authenticated;
alter policy "Staff read policy decisions" on public.policy_decisions to authenticated;
alter policy "Staff read capability executions" on public.capability_executions to authenticated;
alter policy "Staff read verification results" on public.verification_results to authenticated;
alter policy "Staff read approval requests" on public.approval_requests to authenticated;
alter policy "Staff read rollback runs" on public.rollback_runs to authenticated;
alter policy "Staff read organization kill switches" on public.ai_kill_switches to authenticated;
alter policy "Staff read autonomy policies" on public.organization_autonomy_policies to authenticated;
alter policy "Staff read capability breakers" on public.capability_breakers to authenticated;
alter policy "Organization staff read caller verifications" on public.staff_caller_verifications to authenticated;
alter policy "Organization members read knowledge guide verifications" on public.knowledge_guide_verifications to authenticated;
alter policy "Organization members read ticket route events" on public.ticket_route_events to authenticated;

alter policy "device_consent_policies_admin" on public.device_consent_policies to authenticated;
alter policy "device_diagnostics_staff" on public.device_diagnostics to authenticated;
alter policy "device_enrollment_tokens_staff" on public.device_enrollment_tokens to authenticated;
alter policy "device_jobs_admin_cancel" on public.device_jobs to authenticated;
alter policy "device_jobs_staff" on public.device_jobs to authenticated;
alter policy "device_shadow_admin_review" on public.device_shadow_actions to authenticated;
alter policy "device_shadow_staff" on public.device_shadow_actions to authenticated;
alter policy "devices_staff" on public.devices to authenticated;
alter policy "identity_bindings_staff_read" on public.identity_bindings to authenticated;
alter policy "knowledge_draft_clusters_member_select" on public.knowledge_draft_clusters to authenticated;
alter policy "organization_connectors_admin" on public.organization_connectors to authenticated;
alter policy "pilot_reviews_staff_read" on public.pilot_reviews to authenticated;
alter policy "record_exclusions_staff_read" on public.record_exclusions to authenticated;
alter policy "shadow_decisions_staff_read" on public.shadow_decisions to authenticated;

-- Rollback (owner only, restores the advisor warnings):
-- grant execute on function public.is_org_member(uuid) to anon;  -- etc.
-- alter function public.<name>() reset search_path;
-- alter policy "<name>" on public.<table> to public;

do $$ begin if to_regprocedure('public.app_sql_ledger_record(text,text)') is not null then perform public.app_sql_ledger_record('db-security-hardening.sql', 'sha256:57119ee74273b0d6e59edac9cf1e7481bf9f732e69a815e45cb8be8ab955a64c'); end if; end $$; -- sql-ledger:self
