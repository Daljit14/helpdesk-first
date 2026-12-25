"use server";

import { createAdminClient } from "@/lib/supabase/admin";
import { getAdminSession } from "@/lib/admin/auth";
import { replayDead } from "@/lib/notifications/dispatch";

const OUTBOX_STATUSES = [
  "pending",
  "sending",
  "sent",
  "failed",
  "dead",
  "skipped",
] as const;

/** Rows shown at once on the notifications page. */
const OUTBOX_PAGE_SIZE = 50;

/**
 * Latest notifications for the outbox list, optionally for one status.
 * Only the fields the list shows are loaded (no message bodies).
 */
export async function getNotificationOutbox(
  organizationId: string,
  status?: string
) {
  const session = await getAdminSession();
  if (!session || session.organizationId !== organizationId) return null;
  const admin = createAdminClient();
  let query = admin
    .from("notification_outbox")
    .select(
      "id,event_type,channel,subject,status,attempts,last_error,created_at"
    )
    .eq("organization_id", organizationId);
  // One status ("dead") or a group ("failed,dead"); unknown values are ignored.
  const statuses = (status ?? "")
    .split(",")
    .filter((value) => (OUTBOX_STATUSES as readonly string[]).includes(value));
  if (statuses.length === 1) query = query.eq("status", statuses[0]);
  else if (statuses.length > 1) query = query.in("status", statuses);
  const { data } = await query
    .order("created_at", { ascending: false })
    .limit(OUTBOX_PAGE_SIZE);
  return data ?? [];
}

/** True totals for the whole outbox, counted in the database. */
export async function getNotificationCounts(organizationId: string) {
  const session = await getAdminSession();
  if (!session || session.organizationId !== organizationId) return null;
  const admin = createAdminClient();
  const count = async (
    filter?: (query: ReturnType<typeof base>) => ReturnType<typeof base>
  ) => {
    const query = base();
    const { count: total } = await (filter ? filter(query) : query);
    return total ?? 0;
  };
  function base() {
    return admin
      .from("notification_outbox")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId);
  }
  const [total, pending, sent, failed, dead, skipped, slaAlerts] =
    await Promise.all([
      count(),
      count((q) => q.in("status", ["pending", "sending"])),
      count((q) => q.eq("status", "sent")),
      count((q) => q.in("status", ["failed", "dead"])),
      count((q) => q.eq("status", "dead")),
      count((q) => q.eq("status", "skipped")),
      count((q) => q.like("event_type", "sla.%")),
    ]);
  return { total, pending, sent, failed, dead, skipped, slaAlerts };
}

export async function replayNotifications(ids: string[]) {
  const session = await getAdminSession();
  if (!session || session.role !== "org_admin")
    return { error: "Not authorized." };
  const result = await replayDead(ids);
  return { success: true, replayed: result.replayed };
}
