import { createHmac, timingSafeEqual } from "node:crypto";

export type EmailSuppression = {
  email: string;
  reason: "bounce" | "complaint";
  provider: "resend";
  provider_message_id: string | null;
  provider_event_id: string | null;
};

const TOLERANCE_SECONDS = 5 * 60;

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Resend signs webhooks with Svix: base64 HMAC-SHA256 over
 * `${svix-id}.${svix-timestamp}.${raw body}`, keyed with the base64 part of
 * the `whsec_` secret. The signature header may list several `v1,<sig>`.
 */
export function verifyResendWebhook({
  secret,
  id,
  timestamp,
  signature,
  body,
  nowMs = Date.now(),
}: {
  secret: string;
  id: string | null;
  timestamp: string | null;
  signature: string | null;
  body: string;
  nowMs?: number;
}): boolean {
  if (!secret || !id || !timestamp || !signature) return false;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds)) return false;
  if (Math.abs(nowMs / 1000 - seconds) > TOLERANCE_SECONDS) return false;
  const key = Buffer.from(
    secret.startsWith("whsec_") ? secret.slice("whsec_".length) : secret,
    "base64"
  );
  if (key.length === 0) return false;
  const expected = createHmac("sha256", key)
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64");
  return signature.split(" ").some((part) => {
    const [version, value] = part.split(",");
    return version === "v1" && !!value && safeEqual(value, expected);
  });
}

/**
 * Permanent bounces and spam complaints suppress the address; temporary,
 * transient and undetermined bounces do not. Other event types are ignored.
 */
export function suppressionsFromResendEvent(
  event: unknown,
  eventId: string | null
): EmailSuppression[] {
  if (!event || typeof event !== "object") return [];
  const { type, data } = event as {
    type?: unknown;
    data?: {
      email_id?: unknown;
      to?: unknown;
      bounce?: { type?: unknown } | null;
    } | null;
  };
  let reason: EmailSuppression["reason"];
  if (type === "email.complained") reason = "complaint";
  else if (type === "email.bounced") {
    const bounceType = data?.bounce?.type;
    if (typeof bounceType !== "string" || !/permanent|hard/i.test(bounceType))
      return [];
    reason = "bounce";
  } else return [];
  const recipients = Array.isArray(data?.to)
    ? data.to
    : typeof data?.to === "string"
      ? [data.to]
      : [];
  const emails = [
    ...new Set(
      recipients
        .filter((value): value is string => typeof value === "string")
        .map((value) => value.trim().toLowerCase())
        .filter((value) => value.includes("@"))
    ),
  ];
  return emails.map((email) => ({
    email,
    reason,
    provider: "resend",
    provider_message_id:
      typeof data?.email_id === "string" ? data.email_id : null,
    provider_event_id: eventId,
  }));
}
