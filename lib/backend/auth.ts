import { randomBytes, randomInt, createHash } from "node:crypto";
import { createServerAdmin } from "@aws-amplifygen3/auth-js/server";
import { sendEmail } from "@/lib/notifications/email";
import {
  createAccount,
  findAccountByBackendId,
  findAccountByEmail,
  isBanned,
  toUser,
  updateAccount,
  type AccountRow,
} from "./accounts";
import { authRequest, type SessionCookie } from "./auth-http";
import { verifyCaptcha } from "./captcha";
import { requireBackendConfig } from "./config";
import { createServiceClient } from "./data";
import { seal, sign, unseal } from "./sealed";
import {
  cookieOptions,
  forgetSession,
  loadLiveSession,
  OAUTH_COOKIE,
  PENDING_COOKIE,
  readSession,
  RECOVERY_COOKIE,
  sealSession,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  SHORT_TTL_SECONDS,
  type LiveSession,
  type SignInMethod,
} from "./session";
import type { BackendError, User } from "./types";

/** The part of Next's cookie store this module needs. */
export type CookieJar = {
  get(name: string): { value: string } | undefined;
  set(
    name: string,
    value: string,
    options: ReturnType<typeof cookieOptions>
  ): unknown;
};

type AppSession = { user: User; live: LiveSession; method: SignInMethod };
type OAuthFlow = { verifier: string; state: string; provider: string };
type Recovery = { userId: string; token: string };

const CODE_TTL_SECONDS = 60 * 60;
const RESET_LINK_TTL_SECONDS = 60 * 60;

const fail = (message: string, code?: string): BackendError => ({
  message,
  ...(code ? { code } : {}),
});
const CAPTCHA_ERROR = fail("captcha verification failed", "captcha_failed");
const BAD_LOGIN = fail("Invalid login credentials", "invalid_credentials");
const NOT_CONFIRMED = fail("Email not confirmed", "email_not_confirmed");

function identities() {
  return createServerAdmin({ baseUrl: `${requireBackendConfig().url}/auth` });
}

const codeHash = (userId: string, code: string) =>
  sign("email-code", `${userId}:${code}`);

/** True when a new code went out; false inside the one-minute gap. */
async function sendConfirmationCode(account: AccountRow): Promise<boolean> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  const { data, error } = await createServiceClient().rpc("issue_email_code", {
    p_user_id: account.id,
    p_code_hash: codeHash(account.id, code),
    p_ttl_seconds: CODE_TTL_SECONDS,
  });
  if (error) throw new Error(error.message);
  if (data !== true) return false;
  const result = await sendEmail({
    to: account.email,
    subject: `${code} is your HelpDesk First code`,
    text: `Your HelpDesk First verification code is ${code}.\n\nIt works for 1 hour. If you didn't sign up, ignore this email.`,
  });
  if (!result.ok) throw new Error(result.error ?? "email failed");
  return true;
}

async function discardLegacyPassword(userId: string): Promise<void> {
  const { error } = await createServiceClient().rpc("discard_legacy_password", {
    p_user_id: userId,
  });
  if (error) throw new Error(error.message);
}

export function createServerAuthClient(jar: CookieJar) {
  let loaded: Promise<AppSession | null> | undefined;

  const setCookie = (name: string, value: string, maxAge: number) => {
    try {
      jar.set(name, value, cookieOptions(maxAge));
    } catch {
      // A Server Component can't set cookies; proxy.ts renews sessions.
    }
  };
  const clearCookie = (name: string) => setCookie(name, "", 0);

  async function load(): Promise<AppSession | null> {
    const stored = readSession(jar.get(SESSION_COOKIE)?.value);
    if (!stored) return null;
    const live = await loadLiveSession(stored.cookie);
    if (!live) return null;
    const account = await findAccountByBackendId(live.backendUserId);
    if (!account?.email_confirmed_at || isBanned(account)) return null;
    return { user: toUser(account), live, method: stored.method };
  }
  const current = () => (loaded ??= load());

  function start(cookie: SessionCookie, method: SignInMethod) {
    setCookie(SESSION_COOKIE, sealSession(cookie, method), SESSION_TTL_SECONDS);
    clearCookie(PENDING_COOKIE);
    loaded = undefined;
  }
  async function end(cookie: SessionCookie) {
    forgetSession(cookie);
    await authRequest("POST", "/sign-out", { session: cookie, body: {} });
  }

  async function passwordSignIn(email: string, password: string) {
    return authRequest("POST", "/sign-in/email", { body: { email, password } });
  }

  /** First sign-in after the move: check the old hash once, then retire it. */
  async function adoptLegacyPassword(
    email: string,
    password: string
  ): Promise<boolean> {
    const { data, error } = await createServiceClient().rpc(
      "verify_legacy_password",
      { p_email: email, p_password: password }
    );
    if (error || typeof data !== "string") return false;
    const account = await findAccountByEmail(email);
    if (!account?.backend_user_id || account.id !== data) return false;
    const result = await identities().setUserPassword({
      userId: account.backend_user_id,
      newPassword: password,
    });
    if (result.error) {
      console.error("password adoption failed", result.error.code);
      return false;
    }
    await discardLegacyPassword(account.id);
    return true;
  }

  return {
    /** Token for the Data API, or null when signed out. */
    async accessToken(): Promise<string | null> {
      return (await current())?.live.jwt ?? null;
    },

    async getUser(): Promise<{
      data: { user: User | null };
      error: BackendError | null;
    }> {
      const session = await current();
      return session
        ? { data: { user: session.user }, error: null }
        : { data: { user: null }, error: fail("Auth session missing!") };
    },

    async getClaims(): Promise<{
      data: { claims: Record<string, unknown> } | null;
      error: BackendError | null;
    }> {
      const session = await current();
      if (!session) return { data: null, error: fail("Auth session missing!") };
      return {
        data: {
          claims: {
            sub: session.user.id,
            email: session.user.email,
            session_id: session.live.sessionId,
            // No second factor is offered, so nothing may claim one.
            aal: "aal1",
            amr: [
              { method: session.method, timestamp: session.live.signedInAt },
            ],
            app_metadata: session.user.app_metadata,
          },
        },
        error: null,
      };
    },

    mfa: {
      async getAuthenticatorAssuranceLevel(): Promise<{
        data: { currentLevel: "aal1" | "aal2" | null };
        error: null;
      }> {
        const session = await current();
        return { data: { currentLevel: session ? "aal1" : null }, error: null };
      },
    },

    async signUp(input: {
      email: string;
      password: string;
      options?: { data?: Record<string, unknown>; captchaToken?: string };
    }): Promise<{
      data: { user: User | null; session: null };
      error: BackendError | null;
    }> {
      const none = { user: null, session: null };
      if (!(await verifyCaptcha(input.options?.captchaToken)))
        return { data: none, error: CAPTCHA_ERROR };
      const email = input.email.trim().toLowerCase();
      try {
        let account = await findAccountByEmail(email);
        // Same answer as for a new address, so sign-up never reveals accounts.
        if (account?.email_confirmed_at) return { data: none, error: null };
        const metadata = input.options?.data ?? {};
        if (account?.backend_user_id) {
          const changed = await identities().setUserPassword({
            userId: account.backend_user_id,
            newPassword: input.password,
          });
          if (changed.error)
            return { data: none, error: fail(changed.error.message) };
          await discardLegacyPassword(account.id);
          account = await updateAccount(account.id, {
            raw_user_meta_data: metadata,
          });
        } else {
          const created = await identities().createUser({
            email,
            password: input.password,
            name:
              typeof metadata.full_name === "string" && metadata.full_name
                ? metadata.full_name
                : email.split("@")[0],
            data: { emailVerified: false },
          });
          if (created.error || !created.data.user) {
            return {
              data: none,
              error: fail(created.error?.message ?? "Sign up failed."),
            };
          }
          account = await createAccount({
            backendUserId: created.data.user.id,
            email,
            confirmed: false,
            provider: "email",
            metadata,
          });
        }
        await sendConfirmationCode(account);
        const signedIn = await passwordSignIn(email, input.password);
        if (signedIn.session) {
          setCookie(
            PENDING_COOKIE,
            sealSession(signedIn.session, "password", "pending"),
            SHORT_TTL_SECONDS
          );
        }
        return { data: { user: toUser(account), session: null }, error: null };
      } catch (error) {
        console.error("sign up failed", error);
        return {
          data: none,
          error: fail("Could not create the account. Please try again."),
        };
      }
    },

    async verifyOtp(input: {
      email: string;
      token: string;
      type: "signup";
    }): Promise<{ data: { user: User | null }; error: BackendError | null }> {
      const invalid = {
        data: { user: null },
        error: fail("Token has expired or is invalid", "otp_expired"),
      };
      const account = await findAccountByEmail(input.email);
      if (!account || account.email_confirmed_at) return invalid;
      const { data, error } = await createServiceClient().rpc(
        "confirm_email_code",
        {
          p_user_id: account.id,
          p_code_hash: codeHash(account.id, input.token),
        }
      );
      if (error || data !== true) return invalid;
      if (account.backend_user_id) {
        await identities().updateUser({
          userId: account.backend_user_id,
          data: { emailVerified: true },
        });
      }
      // Sign in only the browser that started this sign-up.
      const pending = readSession(jar.get(PENDING_COOKIE)?.value, "pending");
      if (pending) {
        forgetSession(pending.cookie);
        const live = await loadLiveSession(pending.cookie);
        if (live && live.backendUserId === account.backend_user_id) {
          start(pending.cookie, pending.method);
        }
      }
      const confirmed = await updateAccount(account.id, {
        last_sign_in_at: new Date().toISOString(),
      });
      return { data: { user: toUser(confirmed) }, error: null };
    },

    async resend(input: {
      type: "signup";
      email: string;
      options?: { captchaToken?: string };
    }): Promise<{ error: BackendError | null }> {
      const account = await findAccountByEmail(input.email);
      if (!account || account.email_confirmed_at) return { error: null };
      try {
        return (await sendConfirmationCode(account))
          ? { error: null }
          : { error: fail("Please wait before requesting another code.") };
      } catch (error) {
        console.error("confirmation email failed", error);
        return { error: fail("Could not send the code.") };
      }
    },

    async signInWithPassword(input: {
      email: string;
      password: string;
      options?: { captchaToken?: string };
    }): Promise<{ data: { user: User | null }; error: BackendError | null }> {
      const none = { user: null };
      if (!(await verifyCaptcha(input.options?.captchaToken)))
        return { data: none, error: CAPTCHA_ERROR };
      const email = input.email.trim().toLowerCase();
      let response = await passwordSignIn(email, input.password);
      if (!response.ok && response.code === "INVALID_EMAIL_OR_PASSWORD") {
        if (await adoptLegacyPassword(email, input.password)) {
          response = await passwordSignIn(email, input.password);
        }
      }
      if (!response.ok || !response.session) {
        return {
          data: none,
          error:
            response.status === 0 || response.status >= 500
              ? fail("Sign-in is unavailable.", "unavailable")
              : BAD_LOGIN,
        };
      }
      const live = await loadLiveSession(response.session);
      const account = live
        ? await findAccountByBackendId(live.backendUserId)
        : null;
      if (!account || isBanned(account)) {
        await end(response.session);
        return { data: none, error: BAD_LOGIN };
      }
      if (!account.email_confirmed_at) {
        setCookie(
          PENDING_COOKIE,
          sealSession(response.session, "password", "pending"),
          SHORT_TTL_SECONDS
        );
        return { data: none, error: NOT_CONFIRMED };
      }
      start(response.session, "password");
      const updated = await updateAccount(account.id, {
        last_sign_in_at: new Date().toISOString(),
      });
      return { data: { user: toUser(updated) }, error: null };
    },

    async signInWithOAuth(input: {
      provider: "google" | "azure";
      options: {
        redirectTo: string;
        scopes?: string;
        queryParams?: Record<string, string>;
      };
    }): Promise<{ data: { url: string | null }; error: BackendError | null }> {
      // The provider returns to the backend's host, which hands this app a
      // single-use handle at the site root (see proxy.ts). Only the browser
      // holding this cookie can spend it.
      const verifier = randomBytes(32).toString("base64url");
      const target = new URL(input.options.redirectTo);
      const landing = new URL("/", target.origin);
      landing.searchParams.set("amplifygen3_mode", "token");
      landing.searchParams.set(
        "amplifygen3_return",
        Buffer.from(`${target.pathname}${target.search}`).toString("base64url")
      );
      const response = await authRequest("POST", "/sign-in/social", {
        jar: "",
        headers: {
          "X-AmplifyGen3-Code-Challenge": createHash("sha256")
            .update(verifier)
            .digest("base64url"),
        },
        body: {
          provider: input.provider === "azure" ? "microsoft" : input.provider,
          callbackURL: landing.href,
          amplifygen3Resume: true,
          ...(input.options.scopes
            ? { scopes: input.options.scopes.split(" ") }
            : {}),
        },
      });
      const raw = response.body?.url;
      if (!response.ok || typeof raw !== "string") {
        return { data: { url: null }, error: fail("SSO is unavailable.") };
      }
      const state = response.setCookies
        .map((line) => line.split(";")[0].trim())
        .filter((pair) => /\.state$/.test(pair.split("=")[0]))
        .join("; ");
      const flow: OAuthFlow = { verifier, state, provider: input.provider };
      setCookie(OAUTH_COOKIE, seal("oauth", flow, 600), 600);
      const url = new URL(raw);
      for (const [key, value] of Object.entries(
        input.options.queryParams ?? {}
      )) {
        url.searchParams.set(key, value);
      }
      return { data: { url: url.href }, error: null };
    },

    /**
     * Finishes a redirect. `resume.` and `code.` end an OAuth sign-in;
     * `recovery.` opens the page for choosing a new password.
     */
    async exchangeCodeForSession(code: string): Promise<{
      data: { user: User | null };
      error: BackendError | null;
    }> {
      const none = { user: null };
      const [kind, ...rest] = code.split(".");
      const value = rest.join(".");
      const expired = fail("The link is invalid or has expired.");
      if (!value) return { data: none, error: expired };

      if (kind === "recovery") {
        const split = value.indexOf("~");
        const link = unseal<{ userId: string }>(
          "recovery-link",
          value.slice(0, split)
        );
        const token = value.slice(split + 1);
        if (split < 1 || !link || !token) return { data: none, error: expired };
        const recovery: Recovery = { userId: link.userId, token };
        setCookie(
          RECOVERY_COOKIE,
          seal("recovery", recovery, SHORT_TTL_SECONDS),
          SHORT_TTL_SECONDS
        );
        return { data: none, error: null };
      }

      const flow = unseal<OAuthFlow>("oauth", jar.get(OAUTH_COOKIE)?.value);
      clearCookie(OAUTH_COOKIE);
      if (!flow || (kind !== "resume" && kind !== "code"))
        return { data: none, error: expired };
      const response =
        kind === "resume"
          ? await authRequest("POST", "/token-mode/resume", {
              jar: flow.state,
              body: { handle: value },
            })
          : await authRequest("POST", "/token-mode/exchange", {
              jar: "",
              body: { code: value, verifier: flow.verifier },
            });
      if (!response.ok || !response.session)
        return { data: none, error: fail("Sign-in did not complete.") };
      const live = await loadLiveSession(response.session);
      if (!live) return { data: none, error: expired };

      const provider = flow.provider === "azure" ? "azure" : "google";
      let account = await findAccountByBackendId(live.backendUserId);
      account ??= await createAccount({
        backendUserId: live.backendUserId,
        email: live.email,
        confirmed: live.emailVerified,
        provider,
        metadata: live.name ? { full_name: live.name } : {},
      });
      if (isBanned(account)) {
        await end(response.session);
        return { data: none, error: expired };
      }
      if (!account.email_confirmed_at) {
        // Some Microsoft tenants let users set any address, so it is proven by
        // code before the account can see anything.
        setCookie(
          PENDING_COOKIE,
          sealSession(response.session, "oauth", "pending"),
          SHORT_TTL_SECONDS
        );
        await sendConfirmationCode(account);
        return { data: { user: toUser(account) }, error: NOT_CONFIRMED };
      }
      const known = account.raw_app_meta_data?.providers;
      const providers = new Set(Array.isArray(known) ? known : []);
      providers.add(provider);
      start(response.session, "oauth");
      const updated = await updateAccount(account.id, {
        last_sign_in_at: new Date().toISOString(),
        raw_app_meta_data: {
          ...account.raw_app_meta_data,
          providers: [...providers],
        },
      });
      return { data: { user: toUser(updated) }, error: null };
    },

    async resetPasswordForEmail(
      email: string,
      options: { redirectTo: string; captchaToken?: string }
    ): Promise<{ error: BackendError | null }> {
      if (!(await verifyCaptcha(options.captchaToken)))
        return { error: CAPTCHA_ERROR };
      const account = await findAccountByEmail(email);
      // Unknown addresses take the same path, so the answer gives nothing away.
      const redirectTo = new URL(options.redirectTo);
      redirectTo.searchParams.set(
        "account",
        seal(
          "recovery-link",
          { userId: account?.id ?? "none" },
          RESET_LINK_TTL_SECONDS
        )
      );
      const response = await authRequest("POST", "/request-password-reset", {
        body: {
          email: email.trim().toLowerCase(),
          redirectTo: redirectTo.href,
        },
      });
      if (response.status === 429)
        return { error: fail("email rate limit exceeded") };
      return {
        error: response.ok ? null : fail("Could not send the reset email."),
      };
    },

    /** Whether this browser opened a valid reset link. */
    async hasRecovery(): Promise<boolean> {
      return Boolean(
        unseal<Recovery>("recovery", jar.get(RECOVERY_COOKIE)?.value)
      );
    },

    async updateUser(input: {
      password?: string;
      data?: Record<string, unknown>;
    }): Promise<{ data: { user: User | null }; error: BackendError | null }> {
      const none = { user: null };
      if (input.password !== undefined) {
        const recovery = unseal<Recovery>(
          "recovery",
          jar.get(RECOVERY_COOKIE)?.value
        );
        if (!recovery) return { data: none, error: fail("Reset link expired") };
        const response = await authRequest("POST", "/reset-password", {
          body: { token: recovery.token, newPassword: input.password },
        });
        if (!response.ok)
          return { data: none, error: fail("Password was not changed") };
        clearCookie(RECOVERY_COOKIE);
        // The old password must stop working too.
        await discardLegacyPassword(recovery.userId);
        const account = await updateAccount(recovery.userId, {});
        const confirmed = account.email_confirmed_at
          ? account
          : await updateAccount(account.id, {
              email_confirmed_at: new Date().toISOString(),
            });
        if (confirmed.backend_user_id) {
          await identities().revokeUserSessions({
            userId: confirmed.backend_user_id,
          });
        }
        const signedIn = await passwordSignIn(confirmed.email, input.password);
        if (signedIn.session && !isBanned(confirmed))
          start(signedIn.session, "password");
        return { data: { user: toUser(confirmed) }, error: null };
      }
      const session = await current();
      if (!session) return { data: none, error: fail("Auth session missing!") };
      const updated = await updateAccount(session.user.id, {
        raw_user_meta_data: { ...session.user.user_metadata, ...input.data },
      });
      loaded = undefined;
      return { data: { user: toUser(updated) }, error: null };
    },

    async signOut(): Promise<{ error: null }> {
      for (const [name, purpose] of [
        [SESSION_COOKIE, "session"],
        [PENDING_COOKIE, "pending"],
      ] as const) {
        const stored = readSession(jar.get(name)?.value, purpose);
        if (stored) await end(stored.cookie);
        clearCookie(name);
      }
      clearCookie(RECOVERY_COOKIE);
      loaded = undefined;
      return { error: null };
    },
  };
}
