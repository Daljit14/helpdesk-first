import { createHash } from "node:crypto";
import { authRequest, type SessionCookie } from "./auth-http";
import { seal, unseal } from "./sealed";

export const SESSION_COOKIE = "hd_session";
/** Sign-up session held back until the emailed code is entered. */
export const PENDING_COOKIE = "hd_pending";
export const OAUTH_COOKIE = "hd_oauth";
export const RECOVERY_COOKIE = "hd_recovery";

export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
export const SHORT_TTL_SECONDS = 60 * 60;
const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;
const CACHE_MS = 30_000;
const CACHE_LIMIT = 500;

export type SignInMethod = "password" | "oauth";
export type StoredSession = {
  cookie: SessionCookie;
  method: SignInMethod;
  /** When this app last renewed its own cookie. */
  at: number;
};

export type LiveSession = {
  backendUserId: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  sessionId: string;
  /** Epoch seconds of the sign-in itself, not of a renewal. */
  signedInAt: number;
  jwt: string;
};

export function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge,
  };
}

export function sealSession(
  cookie: SessionCookie,
  method: SignInMethod,
  purpose: "session" | "pending" = "session"
): string {
  const stored: StoredSession = { cookie, method, at: Date.now() };
  return seal(
    purpose,
    stored,
    purpose === "session" ? SESSION_TTL_SECONDS : SHORT_TTL_SECONDS
  );
}

export function readSession(
  value: string | undefined,
  purpose: "session" | "pending" = "session"
): StoredSession | null {
  return unseal<StoredSession>(purpose, value);
}

const cache = new Map<string, { until: number; live: LiveSession }>();
const cacheKey = (cookie: SessionCookie) =>
  createHash("sha256").update(cookie).digest("hex");

export function forgetSession(cookie: SessionCookie): void {
  cache.delete(cacheKey(cookie));
}

/**
 * Asks the sign-in service whether the session is alive and gets the token the
 * Data API needs. Kept for 30 seconds, so a revoked session ends within that.
 */
export async function loadLiveSession(
  cookie: SessionCookie
): Promise<LiveSession | null> {
  const key = cacheKey(cookie);
  const hit = cache.get(key);
  if (hit && hit.until > Date.now()) return hit.live;
  cache.delete(key);

  const [session, token] = await Promise.all([
    authRequest("GET", "/get-session", { session: cookie }),
    authRequest("GET", "/token", { session: cookie }),
  ]);
  const user = session.body?.user as Record<string, unknown> | undefined;
  const record = session.body?.session as Record<string, unknown> | undefined;
  const jwt = token.body?.token;
  if (
    !session.ok ||
    !token.ok ||
    typeof jwt !== "string" ||
    typeof user?.id !== "string" ||
    typeof user.email !== "string" ||
    typeof record?.id !== "string"
  ) {
    return null;
  }
  const live: LiveSession = {
    backendUserId: user.id,
    email: user.email,
    emailVerified: user.emailVerified === true,
    name: typeof user.name === "string" ? user.name : null,
    sessionId: record.id,
    signedInAt: Math.floor(Date.parse(String(record.createdAt)) / 1000) || 0,
    jwt,
  };
  if (cache.size >= CACHE_LIMIT) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, { until: Date.now() + CACHE_MS, live });
  return live;
}

/**
 * Renews a day-old cookie, or reports that its session has ended. Returns null
 * when there is nothing to do, which is almost every request.
 */
export async function renewSession(
  value: string | undefined
): Promise<{ set: string } | { clear: true } | null> {
  if (!value) return null;
  const stored = readSession(value);
  if (!stored) return { clear: true };
  if (Date.now() - stored.at < REFRESH_AFTER_MS) return null;
  const response = await authRequest("GET", "/get-session", {
    session: stored.cookie,
  });
  // An outage must not sign people out.
  if (response.status === 0 || response.status >= 500) return null;
  if (!response.ok || !response.body?.session) return { clear: true };
  return { set: sealSession(stored.cookie, stored.method) };
}
