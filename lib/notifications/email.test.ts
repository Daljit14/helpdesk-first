import { afterEach, describe, expect, test, vi } from "vitest";
import { getEmailProvider, sendEmail } from "./email";

describe("sendEmail", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    delete process.env.BREVO_API_KEY;
    delete process.env.NOTIFICATIONS_FROM_EMAIL;
  });

  test("returns permanent error when key is missing", async () => {
    delete process.env.BREVO_API_KEY;
    const result = await sendEmail({
      to: "test@example.com",
      subject: "hi",
      text: "body",
    });
    expect(result.ok).toBe(false);
    expect(result.error).toContain("permanent");
  });

  test("classifies 400s as permanent and 500s as retryable", async () => {
    process.env.BREVO_API_KEY = "key";
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 400 }))
      .mockResolvedValueOnce(new Response(null, { status: 500 }));
    vi.stubGlobal("fetch", mockFetch);
    const permanent = await sendEmail({
      to: "test@example.com",
      subject: "hi",
      text: "body",
    });
    expect(permanent.error).toContain("permanent");
    const retryable = await sendEmail({
      to: "test@example.com",
      subject: "hi",
      text: "body",
    });
    expect(retryable.error).toContain("retryable");
  });

  test("sends the sender, recipient, and text/html content to Brevo", async () => {
    process.env.BREVO_API_KEY = "key";
    process.env.NOTIFICATIONS_FROM_EMAIL = "HelpDesk First <me@gmail.com>";
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 201 }));
    vi.stubGlobal("fetch", mockFetch);

    await sendEmail({
      to: "requester@example.com",
      subject: "Ticket update",
      text: "plain body",
      html: "<p>plain body</p>",
    });

    expect(mockFetch).toHaveBeenCalledWith(
      "https://api.brevo.com/v3/smtp/email",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({ "api-key": "key" }),
      })
    );
    const body = JSON.parse(mockFetch.mock.calls[0][1].body as string);
    expect(body.sender).toEqual({
      name: "HelpDesk First",
      email: "me@gmail.com",
    });
    expect(body.to).toEqual([{ email: "requester@example.com" }]);
    expect(body.subject).toBe("Ticket update");
    expect(body.textContent).toBe("plain body");
    expect(body.htmlContent).toBe("<p>plain body</p>");
  });
});

describe("email providers", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.NOTIFICATIONS_EMAIL_PROVIDER;
    delete process.env.BREVO_API_KEY;
    delete process.env.RESEND_API_KEY;
    delete process.env.NOTIFICATIONS_FROM_EMAIL;
  });

  test("selects the provider from env, defaulting to Brevo", () => {
    expect(getEmailProvider({})).toBeNull();
    expect(getEmailProvider({ RESEND_API_KEY: "r" })?.name).toBe("resend");
    expect(
      getEmailProvider({ RESEND_API_KEY: "r", BREVO_API_KEY: "b" })?.name
    ).toBe("brevo");
    expect(
      getEmailProvider({
        NOTIFICATIONS_EMAIL_PROVIDER: "resend",
        RESEND_API_KEY: "r",
        BREVO_API_KEY: "b",
      })?.name
    ).toBe("resend");
    expect(
      getEmailProvider({
        NOTIFICATIONS_EMAIL_PROVIDER: "resend",
        BREVO_API_KEY: "b",
      })
    ).toBeNull();
    expect(
      getEmailProvider({
        NOTIFICATIONS_EMAIL_PROVIDER: "other",
        BREVO_API_KEY: "b",
      })
    ).toBeNull();
  });

  test("Resend sends the idempotency key and returns the message id", async () => {
    process.env.NOTIFICATIONS_EMAIL_PROVIDER = "resend";
    process.env.RESEND_API_KEY = "re_key";
    process.env.NOTIFICATIONS_FROM_EMAIL = "HelpDesk <help@example.org>";
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ id: "msg_1" }))
      .mockResolvedValueOnce(new Response(null, { status: 409 }))
      .mockResolvedValueOnce(new Response(null, { status: 422 }));
    vi.stubGlobal("fetch", mockFetch);
    const input = {
      to: "requester@example.com",
      subject: "Ticket update",
      text: "plain body",
      html: "<p>plain body</p>",
      idempotencyKey: "notification-outbox/n1",
    };
    expect(await sendEmail(input)).toEqual({
      ok: true,
      provider: "resend",
      messageId: "msg_1",
    });
    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe("https://api.resend.com/emails");
    expect(init.headers).toMatchObject({
      Authorization: "Bearer re_key",
      "Idempotency-Key": "notification-outbox/n1",
    });
    expect(JSON.parse(init.body as string)).toEqual({
      from: "HelpDesk <help@example.org>",
      to: ["requester@example.com"],
      subject: "Ticket update",
      text: "plain body",
      html: "<p>plain body</p>",
    });
    expect((await sendEmail(input)).error).toBe("retryable:resend 409");
    expect((await sendEmail(input)).error).toBe("permanent:resend 422");
  });
});
