/** Behavioural checks behind the `outbox_delivers_once` release gate. */
export const OUTBOX_DELIVERY_CASE_IDS = [
  "outbox_once_concurrent_dispatch",
  "outbox_once_retry_reuses_idempotency_key",
  "outbox_once_sent_not_resent",
  "outbox_once_permanent_failure_dead",
  "outbox_once_dedupe_keys_stable",
] as const;

/** Behavioural checks behind the `email_respects_preferences` release gate. */
export const EMAIL_PREFERENCE_CASE_IDS = [
  "email_prefs_enqueue_skips_disabled_email",
  "email_prefs_default_on",
  "email_prefs_dispatch_rechecks_opt_out",
  "email_prefs_suppressed_address_skipped",
  "email_prefs_push_unaffected_by_email_opt_out",
  "email_prefs_bounce_and_complaint_suppress",
  "email_prefs_webhook_requires_signature",
] as const;
