import { type NextRequest, NextResponse } from "next/server";
import {
  cookieOptions,
  renewSession,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
} from "@/lib/backend/session";
import { isSupabaseConfigured } from "./config";

const RESUME = "amplifygen3_resume";
const CODE = "amplifygen3_code";
const RETURN = "amplifygen3_return";
const CALLBACK_PATH = "/auth/callback";

/**
 * A Google or Microsoft sign-in comes back to the site root with a single-use
 * handle. Send it to the callback route, which is the only place it may go.
 */
export function oauthReturn(request: NextRequest): NextResponse | null {
  const url = request.nextUrl;
  if (url.pathname !== "/") return null;
  const resume = url.searchParams.get(RESUME);
  const code = url.searchParams.get(CODE);
  if (!resume && !code) return null;
  const target = new URL(CALLBACK_PATH, request.url);
  try {
    const back = new URL(
      Buffer.from(url.searchParams.get(RETURN) ?? "", "base64url").toString(),
      request.url
    );
    const next = back.searchParams.get("next");
    if (
      back.origin === target.origin &&
      back.pathname === CALLBACK_PATH &&
      next
    ) {
      target.searchParams.set("next", next);
    }
  } catch {
    // No usable return path: the callback uses its default.
  }
  target.searchParams.set("code", resume ? `resume.${resume}` : `code.${code}`);
  return NextResponse.redirect(target);
}

export async function updateSession(request: NextRequest) {
  if (!isSupabaseConfigured()) return NextResponse.next();
  const returned = oauthReturn(request);
  if (returned) return returned;

  const change = await renewSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!change) return NextResponse.next();
  const value = "set" in change ? change.set : "";
  if (value) request.cookies.set(SESSION_COOKIE, value);
  else request.cookies.delete(SESSION_COOKIE);
  const response = NextResponse.next({ request: { headers: request.headers } });
  response.cookies.set(
    SESSION_COOKIE,
    value,
    cookieOptions(value ? SESSION_TTL_SECONDS : 0)
  );
  return response;
}
