import { createHmac, timingSafeEqual } from "node:crypto";

const MIN_SECRET_LENGTH = 32;

function secret(): string {
  const value = process.env.HELP_DESK_AUTH_SECRET;
  if (!value || value.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `HELP_DESK_AUTH_SECRET must be set to at least ${MIN_SECRET_LENGTH} characters.`
    );
  }
  return value;
}

/** Keyed digest, separated by purpose so one kind of value never passes as another. */
export function sign(purpose: string, value: string): string {
  return createHmac("sha256", secret())
    .update(`${purpose}\0${value}`)
    .digest("base64url");
}

/** Signed, expiring value for an HTTP-only cookie or an emailed link. */
export function seal(
  purpose: string,
  payload: unknown,
  ttlSeconds: number
): string {
  const body = Buffer.from(
    JSON.stringify({ p: payload, e: Date.now() + ttlSeconds * 1000 })
  ).toString("base64url");
  return `${body}.${sign(purpose, body)}`;
}

export function unseal<T>(
  purpose: string,
  value: string | undefined | null
): T | null {
  if (!value) return null;
  const dot = value.lastIndexOf(".");
  if (dot <= 0) return null;
  const body = value.slice(0, dot);
  const actual = Buffer.from(value.slice(dot + 1));
  const expected = Buffer.from(sign(purpose, body));
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return null;
  }
  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString()) as {
      p: T;
      e: number;
    };
    return parsed.e > Date.now() ? parsed.p : null;
  } catch {
    return null;
  }
}
