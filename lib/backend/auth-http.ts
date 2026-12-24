import { requireBackendConfig } from "./config";

/** The sign-in service's session cookie, as `name=value` with the value encoded. */
export type SessionCookie = string;

export type AuthResponse = {
  ok: boolean;
  status: number;
  body: Record<string, unknown> | null;
  code: string | null;
  /** Session cookie this response set, if any. */
  session: SessionCookie | null;
  /** Raw Set-Cookie lines, needed to finish an OAuth flow. */
  setCookies: string[];
};

const SESSION_HEADER = "X-AmplifyGen3-Session";
const SET_SESSION_HEADER = "X-AmplifyGen3-Set-Session";
const TIMEOUT_MS = 9_000;

function cookieLines(headers: Headers): string[] {
  const viaHeader = headers.get(SET_SESSION_HEADER);
  if (viaHeader) {
    try {
      const lines: unknown = JSON.parse(viaHeader);
      if (Array.isArray(lines)) {
        return lines.filter((line): line is string => typeof line === "string");
      }
    } catch {
      return [];
    }
  }
  return headers.getSetCookie();
}

/** Takes the session cookie that has a value; the backend also clears stale ones. */
export function sessionCookieFrom(lines: string[]): SessionCookie | null {
  for (const line of lines) {
    const pair = line.split(";")[0].trim();
    const separator = pair.indexOf("=");
    if (separator < 0) continue;
    if (
      pair.slice(0, separator).endsWith("amplifygen3.session_token") &&
      pair.length > separator + 1
    ) {
      return pair;
    }
  }
  return null;
}

/**
 * Calls the sign-in service. `jar` switches to its header-based session mode,
 * which OAuth needs because the provider returns to the backend's own host.
 */
export async function authRequest(
  method: "GET" | "POST",
  path: string,
  options: {
    body?: Record<string, unknown>;
    session?: SessionCookie | null;
    jar?: string;
    headers?: Record<string, string>;
  } = {}
): Promise<AuthResponse> {
  const { url, publishableKey } = requireBackendConfig();
  const headers: Record<string, string> = {
    apikey: publishableKey,
    origin: new URL(url).origin,
    ...options.headers,
  };
  if (options.body) headers["content-type"] = "application/json";
  if (options.jar !== undefined) headers[SESSION_HEADER] = options.jar;
  else if (options.session) headers.cookie = options.session;

  let response: Response;
  try {
    response = await fetch(`${url}/auth${path}`, {
      method,
      headers,
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch {
    return {
      ok: false,
      status: 0,
      body: null,
      code: "UNREACHABLE",
      session: null,
      setCookies: [],
    };
  }
  const body = (await response.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  const setCookies = cookieLines(response.headers);
  return {
    ok: response.ok,
    status: response.status,
    body,
    code: typeof body?.code === "string" ? body.code : null,
    session: sessionCookieFrom(setCookies),
    setCookies,
  };
}
