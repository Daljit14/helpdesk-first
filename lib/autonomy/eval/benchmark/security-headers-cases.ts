/** Behavioural checks behind the `security_headers_present` gate. */
export const SECURITY_HEADER_CASE_IDS = [
  "headers_cover_every_path",
  "headers_hsts_two_years",
  "headers_nosniff_referrer_permissions",
  "headers_framing_denied",
  "headers_csp_enforced",
  "nonce_policy_blocks_inline_scripts",
  "nonce_is_unique_and_reaches_the_page",
  "nonce_report_off_by_default",
] as const;
