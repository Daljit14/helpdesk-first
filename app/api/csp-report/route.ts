import { createRateLimiter, getClientIp } from "@/lib/ai/rate-limit";

const MAX_BODY_BYTES = 16_384;
const limiter = createRateLimiter(
  { windowMs: 60_000, maxRequests: 30 },
  "csp-report"
);

const text = (value: unknown) => (typeof value === "string" ? value : "");

/** Origin only: a blocked URL can carry tokens in its path or query. */
function blockedSource(value: string): string {
  try {
    const url = new URL(value);
    return url.origin === "null" ? url.protocol : url.origin;
  } catch {
    // Keywords such as "inline" and "eval".
    return value.replace(/[^a-z-]/gi, "").slice(0, 40);
  }
}

/** First path segment only: later ones can hold ticket ids or tokens. */
function pageArea(value: string): string {
  try {
    const segment = new URL(value).pathname.split("/")[1] ?? "";
    return `/${segment.replace(/[^\w-]/g, "").slice(0, 40)}`;
  } catch {
    return "unknown";
  }
}

/** Receives browser CSP reports. Public, so it only logs a scrubbed line. */
export async function POST(request: Request) {
  const { allowed } = await limiter.check(getClientIp(request));
  if (!allowed) return new Response(null, { status: 429 });
  if (Number(request.headers.get("content-length")) > MAX_BODY_BYTES)
    return new Response(null, { status: 413 });

  let report: Record<string, unknown> | undefined;
  try {
    const body = await request.text();
    if (body.length > MAX_BODY_BYTES)
      return new Response(null, { status: 413 });
    const parsed = JSON.parse(body) as Record<string, unknown> | null;
    const candidate = parsed?.["csp-report"];
    if (candidate && typeof candidate === "object")
      report = candidate as Record<string, unknown>;
  } catch {}
  if (!report) return new Response(null, { status: 400 });

  console.warn(
    JSON.stringify({
      event: "csp_violation",
      directive: (
        text(report["effective-directive"]) ||
        text(report["violated-directive"])
      )
        .replace(/[^a-z-]/gi, "")
        .slice(0, 40),
      blocked: blockedSource(text(report["blocked-uri"])),
      page: pageArea(text(report["document-uri"])),
    })
  );
  return new Response(null, { status: 204 });
}
