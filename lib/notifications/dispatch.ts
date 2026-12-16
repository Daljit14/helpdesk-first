import { createAdminClient } from "@/lib/supabase/admin";
import { getAdminSession, recordAudit } from "@/lib/admin/auth";
import { sendPushToUser } from "@/lib/push/send";
import { getSiteUrl } from "@/lib/site-url";
import { getFirstName } from "@/lib/auth/display-name";
import { sendEmail } from "./email";
import { renderNotificationEmail, type EmailTicketSummary } from "./email-html";
import { STAFF_ONLY_EVENTS, type NotificationAudience } from "./templates";

type OutboxRow = {
  id: string;
  organization_id: string | null;
  ticket_id: string | null;
  event_type?: string | null;
  channel: "email" | "push";
  recipient_user_id: string;
  subject: string;
  body: string;
  url: string | null;
  attempts: number;
};

/** Staff emails link into /admin; everything else goes to the requester. */
export function audienceForRow(
  row: Pick<OutboxRow, "url" | "event_type">
): NotificationAudience {
  if (row.url) {
    let path = row.url;
    try {
      path = new URL(row.url, "http://localhost").pathname;
    } catch {
      // keep the raw string
    }
    if (/^\/admin(\/|$)/.test(path)) return "staff";
  }
  if (row.event_type && STAFF_ONLY_EVENTS.has(row.event_type)) return "staff";
  return "requester";
}

function retryable(error: string): boolean {
  return error.startsWith("retryable:");
}

type AdminClient = ReturnType<typeof createAdminClient>;

export type DispatchDeps = {
  admin?: AdminClient;
  sendEmail?: typeof sendEmail;
  sendPush?: typeof sendPushToUser;
};

export type DispatchResult = {
  sent: number;
  failed: number;
  dead: number;
  skipped: number;
};

/** Idempotency key handed to the email provider; stable across retries. */
export function outboxIdempotencyKey(rowId: string): string {
  return `notification-outbox/${rowId}`;
}

/** Requested account-security emails, sent even when updates are turned off. */
const PREFERENCE_EXEMPT_EVENTS = new Set<string>(["identity.recovery_link"]);

/**
 * Re-checks the recipient's preferences and the bounce/complaint suppression
 * list at send time, since either can change after the row was queued.
 */
async function deliveryBlockedReason(
  admin: AdminClient,
  row: OutboxRow,
  email: string | null
): Promise<string | null> {
  const { data: preference } = await admin
    .from("notification_preferences")
    .select("email_enabled,push_enabled")
    .eq("user_id", row.recipient_user_id)
    .maybeSingle();
  const pref = preference as {
    email_enabled?: boolean | null;
    push_enabled?: boolean | null;
  } | null;
  if (
    row.channel === "email" &&
    pref?.email_enabled === false &&
    !PREFERENCE_EXEMPT_EVENTS.has(row.event_type ?? "")
  )
    return "skipped:recipient turned off email";
  if (row.channel === "push" && pref?.push_enabled === false)
    return "skipped:recipient turned off push";
  if (row.channel === "email" && email) {
    const { data: suppressed } = await admin
      .from("email_suppressions")
      .select("email,reason")
      .eq("email", email.trim().toLowerCase())
      .maybeSingle();
    const hit = suppressed as { reason?: string | null } | null;
    if (hit)
      return `skipped:address suppressed after ${hit.reason ?? "bounce"}`;
  }
  return null;
}

export async function dispatchPending({
  ticketId,
  limit = 50,
  deps = {},
}: {
  ticketId?: string;
  limit?: number;
  deps?: DispatchDeps;
} = {}): Promise<DispatchResult> {
  const admin = deps.admin ?? createAdminClient();
  const deliverEmail = deps.sendEmail ?? sendEmail;
  const deliverPush = deps.sendPush ?? sendPushToUser;
  let query = admin
    .from("notification_outbox")
    .select(
      "id,organization_id,ticket_id,event_type,channel,recipient_user_id,subject,body,url,attempts"
    )
    .in("status", ["pending", "failed"])
    .lte("next_attempt_at", new Date().toISOString())
    .order("created_at", { ascending: true })
    .limit(limit);
  if (ticketId) query = query.eq("ticket_id", ticketId);
  const { data } = await query;
  let sent = 0;
  let failed = 0;
  let dead = 0;
  let skipped = 0;
  const tickets = new Map<string, EmailTicketSummary | null>();
  async function ticketSummary(
    id: string | null
  ): Promise<EmailTicketSummary | null> {
    if (!id) return null;
    if (tickets.has(id)) return tickets.get(id) ?? null;
    let summary: EmailTicketSummary | null = { id };
    try {
      const { data: ticket } = await admin
        .from("tickets")
        .select("id,issue_title,status")
        .eq("id", id)
        .maybeSingle();
      const found = ticket as {
        issue_title?: string | null;
        status?: string | null;
      } | null;
      summary = {
        id,
        title: found?.issue_title ?? null,
        status: found?.status ?? null,
      };
    } catch {
      summary = { id };
    }
    tickets.set(id, summary);
    return summary;
  }
  for (const row of (data ?? []) as OutboxRow[]) {
    const claimed = await admin
      .from("notification_outbox")
      .update({ status: "sending" })
      .eq("id", row.id)
      .in("status", ["pending", "failed"])
      .select("id")
      .maybeSingle();
    if (claimed.error || !claimed.data) continue;
    let error: string | undefined;
    let delivery: { provider?: string; messageId?: string } = {};
    const user =
      row.channel === "email"
        ? await admin.auth.admin.getUserById(row.recipient_user_id)
        : null;
    const email = user?.data.user?.email ?? null;
    const blocked = await deliveryBlockedReason(admin, row, email);
    if (blocked) {
      const reason = blocked.slice(0, 500);
      const { error: skipError } = await admin
        .from("notification_outbox")
        .update({ status: "skipped", last_error: reason })
        .eq("id", row.id);
      // Before email-delivery.sql adds 'skipped', park the row as dead.
      if (skipError)
        await admin
          .from("notification_outbox")
          .update({ status: "dead", last_error: reason })
          .eq("id", row.id);
      skipped++;
      continue;
    }
    if (row.channel === "email") {
      if (!email || !user?.data.user)
        error = "permanent:recipient has no email";
      else {
        const rendered = renderNotificationEmail({
          eventType: row.event_type ?? null,
          audience: audienceForRow(row),
          subject: row.subject,
          body: row.body,
          url: row.url,
          siteUrl: getSiteUrl(),
          recipientFirstName: getFirstName(user.data.user),
          ticket: await ticketSummary(row.ticket_id),
        });
        const result = await deliverEmail({
          to: email,
          subject: row.subject,
          text: rendered.text,
          html: rendered.html,
          idempotencyKey: outboxIdempotencyKey(row.id),
        });
        if (!result.ok) error = result.error ?? "retryable:email failed";
        else
          delivery = { provider: result.provider, messageId: result.messageId };
      }
    } else {
      try {
        const result = await deliverPush(row.recipient_user_id, {
          title: row.subject,
          body: row.body,
          url: row.url ?? undefined,
        });
        if (result.failed > 0) error = "retryable:push delivery failed";
      } catch (caught) {
        error = `retryable:${caught instanceof Error ? caught.message : "push failed"}`;
      }
    }
    if (!error) {
      const sentAt = new Date().toISOString();
      const { error: markError } = await admin
        .from("notification_outbox")
        .update({
          status: "sent",
          sent_at: sentAt,
          ...(delivery.provider ? { provider: delivery.provider } : {}),
          ...(delivery.messageId
            ? { provider_message_id: delivery.messageId }
            : {}),
        })
        .eq("id", row.id);
      // Provider columns arrive with email-delivery.sql; still mark it sent.
      if (markError && delivery.provider)
        await admin
          .from("notification_outbox")
          .update({ status: "sent", sent_at: sentAt })
          .eq("id", row.id);
      sent++;
      continue;
    }
    const attempts = row.attempts + 1;
    const isDead = !retryable(error) || attempts >= 5;
    const update = isDead
      ? { status: "dead", attempts, last_error: error.slice(0, 500) }
      : {
          status: "failed",
          attempts,
          next_attempt_at: new Date(
            Date.now() + Math.min(2 ** attempts * 60_000, 60 * 60_000)
          ).toISOString(),
          last_error: error.slice(0, 500),
        };
    await admin.from("notification_outbox").update(update).eq("id", row.id);
    if (isDead) dead++;
    else failed++;
  }
  return { sent, failed, dead, skipped };
}

export async function replayDead(ids: string[]): Promise<{ replayed: number }> {
  const session = await getAdminSession();
  if (!session || session.role !== "org_admin") return { replayed: 0 };
  const admin = createAdminClient();
  const result = await admin
    .from("notification_outbox")
    .update({
      status: "pending",
      attempts: 0,
      next_attempt_at: new Date().toISOString(),
      last_error: null,
    })
    .in("id", ids)
    .eq("organization_id", session.organizationId)
    .eq("status", "dead")
    .select("id");
  await recordAudit(session, "notification.replay", `${ids.length}`);
  return { replayed: result.data?.length ?? 0 };
}
