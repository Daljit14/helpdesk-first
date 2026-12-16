export type EmailInput = {
  to: string;
  subject: string;
  text: string;
  html?: string;
  /** Stable per outbox row, so a retried send is delivered at most once. */
  idempotencyKey?: string;
};

export type EmailResult = {
  ok: boolean;
  error?: string;
  provider?: EmailProviderName;
  messageId?: string;
};

export type EmailProviderName = "brevo" | "resend";

export type EmailProvider = {
  name: EmailProviderName;
  send(input: EmailInput): Promise<EmailResult>;
};

const DEFAULT_FROM = "HelpDesk First <onboarding@example.com>";

function senderAddress(): string {
  return (process.env.NOTIFICATIONS_FROM_EMAIL ?? DEFAULT_FROM).trim();
}

function parseSender(): { name: string; email: string } {
  const raw = senderAddress();
  const match = raw.match(/^(.*)<(.+)>$/);
  if (match) {
    const name = match[1].trim();
    const email = match[2].trim();
    return { name: name.length > 0 ? name : "HelpDesk First", email };
  }
  return { name: "HelpDesk First", email: raw };
}

async function post(
  provider: EmailProviderName,
  url: string,
  headers: Record<string, string>,
  body: unknown,
  readId: (json: Record<string, unknown>) => unknown
): Promise<EmailResult> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        ...headers,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (response.ok) {
      const json = (await response.json().catch(() => null)) as Record<
        string,
        unknown
      > | null;
      const id = json ? readId(json) : undefined;
      return {
        ok: true,
        provider,
        ...(typeof id === "string" ? { messageId: id } : {}),
      };
    }
    // 409: Resend is still processing a request with the same idempotency key.
    const retryable =
      response.status === 409 ||
      response.status === 429 ||
      response.status >= 500;
    return {
      ok: false,
      provider,
      error: `${retryable ? "retryable" : "permanent"}:${provider} ${response.status}`,
    };
  } catch (error) {
    return {
      ok: false,
      provider,
      error: `retryable:${error instanceof Error ? error.message : "email request failed"}`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

// Brevo needs only a single verified sender address (no DNS), so it works
// without a custom domain. See NOTIFICATIONS_FROM_EMAIL in .env.example.
export function brevoProvider(apiKey: string): EmailProvider {
  return {
    name: "brevo",
    send: (input) =>
      post(
        "brevo",
        "https://api.brevo.com/v3/smtp/email",
        { "api-key": apiKey },
        {
          sender: parseSender(),
          to: [{ email: input.to }],
          subject: input.subject,
          textContent: input.text,
          ...(input.html ? { htmlContent: input.html } : {}),
        },
        (json) => json.messageId
      ),
  };
}

// Resend needs a verified sending domain (SPF/DKIM, see SETUP-NOTES-R4.md).
export function resendProvider(apiKey: string): EmailProvider {
  return {
    name: "resend",
    send: (input) =>
      post(
        "resend",
        "https://api.resend.com/emails",
        {
          Authorization: `Bearer ${apiKey}`,
          ...(input.idempotencyKey
            ? { "Idempotency-Key": input.idempotencyKey.slice(0, 256) }
            : {}),
        },
        {
          from: senderAddress(),
          to: [input.to],
          subject: input.subject,
          text: input.text,
          ...(input.html ? { html: input.html } : {}),
        },
        (json) => json.id
      ),
  };
}

/**
 * NOTIFICATIONS_EMAIL_PROVIDER picks the adapter. Unset keeps the existing
 * behaviour: Brevo when BREVO_API_KEY is set, otherwise Resend when
 * RESEND_API_KEY is set.
 */
export function getEmailProvider(
  env: Record<string, string | undefined> = process.env
): EmailProvider | null {
  const choice = env.NOTIFICATIONS_EMAIL_PROVIDER?.trim().toLowerCase();
  const brevo = env.BREVO_API_KEY ? brevoProvider(env.BREVO_API_KEY) : null;
  const resend = env.RESEND_API_KEY ? resendProvider(env.RESEND_API_KEY) : null;
  if (choice === "resend") return resend;
  if (choice === "brevo") return brevo;
  if (choice) return null;
  return brevo ?? resend;
}

export async function sendEmail(input: EmailInput): Promise<EmailResult> {
  const provider = getEmailProvider();
  if (!provider)
    return { ok: false, error: "permanent:email provider is not configured" };
  return provider.send(input);
}
