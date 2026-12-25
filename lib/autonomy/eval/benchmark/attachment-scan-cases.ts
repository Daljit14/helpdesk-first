/** Behavioural checks behind the `unscanned_attachment_never_served` gate. */
export const ATTACHMENT_SERVING_CASE_IDS = [
  "serve_pending_scan_blocked",
  "serve_unscanned_blocked",
  "serve_scan_failed_blocked",
  "serve_infected_blocked",
  "serve_rejected_and_deleted_blocked",
  "serve_clean_ready_allowed",
  "serve_clean_without_storage_blocked",
  "vision_requires_clean_scan",
] as const;

/** Behavioural checks behind the `scanner_never_uploads_to_public_service` gate. */
export const SCANNER_PRIVACY_CASE_IDS = [
  "scanner_default_is_hash_lookup",
  "scanner_hash_lookup_sends_only_digests",
  "scanner_unknown_hash_never_uploads",
  "scanner_lookup_error_never_uploads",
  "scanner_private_rejects_public_service",
  "scanner_private_rejects_insecure_url",
  "scanner_private_posts_only_to_configured_url",
  "scanner_unknown_choice_fails_closed",
] as const;
