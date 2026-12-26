/**
 * Canonical apply order for every `supabase/*.sql` file: the order the files
 * were added, except that files added in October follow the 2026-10-29
 * production run (docs/PRODUCTION-ROADMAP-STATUS.md), with audit-chain last.
 * New SQL files are appended here (the ledger test fails until they are).
 */
export const SQL_APPLY_ORDER = [
  "schema.sql",
  "cloud-features.sql",
  "operations.sql",
  "admin-dashboard.sql",
  "resolution-tracking.sql",
  "ticket-workflow.sql",
  "user-ticket-portal.sql",
  "knowledge-governance.sql",
  "secure-attachments.sql",
  "wave-1-2-remediation.sql",
  "wave-3-organizations.sql",
  "notifications-sla.sql",
  "ai-telemetry-invalid.sql",
  "investigation.sql",
  "investigation-step-policy.sql",
  "investigation-escalation.sql",
  "knowledge-learning.sql",
  "knowledge-health.sql",
  "knowledge-learning-candidates.sql",
  "autonomy-orchestrator.sql",
  "evidence-engine.sql",
  "capability-registry.sql",
  "autonomy-policy.sql",
  "autonomy-audit.sql",
  "autonomy-guardrails.sql",
  "autonomy-shadow.sql",
  "autonomy-pilot.sql",
  "security-hardening.sql",
  "autonomy-l1.sql",
  "research.sql",
  "data-protection.sql",
  "device-agent.sql",
  "device-jobs.sql",
  "record-exclusions.sql",
  "requester-agent.sql",
  "autonomy-ladder.sql",
  "requester-agent-vision.sql",
  "security-remediation-b1-b5.sql",
  "admin-database.sql",
  "agent-outcome-feedback.sql",
  "service-health.sql",
  "model-routing.sql",
  "org-environment-profile.sql",
  "diagnostic-sources.sql",
  "agent-user-steps.sql",
  "blast-radius.sql",
  "agent-reply-guard.sql",
  "agent-web-search.sql",
  "org-research-vendor-domains.sql",
  "identity-assurance.sql",
  "agent-taint.sql",
  "agent-session-abandon.sql",
  "answer-engine.sql",
  "knowledge-capture.sql",
  "research-reference-tier.sql",
  "identity-risk.sql",
  "org-action-policy.sql",
  "audit-chain.sql",
  "knowledge-freshness.sql",
  "sql-ledger.sql",
  "ticket-route-events.sql",
  "smart-intake-events.sql",
  "db-security-hardening.sql",
  "email-delivery.sql",
  "account-deletion.sql",
] as const;

/** Files from here on must end with a self-record line (`npm run sql-ledger -- stamp`). */
export const SELF_RECORD_FROM = "sql-ledger.sql";

/**
 * Files whose whole effect was later folded into an earlier file, so a fresh
 * database already shows them as applied once that earlier file has run.
 */
export const SUBSUMED_SQL_FILES: Record<string, string> = {
  "ai-telemetry-invalid.sql": "knowledge-governance.sql",
  "investigation-step-policy.sql": "investigation.sql",
};

export const requiresSelfRecord = (file: string) =>
  (SQL_APPLY_ORDER as readonly string[]).indexOf(file) >=
  (SQL_APPLY_ORDER as readonly string[]).indexOf(SELF_RECORD_FROM);
