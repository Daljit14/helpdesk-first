import type { NextConfig } from "next";
import { withSentryConfig } from "@sentry/nextjs";

// Browsers upload attachments straight to the private S3 bucket.
const uploadOrigin = process.env.BUCKET_NAME
  ? ` https://${process.env.BUCKET_NAME}.s3.${process.env.BUCKET_REGION || "us-east-1"}.amazonaws.com https://${process.env.BUCKET_NAME}.s3.amazonaws.com`
  : "";

const nextConfig: NextConfig = {
  // Tells browser code whether accounts exist, without exposing the backend.
  env: {
    NEXT_PUBLIC_ACCOUNTS_ENABLED: process.env.AMPLIFY_BACKEND_URL ? "true" : "",
  },
  distDir: process.env.HELP_DESK_NEXT_DIST_DIR || ".next",
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          { key: "X-Content-Type-Options", value: "nosniff" },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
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
              `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV !== "production" ? " 'unsafe-eval'" : ""} https://challenges.cloudflare.com`,
              "style-src 'self' 'unsafe-inline'",
              "img-src 'self' data: blob: https:",
              "font-src 'self' data:",
              `connect-src 'self'${uploadOrigin} https://*.sentry.io https://challenges.cloudflare.com https://www.cloudflare.com https://cloudflare-dns.com https://dns.google https://api.pwnedpasswords.com`,
              "frame-src https://challenges.cloudflare.com",
              "frame-ancestors 'none'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join("; "),
          },
        ],
      },
    ];
  },
};

export default process.env.SENTRY_AUTH_TOKEN
  ? withSentryConfig(nextConfig, {
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      silent: true,
      widenClientFileUpload: true,
      disableLogger: true,
    })
  : nextConfig;
