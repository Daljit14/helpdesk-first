// @vitest-environment node

import { createHmac } from "node:crypto";
import { afterEach, describe, expect, test, vi } from "vitest";
import { createAdminClient } from "@/lib/supabase/admin";
import { POST } from "./route";

vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

const SECRET = `whsec_${Buffer.from("route-test-secret").toString("base64")}`;

function request(body: string, { sign = true, secret = SECRET } = {}) {
  const id = "msg_route";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", Buffer.from(secret.slice(6), "base64"))
    .update(`${id}.${timestamp}.${body}`)
    .digest("base64");
  return new Request("http://localhost/api/webhooks/email", {
    method: "POST",
    body,
    headers: {
      "svix-id": id,
      "svix-timestamp": timestamp,
      ...(sign ? { "svix-signature": `v1,${signature}` } : {}),
    },
  });
}

function mockUpsert(error: { message: string } | null = null) {
  const upsert = vi.fn(() => Promise.resolve({ error }));
  vi.mocked(createAdminClient).mockReturnValue({
    from: vi.fn(() => ({ upsert })),
  } as never);
  return upsert;
}

const bounce = JSON.stringify({
  type: "email.bounced",
  data: {
    email_id: "e1",
    to: ["User@Example.com"],
    bounce: { type: "Permanent" },
  },
});

describe("POST /api/webhooks/email", () => {
  afterEach(() => {
    delete process.env.RESEND_WEBHOOK_SECRET;
    vi.clearAllMocks();
  });

  test("is disabled without a signing secret", async () => {
    expect((await POST(request(bounce))).status).toBe(404);
  });

  test("rejects unsigned or wrongly signed requests", async () => {
    process.env.RESEND_WEBHOOK_SECRET = SECRET;
    const upsert = mockUpsert();
    expect((await POST(request(bounce, { sign: false }))).status).toBe(401);
    const other = `whsec_${Buffer.from("other").toString("base64")}`;
    expect((await POST(request(bounce, { secret: other }))).status).toBe(401);
    expect(upsert).not.toHaveBeenCalled();
  });

  test("suppresses a permanently bounced address", async () => {
    process.env.RESEND_WEBHOOK_SECRET = SECRET;
    const upsert = mockUpsert();
    const response = await POST(request(bounce));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ received: true, suppressed: 1 });
    expect(upsert).toHaveBeenCalledWith(
      [
        {
          email: "user@example.com",
          reason: "bounce",
          provider: "resend",
          provider_message_id: "e1",
          provider_event_id: "msg_route",
        },
      ],
      { onConflict: "email" }
    );
  });

  test("ignores other events and asks for a retry when storage fails", async () => {
    process.env.RESEND_WEBHOOK_SECRET = SECRET;
    const upsert = mockUpsert({ message: "down" });
    const delivered = JSON.stringify({ type: "email.delivered", data: {} });
    expect((await POST(request(delivered))).status).toBe(200);
    expect(upsert).not.toHaveBeenCalled();
    expect((await POST(request(bounce))).status).toBe(500);
  });
});
