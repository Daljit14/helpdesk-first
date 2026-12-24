"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import {
  isSecureAttachmentsEnabled,
  isTicketWorkflowEnabled,
  isUserPortalEnabled,
} from "@/lib/admin/flags";
import { getIssueBySlug } from "@/lib/search";
import { humanResponseDue, resolutionDue } from "@/lib/tickets/sla";
import { getSlaTargets } from "@/lib/tickets/sla-targets";
import {
  notifyEmployeesOfHandoff,
  notifyRequester,
  notifyAssignedStaff,
} from "@/lib/tickets/notify";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/supabase/user";
import { platforms } from "@/lib/helpdesk-data";
import { toTicketPlatform } from "@/lib/ui-copy";
import { MemoryRateLimiter } from "@/lib/ai/rate-limit";
import { attachTicketAttachments } from "@/lib/attachments/server";
import { resolveOrganizationForUser } from "@/lib/org/membership";
import { event } from "@/lib/tickets/events";
import { triageWorkflowTicket } from "@/lib/tickets/triage";
import {
  CLARIFY_EVENT,
  rebuildClarifyAnswers,
} from "@/lib/tickets/smart-intake";
import { completeUserHandoff } from "@/lib/tickets/handoff";
import { createKnowledgeDraftForTicket } from "@/lib/knowledge/learning";
import { isAutonomousExecutionEnabled } from "@/lib/autonomy/config";
import { handleAutonomousReopen } from "@/lib/autonomy/pilot-review";
import {
  DataProtectionError,
  decryptCommentRows,
  decryptTicketRow,
  encryptCommentForWrite,
  encryptTicketForWrite,
} from "@/lib/security/ticket-crypto";

type Result = { error: string } | { success: true; ticketId?: string };
const limiter = new MemoryRateLimiter({
  windowMs: 10 * 60_000,
  maxRequests: 20,
});
const inputSchema = z.object({
  message: z.string().trim().min(1).max(2000),
  platform: z.string().trim().max(40),
  issueId: z.string().trim().min(1).optional(),
  diagnosticAnswers: z
    .array(z.object({ questionId: z.string(), answer: z.string().max(500) }))
    .max(8)
    .default([]),
  attachmentIds: z.array(z.string().uuid()).max(50).default([]),
  attachmentPath: z.string().trim().min(1).optional(),
  source: z.enum(["requester_agent"]).optional(),
  skipTriage: z.boolean().optional(),
});
const ticketIdSchema = z.string().uuid();

async function authorized(action: string) {
  const user = await getCurrentUser();
  if (!user) return null;
  const rate = await limiter.check(`ticket:${action}:${user.id}`);
  return rate.allowed ? user : null;
}

export async function createWorkflowTicket(input: unknown): Promise<Result> {
  if (!isTicketWorkflowEnabled()) return { error: "Not available." };
  const user = await authorized("create");
  if (!user) return { error: "Not authorized." };
  const parsed = inputSchema.safeParse(input);
  if (
    !parsed.success ||
    !(
      platforms.includes(parsed.data.platform as never) ||
      toTicketPlatform(parsed.data.platform) === parsed.data.platform
    )
  ) {
    return { error: "Invalid ticket details." };
  }
  const issue = parsed.data.issueId
    ? getIssueBySlug(parsed.data.issueId)
    : null;
  const admin = createAdminClient();
  const { organizationId } = await resolveOrganizationForUser(user.id);
  const slaTargets = await getSlaTargets(organizationId);
  const createdAt = new Date();
  const due = humanResponseDue("Normal", createdAt, slaTargets).toISOString();
  const resolutionDueAt = resolutionDue(
    "Normal",
    createdAt,
    slaTargets
  ).toISOString();
  const inserted = await admin
    .from("tickets")
    .insert({
      user_id: user.id,
      organization_id: organizationId,
      issue_id: issue?.id ?? "workflow-intake",
      issue_title: issue?.title ?? "IT support request",
      category: issue?.category ?? "Other",
      platform: toTicketPlatform(parsed.data.platform),
      message: await encryptTicketForWrite(
        admin,
        organizationId,
        parsed.data.message
      ),
      diagnostic_answers: parsed.data.diagnosticAnswers,
      attachment_path:
        !isSecureAttachmentsEnabled() &&
        parsed.data.attachmentPath?.startsWith(`${user.id}/`) &&
        !parsed.data.attachmentPath.includes("..")
          ? parsed.data.attachmentPath
          : null,
      status: "AI Reviewing",
      resolver_type: "unassigned",
      human_response_due_at: due,
      resolution_due_at: resolutionDueAt,
    })
    .select("id")
    .single();
  if (inserted.error || !inserted.data)
    return { error: "Unable to submit ticket." };
  const ticketId = inserted.data.id;
  if (isSecureAttachmentsEnabled()) {
    const attached = await attachTicketAttachments(
      ticketId,
      parsed.data.attachmentIds
    );
    if ("error" in attached) return { error: attached.error };
  }
  await event(ticketId, organizationId, "ticket.created", "user", user.id);

  const createdTicketSummary = {
    id: ticketId,
    user_id: user.id,
    issue_title: issue?.title ?? "IT support request",
    status: "AI Reviewing",
  };
  if (parsed.data.source !== "requester_agent") {
    await notifyRequester("ticket.created", createdTicketSummary, {
      status: "New",
    });
  }

  if (!parsed.data.skipTriage && parsed.data.source !== "requester_agent") {
    try {
      after(() =>
        triageWorkflowTicket({
          ticketId,
          organizationId,
          userId: user.id,
          issue: issue ?? null,
          message: parsed.data.message,
          platform: parsed.data.platform,
          diagnosticAnswers: parsed.data.diagnosticAnswers,
          due,
        })
      );
    } catch {
      void triageWorkflowTicket({
        ticketId,
        organizationId,
        userId: user.id,
        issue: issue ?? null,
        message: parsed.data.message,
        platform: parsed.data.platform,
        diagnosticAnswers: parsed.data.diagnosticAnswers,
        due,
      });
    }
  }
  revalidatePath("/tickets");
  return { success: true, ticketId };
}

export async function requestHuman(
  ticketId: string,
  reason: string
): Promise<Result> {
  if (!isTicketWorkflowEnabled()) return { error: "Not available." };
  const user = await authorized("request-human");
  if (!user || !ticketIdSchema.safeParse(ticketId).success)
    return { error: "Not authorized." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("handoff_ticket", {
    ticket: ticketId,
    reason: reason.trim().slice(0, 1000),
    handoff: "user_requested_human",
  });
  if (error) return { error: "Unable to request human support." };
  await completeUserHandoff(ticketId);
  revalidatePath(`/tickets/${ticketId}`);
  return { success: true };
}

const stepOutcomeSchema = z.object({
  ticketId: ticketIdSchema,
  guideSlug: z.string().trim().min(1).max(120),
  stepIndex: z.number().int().min(0).max(99),
  outcome: z.enum(["worked", "failed", "could_not_perform"]),
});

export async function recordStepOutcome(
  ticketId: string,
  guideSlug: string,
  stepIndex: number,
  outcome: "worked" | "failed" | "could_not_perform"
): Promise<Result> {
  if (!isTicketWorkflowEnabled()) return { error: "Not available." };
  const user = await authorized("step-outcome");
  const parsed = stepOutcomeSchema.safeParse({
    ticketId,
    guideSlug,
    stepIndex,
    outcome,
  });
  if (!user || !parsed.success) return { error: "Invalid step outcome." };
  const { error } = await (
    await createClient()
  ).rpc("record_step_outcome", {
    ticket: parsed.data.ticketId,
    guide: parsed.data.guideSlug,
    step: parsed.data.stepIndex,
    result: parsed.data.outcome,
  });
  if (error) return { error: "Unable to record step outcome." };
  revalidatePath(`/tickets/${ticketId}`);
  return { success: true };
}

export async function addUserComment(
  ticketId: string,
  message: string
): Promise<Result> {
  if (!isTicketWorkflowEnabled()) return { error: "Not available." };
  const user = await authorized("comment");
  if (!user || !ticketIdSchema.safeParse(ticketId).success)
    return { error: "Not authorized." };
  const body = z.string().trim().min(1).max(4000).safeParse(message);
  if (!body.success) return { error: "Invalid comment." };
  const admin = createAdminClient();
  const ticket = await admin
    .from("tickets")
    .select(
      "id,organization_id,issue_title,assigned_agent_id,status,resolver_type,ai_question_count"
    )
    .eq("id", ticketId)
    .eq("user_id", user.id)
    .maybeSingle();
  if (!ticket.data) return { error: "Ticket not found." };
  let encryptedMessage: string;
  try {
    encryptedMessage = await encryptCommentForWrite(
      admin,
      ticket.data.organization_id,
      body.data
    );
  } catch (error) {
    if (error instanceof DataProtectionError)
      return { error: "Unable to add comment." };
    throw error;
  }
  const supabase = await createClient();
  const { error } = await supabase.from("ticket_comments").insert({
    ticket_id: ticketId,
    organization_id: ticket.data.organization_id,
    author_id: user.id,
    author_type: "user",
    visibility: "public",
    message: encryptedMessage,
  });
  if (error) return { error: "Unable to add comment." };
  await event(
    ticketId,
    ticket.data.organization_id,
    "comment.created",
    "user",
    user.id,
    { preview: body.data.slice(0, 80) }
  );
  const ticketRow = {
    id: ticketId,
    user_id: user.id,
    organization_id: ticket.data.organization_id,
    issue_title: ticket.data.issue_title ?? "IT support request",
    assigned_agent_id: ticket.data.assigned_agent_id ?? null,
  };
  await notifyAssignedStaff("reply.public", ticketRow, {
    publicReplyExcerpt: body.data,
    actorRole: "requester",
  });
  // Not gated on the flag: tickets already waiting must still resume (and hand
  // off) after the flag is turned off.
  if (
    ticket.data.organization_id &&
    ticket.data.resolver_type === "ai" &&
    ticket.data.status === "Waiting for User" &&
    !ticket.data.assigned_agent_id &&
    (ticket.data.ai_question_count ?? 0) > 0
  ) {
    await resumeSmartIntake(admin, ticketId, user.id);
  }
  revalidatePath(`/tickets/${ticketId}`);
  return { success: true };
}

/** Re-triage a ticket after the requester answers smart-intake questions. */
async function resumeSmartIntake(
  admin: ReturnType<typeof createAdminClient>,
  ticketId: string,
  userId: string
) {
  const [{ data: row }, { data: asked }, { data: replies }] = await Promise.all(
    [
      admin
        .from("tickets")
        .select(
          "id,organization_id,issue_id,platform,message,diagnostic_answers,ai_question_count,human_response_due_at"
        )
        .eq("id", ticketId)
        .eq("user_id", userId)
        .maybeSingle(),
      admin
        .from("ticket_system_events")
        .select("created_at,detail")
        .eq("ticket_id", ticketId)
        .eq("event_type", CLARIFY_EVENT)
        .order("created_at", { ascending: true }),
      admin
        .from("ticket_comments")
        .select("organization_id,message,created_at")
        .eq("ticket_id", ticketId)
        .eq("author_type", "user")
        .eq("author_id", userId)
        .order("created_at", { ascending: true }),
    ]
  );
  if (!row?.organization_id || !asked?.length) return;
  const answers = rebuildClarifyAnswers(
    asked,
    await decryptCommentRows(admin, replies ?? [])
  );
  if (answers.length === 0) return;
  const diagnosticAnswers = [
    ...(Array.isArray(row.diagnostic_answers) ? row.diagnostic_answers : []),
    ...answers,
  ];
  const updated = await admin
    .from("tickets")
    .update({ status: "AI Reviewing" })
    .eq("id", ticketId)
    .eq("organization_id", row.organization_id)
    .eq("status", "Waiting for User")
    .select("id")
    .maybeSingle();
  if (!updated.data) return;
  const decrypted = await decryptTicketRow(admin, row);
  const triage = () =>
    triageWorkflowTicket({
      ticketId,
      organizationId: row.organization_id,
      userId,
      issue: getIssueBySlug(row.issue_id) ?? null,
      message: decrypted.message ?? "",
      platform: row.platform ?? "Other",
      diagnosticAnswers,
      due: row.human_response_due_at ?? new Date().toISOString(),
      clarifyRound: row.ai_question_count ?? 0,
    });
  try {
    after(triage);
  } catch {
    void triage();
  }
}

export async function verifyTicket(
  ticketId: string,
  confirmed: boolean
): Promise<Result> {
  if (!isTicketWorkflowEnabled()) return { error: "Not available." };
  const user = await authorized("verify");
  if (!user || !ticketIdSchema.safeParse(ticketId).success)
    return { error: "Not authorized." };
  const { error } = await (
    await createClient()
  ).rpc("user_verify_ticket", {
    ticket: ticketId,
    confirmed,
  });
  if (error) return { error: "Unable to update ticket." };
  if (confirmed) {
    const { data: ticket } = await createAdminClient()
      .from("tickets")
      .select("id,user_id,organization_id,issue_title,assigned_agent_id,status")
      .eq("id", ticketId)
      .eq("user_id", user.id)
      .maybeSingle();
    if (ticket) {
      await notifyRequester("ticket.resolved", ticket, {
        actorRole: "requester",
      });
      await notifyAssignedStaff("ticket.resolved", ticket, {
        actorRole: "requester",
      });
      if (ticket.organization_id) {
        await createKnowledgeDraftForTicket(
          createAdminClient(),
          ticketId,
          ticket.organization_id
        );
      }
    }
  }
  revalidatePath(`/tickets/${ticketId}`);
  return { success: true };
}

function portalAvailable() {
  return isTicketWorkflowEnabled() && isUserPortalEnabled();
}

export async function reopenTicketByUser(
  ticketId: string,
  reason: string
): Promise<Result> {
  if (!portalAvailable()) return { error: "Not available." };
  const user = await authorized("reopen");
  if (!user || !ticketIdSchema.safeParse(ticketId).success) {
    return { error: "Not authorized." };
  }
  const parsedReason = z.string().trim().min(1).max(1000).safeParse(reason);
  if (!parsedReason.success) return { error: "Please provide a reason." };
  const { error } = await (
    await createClient()
  ).rpc("user_reopen_ticket", {
    ticket: ticketId,
    reason: parsedReason.data,
  });
  if (error) {
    return {
      error: error.message.includes("reopen window")
        ? "This ticket can no longer be reopened. Please submit a new ticket."
        : "Unable to reopen ticket.",
    };
  }
  const admin = createAdminClient();
  const { data: ticket } = await admin
    .from("tickets")
    .select(
      "id,organization_id,issue_title,priority,human_response_due_at,user_id"
    )
    .eq("id", ticketId)
    .maybeSingle();
  if (ticket) {
    await event(
      ticketId,
      ticket.organization_id,
      "ticket.reopened",
      "user",
      user.id,
      {
        reason: parsedReason.data,
      }
    );
    if (isAutonomousExecutionEnabled()) {
      await handleAutonomousReopen(admin, {
        organizationId: ticket.organization_id,
        ticketId: ticketId,
      });
    }
    await notifyRequester("ticket.reopened", ticket, { status: "Reopened" });
    await notifyEmployeesOfHandoff(ticket.organization_id, {
      id: ticketId,
      issue_title: ticket.issue_title,
      priority: ticket.priority,
      human_response_due_at: ticket.human_response_due_at,
    });
  }
  revalidatePath("/tickets");
  revalidatePath(`/tickets/${ticketId}`);
  return { success: true };
}

export async function rateTicket(
  ticketId: string,
  rating: number,
  comment: string
): Promise<Result> {
  if (!portalAvailable()) return { error: "Not available." };
  const user = await authorized("rate");
  if (!user || !ticketIdSchema.safeParse(ticketId).success) {
    return { error: "Not authorized." };
  }
  const parsedRating = z.number().int().min(1).max(5).safeParse(rating);
  const parsedComment = z.string().max(500).safeParse(comment);
  if (!parsedRating.success || !parsedComment.success) {
    return { error: "Invalid rating." };
  }
  const { error } = await (
    await createClient()
  ).rpc("user_rate_ticket", {
    ticket: ticketId,
    rating: parsedRating.data,
    comment: parsedComment.data,
  });
  if (error) return { error: "Unable to save rating." };
  const admin = createAdminClient();
  const { data: ticket } = await admin
    .from("tickets")
    .select("organization_id")
    .eq("id", ticketId)
    .maybeSingle();
  if (ticket) {
    await event(
      ticketId,
      ticket.organization_id,
      "ticket.rated",
      "user",
      user.id,
      {
        rating: parsedRating.data,
      }
    );
  }
  revalidatePath(`/tickets/${ticketId}`);
  return { success: true };
}

export async function rejectAiSolution(
  ticketId: string,
  note: string
): Promise<Result> {
  if (!portalAvailable()) return { error: "Not available." };
  const user = await authorized("reject-solution");
  if (!user || !ticketIdSchema.safeParse(ticketId).success) {
    return { error: "Not authorized." };
  }
  const parsedNote = z.string().trim().max(1000).safeParse(note);
  if (!parsedNote.success) return { error: "Invalid note." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_ai_attempt_failed", {
    ticket: ticketId,
  });
  if (error) return { error: "Unable to update ticket." };
  const admin = createAdminClient();
  const { data: ticket } = await admin
    .from("tickets")
    .select("organization_id")
    .eq("id", ticketId)
    .maybeSingle();
  if (parsedNote.data) {
    if (!ticket?.organization_id) return { error: "Unable to add comment." };
    let encryptedMessage: string;
    try {
      encryptedMessage = await encryptCommentForWrite(
        admin,
        ticket.organization_id,
        `Didn't work: ${parsedNote.data}`
      );
    } catch (error) {
      if (error instanceof DataProtectionError)
        return { error: "Unable to add comment." };
      throw error;
    }
    const { error: commentError } = await supabase
      .from("ticket_comments")
      .insert({
        ticket_id: ticketId,
        organization_id: ticket.organization_id,
        author_id: user.id,
        author_type: "user",
        visibility: "public",
        message: encryptedMessage,
      });
    if (commentError) return { error: "Unable to add comment." };
  }
  if (ticket) {
    await event(
      ticketId,
      ticket.organization_id,
      "solution.rejected",
      "user",
      user.id
    );
  }
  revalidatePath(`/tickets/${ticketId}`);
  revalidatePath("/tickets");
  return { success: true };
}

export type TicketRow = {
  id: string;
  issue_id: string;
  issue_title: string;
  message: string;
  status: string;
  created_at: string;
  attachment_path: string | null;
  resolver_type?: string | null;
};

export type CommentRow = {
  id: number;
  organization_id: string | null;
  message: string;
  author_type: string;
  created_at: string;
};

export async function listMyTickets(): Promise<TicketRow[]> {
  const user = await getCurrentUser();
  if (!user) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("tickets")
    .select(
      "id,organization_id,issue_id,issue_title,message,status,created_at,attachment_path,resolver_type"
    )
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });
  if (error) return [];
  const admin = createAdminClient();
  return Promise.all(
    ((data ?? []) as Array<TicketRow & { organization_id: string | null }>).map(
      async (row) => decryptTicketRow(admin, row)
    )
  );
}

export async function listTicketComments(
  ticketId: string
): Promise<CommentRow[]> {
  const user = await getCurrentUser();
  if (!user || !ticketIdSchema.safeParse(ticketId).success) return [];
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("ticket_comments")
    .select("id,organization_id,message,author_type,created_at")
    .eq("ticket_id", ticketId)
    .eq("visibility", "public")
    .order("created_at", { ascending: true });
  if (error) return [];
  return decryptCommentRows(createAdminClient(), (data ?? []) as CommentRow[]);
}

/** Attachment counts for the signed-in user's own tickets. */
export async function countMyAttachments(): Promise<Record<string, number>> {
  const user = await getCurrentUser();
  if (!user) return {};
  const supabase = await createClient();
  const { data } = await supabase
    .from("ticket_attachments")
    .select("ticket_id")
    .eq("uploader_id", user.id)
    .not("ticket_id", "is", null)
    .neq("status", "deleted");
  const counts: Record<string, number> = {};
  for (const row of (data ?? []) as { ticket_id: string }[]) {
    counts[row.ticket_id] = (counts[row.ticket_id] ?? 0) + 1;
  }
  return counts;
}

/** Changes whenever the ticket row does; null when it can't be read. */
export async function getTicketVersion(
  ticketId: string
): Promise<string | null> {
  if (!ticketIdSchema.safeParse(ticketId).success) return null;
  const supabase = await createClient();
  const { data } = await supabase
    .from("tickets")
    .select("status,updated_at")
    .eq("id", ticketId)
    .maybeSingle();
  return data ? `${data.status}|${data.updated_at}` : null;
}
