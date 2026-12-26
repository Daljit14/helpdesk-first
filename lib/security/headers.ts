/**
 * Security headers shared by `next.config.ts` (static, enforced on every path)
 * and `proxy.ts` (per-request nonce policy). Keep this file free of imports:
 * the Next config loads it before the app is built.
 */
const CSP_REST = [
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://*.sentry.io https://challenges.cloudflare.com https://www.cloudflare.com https://cloudflare-dns.com https://dns.google https://api.pwnedpasswords.com",
  "frame-src https://challenges.cloudflare.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
];

/** React needs this for error stacks in development only. */
const devEval = () =>
  process.env.NODE_ENV !== "production" ? " 'unsafe-eval'" : "";

export const CSP_REPORT_PATH = "/api/csp-report";

export function securityHeaders(): { key: string; value: string }[] {
  return [
    {
      key: "Strict-Transport-Security",
      value: "max-age=63072000; includeSubDomains; preload",
    },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    {
      key: "Permissions-Policy",
      // The Toolkit's camera / microphone / display tests run on this origin,
      // so allow them for same-origin documents only (still denied to any
      // embedded third-party frame). `()` here silently breaks them.
      value:
        "camera=(self), microphone=(self), geolocation=(self), fullscreen=(self)",
    },
    { key: "X-Frame-Options", value: "DENY" },
    {
      key: "Content-Security-Policy",
      value: [
        "default-src 'self'",
        `script-src 'self' 'unsafe-inline'${devEval()} https://challenges.cloudflare.com`,
        ...CSP_REST,
      ].join("; "),
    },
  ];
}

/** Off by default. Reports what a nonce policy would block; blocks nothing. */
export const isCspNonceReportEnabled = () =>
  process.env.HELP_DESK_CSP_NONCE_REPORT_ENABLED === "true";

/** The stricter policy: only scripts carrying this request's nonce may run. */
export function nonceCsp(nonce: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${devEval()}`,
    "object-src 'none'",
    ...CSP_REST,
    `report-uri ${CSP_REPORT_PATH}`,
  ].join("; ");
}
