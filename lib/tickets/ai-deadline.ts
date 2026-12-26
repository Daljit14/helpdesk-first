import type { SupabaseClient } from "@supabase/supabase-js";
import { event } from "./events";
import { completeUserHandoff } from "./handoff";
import { notifyRequester } from "./notify";

const DEFAULT_MINUTES = 30;
const BATCH = 50;
const AI_STATUSES = ["AI Reviewing", "AI Resolving"];

/** Off by default: while on, no ticket stays with the AI past the limit. */
export const isAiTicketDeadlineEnabled = () =>
  process.env.HELP_DESK_AI_TICKET_DEADLINE_ENABLED === "true";

export function getAiTicketDeadlineMinutes(): number {
  const minutes = Number(process.env.HELP_DESK_AI_TICKET_DEADLINE_MINUTES);
  return Number.isFinite(minutes) && minutes >= 5 && minutes <= 240
    ? Math.trunc(minutes)
    : DEFAULT_MINUTES;
}

type TicketRow = {
  id: string;
  organization_id: string | null;
  user_id: string | null;
  issue_title: string | null;
  status: string;
  ai_attempted_at: string | null;
  updated_at: string;
};

/**
 * Hands a ticket to a person once the AI has had it for the full limit. It never
 * closes one: only a passed check or the requester can do that. Tickets waiting
 * on the requester are not the AI's time, so they are left alone.
 */
export async function handOffOverdueAiTickets(
  admin: SupabaseClient,
  now = new Date()
): Promise<{ handedOff: number; failed: number }> {
  const minutes = getAiTicketDeadlineMinutes();
  const cutoff = now.getTime() - minutes * 60_000;
  const { data, error } = await admin
    .from("tickets")
    .select(
      "id,organization_id,user_id,issue_title,status,ai_attempted_at,updated_at"
    )
    .in("status", AI_STATUSES)
    .is("assigned_agent_id", null)
    .lt("created_at", new Date(cutoff).toISOString())
    .order("created_at")
    .limit(BATCH);
  if (error) throw new Error("overdue AI ticket lookup failed");
  const overdue = (data as TicketRow[]).filter(
    (ticket) =>
      Date.parse(
        (ticket.status === "AI Resolving" && ticket.ai_attempted_at) ||
          ticket.updated_at
      ) <= cutoff
  );
  if (!overdue.length) return { handedOff: 0, failed: 0 };

  // Never interrupt a change that is being made or checked right now; the
  // orchestrator has its own limit for those.
  const running = await admin
    .from("resolution_runs")
    .select("ticket_id")
    .in(
      "ticket_id",
      overdue.map((ticket) => ticket.id)
    )
    .in("status", ["executing", "verifying"]);
  if (running.error) throw new Error("active run lookup failed");
  const busy = new Set(running.data.map((run) => run.ticket_id));

  let handedOff = 0;
  let failed = 0;
  for (const ticket of overdue) {
    if (busy.has(ticket.id)) continue;
    try {
      // The status condition makes this safe if the ticket just moved on, or if
      // two workers overlap.
      const updated = await admin
        .from("tickets")
        .update({
          status: "Needs Human",
          resolver_type: "unassigned",
          handoff_reason: "ai_time_limit",
          needs_human_at: now.toISOString(),
          escalated: true,
        })
        .eq("id", ticket.id)
        .eq("status", ticket.status)
        .is("assigned_agent_id", null)
        .select("id")
        .maybeSingle();
      if (updated.error) throw new Error("ticket update failed");
      if (!updated.data) continue;
      handedOff++;
      await event(
        ticket.id,
        ticket.organization_id,
        "ai.escalated",
        "ai",
        null,
        {
          reason: "ai_time_limit",
          minutes,
        }
      );
      await completeUserHandoff(ticket.id);
      await notifyRequester("ticket.handoff", {
        id: ticket.id,
        user_id: ticket.user_id,
        issue_title: ticket.issue_title ?? "IT support request",
        status: "Needs Human",
      });
    } catch (cause) {
      failed++;
      console.error(
        "AI time limit hand-off failed",
        ticket.id,
        cause instanceof Error ? cause.message : "unknown"
      );
    }
  }
  return { handedOff, failed };
}
