import { createAdminClient } from "@/lib/supabase/admin";
import {
  suppressionsFromResendEvent,
  verifyResendWebhook,
} from "@/lib/notifications/email-webhook";

export async function POST(request: Request) {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) return Response.json({ error: "Not found." }, { status: 404 });
  const body = await request.text();
  const id = request.headers.get("svix-id");
  if (
    !verifyResendWebhook({
      secret,
      id,
      timestamp: request.headers.get("svix-timestamp"),
      signature: request.headers.get("svix-signature"),
      body,
    })
  ) {
    return Response.json({ error: "Invalid signature." }, { status: 401 });
  }
  let event: unknown;
  try {
    event = JSON.parse(body);
  } catch {
    return Response.json({ error: "Invalid payload." }, { status: 400 });
  }
  const suppressions = suppressionsFromResendEvent(event, id);
  if (suppressions.length > 0) {
    const { error } = await createAdminClient()
      .from("email_suppressions")
      .upsert(suppressions, { onConflict: "email" });
    if (error) {
      console.error("email suppression write failed", error.message);
      // A non-2xx response makes Resend retry the delivery later.
      return Response.json({ error: "Storage failed." }, { status: 500 });
    }
  }
  return Response.json(
    { received: true, suppressed: suppressions.length },
    { headers: { "Cache-Control": "no-store" } }
  );
}
