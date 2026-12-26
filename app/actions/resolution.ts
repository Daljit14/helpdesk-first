"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getIssueBySlug } from "@/lib/search";
import { normalizePlatform } from "@/lib/operations/transform";
import { recordAnalyticsEvent } from "@/lib/analytics/events";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/supabase/user";
import {
  isResolutionTrackingEnabled,
  isTicketWorkflowEnabled,
} from "@/lib/admin/flags";
import { completeUserHandoff } from "@/lib/tickets/handoff";
import { createAdminClient } from "@/lib/supabase/admin";
import { resumeAfterApproval } from "@/lib/autonomy/executor/resume";
import { createRateLimiter, getRateLimitConfig } from "@/lib/ai/rate-limit";
import { encryptTicketForWrite } from "@/lib/security/ticket-crypto";
import { resolveOrganizationForUser } from "@/lib/org/membership";
import { isOrgEncryptionEnabled } from "@/lib/security/data-protection-config";
import {
  getIdentityAssuranceFreshMinutes,
  isIdentityAssuranceEnabled,
} from "@/lib/admin/flags";
import { computeWebAssurance } from "@/lib/identity/server";
import { compareAssurance } from "@/lib/identity/assurance";
import {
  getCapability,
  requiredAssurance,
} from "@/lib/autonomy/capabilities/registry";
import {
  allowRequesterAction,
  TICKET_LIMIT_ERROR,
} from "@/lib/tickets/rate-limit";

type ResolutionActionResult = { error: string };
const consentLimiter = createRateLimiter(
  { ...getRateLimitConfig(), maxRequests: 20 },
  "consent"
);

export async function consumeAiConsent(
  admin: ReturnType<typeof createAdminClient>,
  requestId: string,
  userId: string,
  decision: "grant" | "deny"
): Promise<
  | {
      ok: true;
      request: {
        id: string;
        organization_id: string;
        run_id: string;
        ticket_id: string;
        type: string;
        capability_id: string | null;
        parameter_hash: string | null;
        step_id: string | null;
        status: string;
        expires_at: string | null;
      };
    }
  | { ok: false; reason: string }
> {
  const request = await admin
    .from("approval_requests")
    .select(
      "id,organization_id,run_id,ticket_id,step_id,type,capability_id,parameter_hash,status,expires_at"
    )
    .eq("id", requestId)
    .maybeSingle();
  if (request.error || !request.data || request.data.type !== "user_consent")
    return { ok: false, reason: "consent_not_found" };
  const ticket = await admin
    .from("tickets")
    .select("user_id,organization_id")
    .eq("id", request.data.ticket_id)
    .eq("organization_id", request.data.organization_id)
    .maybeSingle();
  if (
    ticket.error ||
    ticket.data?.user_id !== userId ||
    ticket.data.organization_id !== request.data.organization_id
  )
    return { ok: false, reason: "consent_not_found" };
  if (
    request.data.status !== "requested" ||
    (request.data.expires_at &&
      new Date(request.data.expires_at).getTime() <= Date.now())
  )
    return { ok: false, reason: "consent_expired" };
  const updated = await admin
    .from("approval_requests")
    .update({
      status: decision === "grant" ? "granted" : "denied",
      decided_by: userId,
      decided_by_user_id: userId,
      decided_at: new Date().toISOString(),
    })
    .eq("id", request.data.id)
    .eq("organization_id", request.data.organization_id)
    .eq("status", "requested")
    .select("id")
    .maybeSingle();
  if (updated.error || !updated.data)
    return { ok: false, reason: "consent_reused" };
  return { ok: true, request: request.data };
}

export async function respondToAiConsent(
  requestId: string,
  decision: "grant" | "deny"
): Promise<{ success: true } | ResolutionActionResult> {
  const user = await getCurrentUser();
  if (!user) return { error: "Not authorized." };
  const admin = createAdminClient();
  const request = await admin
    .from("approval_requests")
    .select(
      "id,organization_id,run_id,ticket_id,type,status,expires_at,capability_id"
    )
    .eq("id", requestId)
    .maybeSingle();
  if (request.error || !request.data || request.data.type !== "user_consent")
    return { error: "Consent request not found." };
  const ticket = await admin
    .from("tickets")
    .select("user_id,organization_id")
    .eq("id", request.data.ticket_id)
    .eq("organization_id", request.data.organization_id)
    .maybeSingle();
  if (
    ticket.error ||
    ticket.data?.user_id !== user.id ||
    ticket.data.organization_id !== request.data.organization_id
  )
    return { error: "Consent request not found." };
  if (
    request.data.expires_at &&
    new Date(request.data.expires_at).getTime() <= Date.now()
  )
    return { error: "This consent request has expired." };
  if (request.data.status !== "requested")
    return { error: "Consent request is no longer available." };
  if (decision === "grant") {
    const taintStep = await admin
      .from("agent_steps")
      .select("policy_decision")
      .eq("consent_id", requestId)
      .eq("kind", "consent_required")
      .limit(1)
      .maybeSingle();
    if (
      taintStep.error ||
      (taintStep.data && taintStep.data.policy_decision !== "clean")
    )
      return { error: "Approve this in the chat." };
  }
  const rate = await consentLimiter.check(
    `org:${request.data.organization_id}:user:${user.id}`
  );
  if (!rate.allowed)
    return { error: "Too many consent attempts. Try again later." };
  const supabase = await createClient();
  let claims: Record<string, unknown> | null = null;
  try {
    const result = await supabase.auth.getClaims();
    claims =
      result.data?.claims && typeof result.data.claims === "object"
        ? (result.data.claims as Record<string, unknown>)
        : null;
  } catch {
    claims = null;
  }
  const assurance = await computeWebAssurance({
    admin,
    organizationId: request.data.organization_id,
    user,
    claims,
    freshMinutes: getIdentityAssuranceFreshMinutes(),
  });
  if (decision === "grant") {
    const capability = getCapability(request.data.capability_id ?? "", 1);
    if (!capability) return { error: "Consent request could not be verified." };
    const required = requiredAssurance(capability);
    if (
      (!isIdentityAssuranceEnabled() && required === "A3") ||
      (isIdentityAssuranceEnabled() &&
        compareAssurance(assurance.level, required) < 0)
    )
      return { error: "Please confirm it's you before approving this action." };
  }
  const consumed = await consumeAiConsent(admin, requestId, user.id, decision);
  if (!consumed.ok)
    return {
      error:
        consumed.reason === "consent_expired"
          ? "This consent request has expired."
          : consumed.reason === "consent_reused"
            ? "Consent request is no longer available."
            : "Consent request not found.",
    };
  const run = await admin
    .from("resolution_runs")
    .select("*")
    .eq("id", request.data.run_id)
    .eq("organization_id", request.data.organization_id)
    .eq("ticket_id", request.data.ticket_id)
    .maybeSingle();
  if (run.data) {
    await resumeAfterApproval(admin, run.data, {
      actor: user.id,
      assurance,
    });
  }
  revalidatePath(`/tickets/${request.data.ticket_id}`);
  return { success: true };
}

function canonicalPlatform(raw: string): string | null {
  const value = normalizePlatform(raw === "Mac" ? "macOS" : raw);
  return value === "Other" && raw !== "Other" ? null : value;
}

export async function startAiTicket(input: {
  issueId: string;
  platform: string;
  message?: string;
  diagnosticAnswers?: Array<{ questionId: string; answer: string }>;
}): Promise<{ ticketId: string } | ResolutionActionResult> {
  if (process.env.HELP_DESK_TICKET_WORKFLOW_ENABLED === "true") {
    const { createWorkflowTicket } = await import("@/app/actions/tickets");
    const issue = getIssueBySlug(input.issueId);
    const result = await createWorkflowTicket({
      issueId: input.issueId,
      platform: input.platform,
      message:
        input.message?.trim().slice(0, 2000) ||
        `I need help with the "${issue?.title ?? "IT issue"}" problem.`,
      diagnosticAnswers: (input.diagnosticAnswers ?? [])
        .slice(0, 8)
        .map(({ questionId, answer }) => ({
          questionId,
          answer: answer.slice(0, 500),
        })),
    });
    return "ticketId" in result && result.ticketId
      ? { ticketId: result.ticketId }
      : { error: "error" in result ? result.error : "Unable to start ticket." };
  }
  if (!isResolutionTrackingEnabled()) return { error: "Not available." };
  const user = await getCurrentUser();
  if (!user) return { error: "Not authorized." };
  const issue = getIssueBySlug(input.issueId);
  const platform = canonicalPlatform(input.platform);
  if (!issue || !platform) return { error: "Invalid ticket details." };
  if (!(await allowRequesterAction("create", user.id)))
    return { error: TICKET_LIMIT_ERROR };

  const admin = createAdminClient();
  const organizationId = isOrgEncryptionEnabled()
    ? (await resolveOrganizationForUser(user.id)).organizationId
    : null;
  const { data, error } = await admin
    .from("tickets")
    .insert({
      user_id: user.id,
      ...(organizationId ? { organization_id: organizationId } : {}),
      issue_id: issue.id,
      issue_title: issue.title,
      category: issue.category,
      platform,
      message: await encryptTicketForWrite(
        admin,
        organizationId ?? "",
        `Assistant recommended the "${issue.title}" guide.`
      ),
      status: "In Progress",
      ai_attempted: true,
      ai_attempted_at: new Date().toISOString(),
      ai_recommended_issue_id: issue.id,
    })
    .select("id")
    .single();
  if (error || !data) return { error: "Unable to start ticket." };

  await recordAnalyticsEvent({
    eventType: "ticket_created",
    path: `/issues/${issue.id}`,
    issueId: issue.id,
    visitorKey: "server",
    platform,
  });
  revalidatePath("/tickets");
  return { ticketId: data.id };
}

const ticketIdSchema = z.string().uuid();

export async function confirmTicketResolved(
  ticketId: string
): Promise<{ success: true } | ResolutionActionResult> {
  if (!isResolutionTrackingEnabled()) return { error: "Not available." };
  const parsed = ticketIdSchema.safeParse(ticketId);
  if (!parsed.success) return { error: "Invalid ticket." };
  const user = await getCurrentUser();
  if (!user) return { error: "Not authorized." };

  const supabase = await createClient();
  const { error } = await supabase.rpc("confirm_ticket_resolved", {
    ticket: parsed.data,
  });
  if (error) return { error: "Unable to update ticket." };
  revalidatePath("/tickets");
  return { success: true };
}

export async function escalateTicket(
  ticketId: string,
  reason: string
): Promise<{ success: true } | ResolutionActionResult> {
  if (!isResolutionTrackingEnabled()) return { error: "Not available." };
  const parsed = ticketIdSchema.safeParse(ticketId);
  if (!parsed.success) return { error: "Invalid ticket." };
  const user = await getCurrentUser();
  if (!user) return { error: "Not authorized." };

  const supabase = await createClient();
  const trimmedReason = reason.trim().slice(0, 1000);
  const { error } = await supabase.rpc("escalate_ticket", {
    ticket: parsed.data,
    reason: trimmedReason,
  });
  if (error) return { error: "Unable to escalate ticket." };
  if (isTicketWorkflowEnabled()) {
    const { error: handoffError } = await supabase.rpc("handoff_ticket", {
      ticket: parsed.data,
      reason: trimmedReason,
      handoff: "user_requested_human",
    });
    if (handoffError) {
      console.error("Unable to complete workflow handoff.", handoffError);
    } else {
      await completeUserHandoff(parsed.data);
    }
  }
  revalidatePath("/tickets");
  revalidatePath(`/tickets/${parsed.data}`);
  return { success: true };
}
