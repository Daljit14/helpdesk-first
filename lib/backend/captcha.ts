import { isCaptchaEnabled } from "@/lib/auth/captcha";

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/**
 * Checks a Turnstile token. Supabase did this inside its auth service; here the
 * app does. Fails closed when the site key is set but the secret is not.
 */
export async function verifyCaptcha(token?: string | null): Promise<boolean> {
  if (!isCaptchaEnabled()) return true;
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret) {
    console.error("TURNSTILE_SECRET_KEY is missing; refusing the request.");
    return false;
  }
  if (!token) return false;
  try {
    const response = await fetch(VERIFY_URL, {
      method: "POST",
      body: new URLSearchParams({ secret, response: token }),
      signal: AbortSignal.timeout(5_000),
    });
    const result = (await response.json()) as { success?: unknown };
    return result.success === true;
  } catch {
    return false;
  }
}
