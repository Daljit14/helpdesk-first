import { after } from "next/server";
import { sendPushToUser } from "@/lib/push/send";
import type { DataClient } from "./types";

const TICKET_RPCS =
  /\/rest\/rpc\/(?:handoff_ticket|escalate_ticket|confirm_ticket_resolved|user_verify_ticket|user_reopen_ticket|record_ai_attempt_failed|record_step_outcome)$/;
const BATCH = 25;

/** Whether a Data API call can have changed a ticket's status. */
export function touchesTicketStatus(
  input: RequestInfo | URL,
  init?: RequestInit
): boolean {
  const href =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
  const method = (
    init?.method ?? (input instanceof Request ? input.method : "GET")
  ).toUpperCase();
  const { pathname } = new URL(href);
  if (method === "PATCH") return pathname.endsWith("/rest/tickets");
  return method === "POST" && TICKET_RPCS.test(pathname);
}

type QueuedPush = { user_id: string; issue_title: string; status: string };

/** Sends each queued status change once. Replaces the database webhook. */
export async function drainStatusPushes(
  client: DataClient
): Promise<{ sent: number; failed: number }> {
  const { data, error } = await client.rpc("claim_ticket_status_pushes", {
    p_limit: BATCH,
  });
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as QueuedPush[];
  const results = await Promise.allSettled(
    rows.map((row) =>
      sendPushToUser(row.user_id, {
        title: "Ticket update",
        body: `"${row.issue_title}" is now ${row.status}.`,
        url: "/tickets",
      })
    )
  );
  const failed = results.filter((r) => r.status === "rejected").length;
  return { sent: rows.length - failed, failed };
}

export function schedulePushDrain(): void {
  try {
    after(async () => {
      try {
        const { createServiceClient } = await import("./data");
        await drainStatusPushes(createServiceClient());
      } catch (error) {
        console.error("ticket status push failed", error);
      }
    });
  } catch {
    // Outside a request (a script or test); the daily job sends it.
  }
}
