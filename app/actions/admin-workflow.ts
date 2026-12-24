"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import {
  canAccessTicket,
  getAdminSession,
  recordAudit,
} from "@/lib/admin/auth";
import {
  isEscalationPackageEnabled,
  isTicketWorkflowEnabled,
  isKnowledgeCaptureEnabled,
} from "@/lib/admin/flags";
import { getOrganizationPolicy } from "@/lib/admin/policies";
import { createAdminClient } from "@/lib/supabase/admin";
import { ASSIGNABLE_ROLES } from "@/lib/org/roles";
import type { NotificationEventType } from "@/lib/notifications/types";
import {
  DEFAULT_SLA_TARGETS,
  humanResponseDue,
  resolutionDue,
  type SlaTargets,
} from "@/lib/tickets/sla";
import { getSlaTargets } from "@/lib/tickets/sla-targets";
import {
  notifyEmployeesOfHandoff,
  notifyRequester,
  notifyAssignedStaff,
  notifyStatusChange,
} from "@/lib/tickets/notify";
import {
  snapshotEscalationPackage,
  summarizeEscalationPackage,
} from "@/lib/investigation/escalation";
import { createKnowledgeDraftForTicket } from "@/lib/knowledge/learning";
import { credentialPattern } from "@/lib/tickets/scrub";
import { encryptCommentForWrite } from "@/lib/security/ticket-crypto";
import { getAllIssueSlugs } from "@/lib/search";
import { recordGuideReportedWrongFinding } from "@/lib/knowledge/health";
import {
  PING_PONG_THRESHOLD,
  recordRouteEvent,
} from "@/lib/tickets/route-events";

type Result = { error: string } | { success: true };
const id = z.string().uuid();
const message = z.string().trim().min(1).max(4000);
const limiter = new Map<string, { start: number; count: number }>();

async function sessionFor(action: string, ticketId: string) {
  if (!isTicketWorkflowEnabled()) return null;
  const session = await getAdminSession();
  if (!session) return null;
  const key = `${session.userId}:${action}`;
  const current = limiter.get(key);
  if (!current || Date.now() - current.start > 10 * 60_000) {
    limiter.set(key, { start: Date.now(), count: 1 });
  } else if (current.count++ >= 60) {
    return null;
  }
  const { data: ticket } = await createAdminClient()
    .from("tickets")
    .select("*")
    .eq("id", ticketId)
    .eq("organization_id", session.organizationId)
    .maybeSingle();
  if (!ticket || !canAccessTicket(session, ticket)) return null;
  return { session, ticket };
}

async function writeEvent(
  session: { organizationId: string; userId: string },
  ticketId: string,
  type: string,
  detail: Record<string, unknown> = {}
) {
  await createAdminClient().from("ticket_system_events").insert({
    ticket_id: ticketId,
    organization_id: session.organizationId,
    event_type: type,
    actor_type: "employee",
    actor_id: session.userId,
    detail,
  });
}

async function recordRoute(
  session: { organizationId: string; userId: string },
  ticketId: string,
  source: "claim" | "assign",
  fromAgentId: string | null,
  toAgentId: string
) {
  const route = await recordRouteEvent(createAdminClient(), {
    organizationId: session.organizationId,
    ticketId,
    source,
    fromAgentId,
    toAgentId,
    actorId: session.userId,
  });
  if (route.pingPong)
    await writeEvent(session, ticketId, "routing.ping_pong", {
      reassignments: PING_PONG_THRESHOLD,
    });
}

async function updateTicket(
  ticketId: string,
  organizationId: string,
  values: Record<string, unknown>
) {
  return createAdminClient()
    .from("tickets")
    .update(values)
    .eq("id", ticketId)
    .eq("organization_id", organizationId)
    .select("id")
    .maybeSingle();
}

export async function claimTicket(ticketId: string): Promise<Result> {
  const found = await sessionFor("claim", ticketId);
  if (!found) return { error: "Ticket not found." };
  if (found.ticket.assigned_agent_id)
    return { error: "Ticket is already assigned." };
  const result = await updateTicket(ticketId, found.session.organizationId, {
    assigned_agent_id: found.session.userId,
    assigned_at: new Date().toISOString(),
    assigned_agent: found.session.displayName ?? found.session.email,
    resolver_type: "employee",
    status: "In Progress",
    first_human_response_at:
      found.ticket.first_human_response_at ?? new Date().toISOString(),
  });
  if (result.error) return { error: "Unable to claim ticket." };
  await writeEvent(found.session, ticketId, "employee.claimed");
  await recordRoute(
    found.session,
    ticketId,
    "claim",
    null,
    found.session.userId
  );
  await recordAudit(found.session, "ticket.claim", ticketId);
  await notifyRequester("ticket.assigned", found.ticket, {
    status: "In Progress",
    actorLabel: found.session.displayName ?? "Support",
  });
  await notifyAssignedStaff(
    "ticket.assigned",
    { ...found.ticket, assigned_agent_id: found.session.userId },
    { actorLabel: found.session.displayName ?? "you" }
  );
  revalidatePath(`/admin/tickets/${ticketId}`);
  return { success: true };
}

export async function assignTicket(
  ticketId: string,
  agentUserId: string
): Promise<Result> {
  const found = await sessionFor("assign", ticketId);
  if (!found || found.session.role !== "org_admin")
    return { error: "Ticket not found." };
  if (!id.safeParse(agentUserId).success) return { error: "Invalid agent." };
  const member = await createAdminClient()
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", found.session.organizationId)
    .eq("user_id", agentUserId)
    .in("role", ASSIGNABLE_ROLES)
    .maybeSingle();
  if (!member.data) return { error: "Invalid agent." };
  const profile = await createAdminClient()
    .from("admin_profiles")
    .select("display_name")
    .eq("user_id", agentUserId)
    .maybeSingle();
  const result = await updateTicket(ticketId, found.session.organizationId, {
    assigned_agent_id: agentUserId,
    assigned_at: new Date().toISOString(),
    assigned_agent: profile.data?.display_name ?? null,
    resolver_type: "employee",
    status: "In Progress",
  });
  if (result.error) return { error: "Unable to assign ticket." };
  await writeEvent(found.session, ticketId, "employee.assigned", {
    agentUserId,
  });
  await recordRoute(
    found.session,
    ticketId,
    "assign",
    found.ticket.assigned_agent_id ?? null,
    agentUserId
  );
  await recordAudit(found.session, "ticket.assign", ticketId);
  await notifyRequester("ticket.assigned", found.ticket, {
    status: "In Progress",
    actorLabel: profile.data?.display_name ?? "Support",
  });
  await notifyAssignedStaff(
    "ticket.assigned",
    { ...found.ticket, assigned_agent_id: agentUserId },
    { actorLabel: profile.data?.display_name ?? "you" }
  );
  revalidatePath(`/admin/tickets/${ticketId}`);
  return { success: true };
}

export async function changePriority(
  ticketId: string,
  priority: string
): Promise<Result> {
  const found = await sessionFor("priority", ticketId);
  if (!found || !["Low", "Normal", "High", "Urgent"].includes(priority))
    return { error: "Ticket not found." };
  const result = await updateTicket(ticketId, found.session.organizationId, {
    priority,
  });
  if (result.error) return { error: "Unable to update priority." };
  await recordAudit(found.session, "ticket.priority", ticketId);
  revalidatePath(`/admin/tickets/${ticketId}`);
  return { success: true };
}

export async function changeStatus(
  ticketId: string,
  status: string
): Promise<Result> {
  const found = await sessionFor("status", ticketId);
  if (
    !found ||
    !["In Progress", "Waiting for User", "Needs Human"].includes(status)
  )
    return { error: "Invalid status." };
  const values: Record<string, unknown> = { status };
  if (status === "Needs Human") {
    values.needs_human_at =
      found.ticket.needs_human_at ?? new Date().toISOString();
    const slaTargets = await getSlaTargets(found.session.organizationId);
    const dueFrom = new Date();
    values.human_response_due_at = humanResponseDue(
      found.ticket.priority,
      dueFrom,
      slaTargets
    ).toISOString();
    values.resolution_due_at = resolutionDue(
      found.ticket.priority,
      dueFrom,
      slaTargets
    ).toISOString();
    values.handoff_reason =
      found.ticket.handoff_reason ?? "employee_requested_human";
  }
  const result = await updateTicket(
    ticketId,
    found.session.organizationId,
    values
  );
  if (result.error) return { error: "Unable to update status." };
  await writeEvent(found.session, ticketId, "status.changed", { status });
  if (status !== "Needs Human") {
    await notifyStatusChange(found.ticket, {
      from: found.ticket.status,
      to: status,
      actorType: "employee",
    });
  }
  if (status === "Needs Human") {
    const packageSnapshot = isEscalationPackageEnabled()
      ? await snapshotEscalationPackage(
          createAdminClient(),
          ticketId,
          found.session.organizationId
        )
      : null;
    await notifyRequester("ticket.handoff", found.ticket, {
      status: "Needs Human",
    });
    await notifyEmployeesOfHandoff(found.session.organizationId, {
      id: ticketId,
      issue_title: found.ticket.issue_title,
      priority: found.ticket.priority,
      human_response_due_at: values.human_response_due_at as string,
      diagnosis: packageSnapshot
        ? summarizeEscalationPackage(packageSnapshot)
        : undefined,
    });
  }
  await recordAudit(found.session, "ticket.status", ticketId);
  revalidatePath(`/admin/tickets/${ticketId}`);
  return { success: true };
}

export async function reopenTicket(ticketId: string): Promise<Result> {
  const found = await sessionFor("reopen", ticketId);
  if (!found || !["Resolved", "Closed"].includes(found.ticket.status))
    return { error: "Ticket not found." };
  const result = await updateTicket(ticketId, found.session.organizationId, {
    status: "Reopened",
    verified_by_user: false,
    verification_exception: false,
    resolution_source: null,
    resolver_type: found.ticket.assigned_agent_id ? "employee" : "unassigned",
  });
  if (result.error) return { error: "Unable to reopen ticket." };
  await writeEvent(found.session, ticketId, "ticket.reopened");
  await recordAudit(found.session, "ticket.reopen", ticketId);
  await notifyRequester("ticket.reopened", found.ticket, {
    status: "Reopened",
  });
  revalidatePath(`/admin/tickets/${ticketId}`);
  return { success: true };
}

async function addComment(
  ticketId: string,
  body: string,
  visibility: "public" | "internal",
  action: string
): Promise<Result> {
  const found = await sessionFor(action, ticketId);
  if (!found) return { error: "Ticket not found." };
  const parsed = message.safeParse(body);
  if (!parsed.success) return { error: "Invalid message." };
  const admin = createAdminClient();
  const result = await admin.from("ticket_comments").insert({
    ticket_id: ticketId,
    organization_id: found.session.organizationId,
    author_id: found.session.userId,
    author_type: "employee",
    visibility,
    message: await encryptCommentForWrite(
      admin,
      found.session.organizationId,
      parsed.data
    ),
  });
  if (result.error) return { error: "Unable to add comment." };
  if (visibility === "public") {
    await updateTicket(ticketId, found.session.organizationId, {
      first_human_response_at:
        found.ticket.first_human_response_at ?? new Date().toISOString(),
    });
    await notifyRequester("reply.public", found.ticket, {
      publicReplyExcerpt: parsed.data,
      actorLabel: found.session.displayName ?? undefined,
      actorRole: "staff",
    });
    await notifyAssignedStaff("reply.public", found.ticket, {
      publicReplyExcerpt: parsed.data,
      actorLabel: found.session.displayName ?? undefined,
      actorRole: "staff",
    });
  }
  await writeEvent(
    found.session,
    ticketId,
    visibility === "public" ? "comment.created" : "internal_note.created",
    visibility === "public" ? { preview: parsed.data.slice(0, 80) } : {}
  );
  await recordAudit(found.session, `ticket.${action}`, ticketId);
  revalidatePath(`/admin/tickets/${ticketId}`);
  return { success: true };
}

export async function addPublicComment(
  ticketId: string,
  body: string
): Promise<Result> {
  return addComment(ticketId, body, "public", "comment");
}
export async function addInternalNote(
  ticketId: string,
  body: string
): Promise<Result> {
  return addComment(ticketId, body, "internal", "internal_note");
}
export const requestInformation = async (
  ticketId: string,
  body: string
): Promise<Result> => {
  const result = await addPublicComment(ticketId, body);
  if ("error" in result) return result;
  const found = await sessionFor("request-info", ticketId);
  if (found) {
    await notifyRequester("info.requested", found.ticket, {
      publicReplyExcerpt: body,
      actorLabel: found.session.displayName ?? undefined,
    });
  }
  return changeStatus(ticketId, "Waiting for User");
};
export const requestVerification = async (
  ticketId: string,
  body: string
): Promise<Result> => {
  const result = await addPublicComment(ticketId, body);
  if ("error" in result) return result;
  const found = await sessionFor("verification", ticketId);
  if (!found) return { error: "Ticket not found." };
  await updateTicket(ticketId, found.session.organizationId, {
    status: "Pending Verification",
    verification_requested_at: new Date().toISOString(),
  });
  await writeEvent(found.session, ticketId, "verification.requested");
  await notifyRequester("verification.requested", found.ticket, {
    publicReplyExcerpt: body,
  });
  return { success: true };
};

const resolutionSchema = z
  .object({
    rootCause: z.string().trim().min(3).max(1000),
    actionsPerformed: z.string().trim().min(3).max(1000),
    toolsUsed: z.string().trim().min(3).max(1000),
    result: z.string().trim().min(3).max(1000),
    verificationMethod: z.enum([
      "user_confirmed",
      "screen_shared",
      "remote_test",
      "other",
    ]),
    userExplanation: z.string().trim().min(3).max(1000),
    preventiveRecommendation: z.string().trim().min(3).max(1000),
    verificationReason: z.string().trim().min(10).max(1000).optional(),
    verificationEvidence: z.string().trim().min(10).max(2000).optional(),
    reuse: z.enum(["reusable", "one_off"]).optional(),
    helpedGuideSlug: z.preprocess(
      (slug) => (slug === "" ? undefined : slug),
      z
        .string()
        .trim()
        .refine((slug) => getAllIssueSlugs().includes(slug), {
          message: "Choose a guide from the catalog.",
        })
        .optional()
    ),
    helpedStep: z.preprocess(
      (step) => (step === "" ? undefined : step),
      z.coerce.number().int().min(1).optional()
    ),
    guideWasWrong: z.boolean().optional(),
    guideIssue: z.preprocess(
      (issue) => (issue === "" ? undefined : issue),
      z.string().trim().max(500).optional()
    ),
  })
  .superRefine((value, context) => {
    if (!!value.helpedGuideSlug !== (value.helpedStep !== undefined)) {
      context.addIssue({
        code: "custom",
        message: "Choose both a guide and its step.",
      });
    }
    if (value.guideWasWrong && (!value.helpedGuideSlug || !value.guideIssue)) {
      context.addIssue({
        code: "custom",
        message: "A guide and issue description are required.",
      });
    }
  });

async function aiResolutionVerificationMissing(
  organizationId: string,
  ticketId: string
): Promise<boolean> {
  const admin = createAdminClient();
  const runs = admin.from("resolution_runs");
  if (typeof runs.select !== "function") return false;
  const run = await runs
    .select("id,status")
    .eq("organization_id", organizationId)
    .eq("ticket_id", ticketId)
    .not("status", "in", '("escalated","failed")')
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (run.error) return true;
  if (!run.data) return false;
  const passed = await admin
    .from("verification_results")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("run_id", run.data.id)
    .eq("outcome", "passed")
    .limit(1)
    .maybeSingle();
  if (passed.error) return true;
  if (passed.data) return false;
  await admin.from("resolution_events").insert({
    organization_id: organizationId,
    run_id: run.data.id,
    ticket_id: ticketId,
    kind: "guardrail.verification_missing",
    actor: "staff",
    initiated_by: "user",
    detail: { reasonCode: "verification_missing" },
  });
  return true;
}

const actionSchema = z
  .object({
    ticketId: id,
    toolName: z.string().trim().min(1).max(120),
    actionSummary: z.string().trim().min(3).max(1000),
    resultSummary: z.string().trim().min(1).max(1000),
    consentRequired: z.boolean(),
    consentReceived: z.boolean(),
    toolVersion: z.string().trim().max(40).optional(),
    reason: z.string().trim().max(1000).optional(),
    parameters: z.record(z.string(), z.string().max(500)).default({}),
    approvalType: z
      .enum(["none", "user_consent", "employee_approval"])
      .default("none"),
    startedAt: z.string().datetime({ offset: true }).optional(),
    endedAt: z.string().datetime({ offset: true }).optional(),
    verificationResult: z
      .enum(["not_verified", "passed", "failed"])
      .default("not_verified"),
    rollbackResult: z
      .enum(["not_applicable", "succeeded", "failed"])
      .default("not_applicable"),
  })
  .strict();

function scrubParameters(parameters: Record<string, string>) {
  return Object.fromEntries(
    Object.entries(parameters).map(([key, value]) => [
      key,
      /password|passwd|token|secret|otp|key/i.test(key) ||
      credentialPattern.test(value)
        ? "[redacted]"
        : value,
    ])
  );
}

export async function submitResolution(
  ticketId: string,
  report: unknown
): Promise<Result> {
  const found = await sessionFor("resolution", ticketId);
  if (!found) return { error: "Ticket not found." };
  const parsed = resolutionSchema.safeParse(report);
  if (!parsed.success) return { error: "Complete every resolution field." };
  const isUserConfirmed = parsed.data.verificationMethod === "user_confirmed";
  const captureEnabled = isKnowledgeCaptureEnabled();
  const policy = isUserConfirmed
    ? null
    : await getOrganizationPolicy(found.session.organizationId);
  if (!isUserConfirmed && !policy?.allowVerificationException) {
    return {
      error: "This organization requires user confirmation before resolution.",
    };
  }
  if (
    !isUserConfirmed &&
    (!parsed.data.verificationReason || !parsed.data.verificationEvidence)
  ) {
    return {
      error: "Verification reason and evidence are required for an exception.",
    };
  }
  const now = new Date().toISOString();
  const {
    reuse,
    helpedGuideSlug,
    helpedStep,
    guideWasWrong,
    guideIssue,
    ...baseReport
  } = parsed.data;
  const extraReport = captureEnabled
    ? {
        reuse: reuse ?? "reusable",
        ...(helpedGuideSlug ? { helpedGuideSlug, helpedStep } : {}),
        ...(guideWasWrong !== undefined ? { guideWasWrong } : {}),
        ...(guideIssue ? { guideIssue } : {}),
      }
    : {};
  const resolutionReport = isUserConfirmed
    ? { ...baseReport, ...extraReport }
    : {
        ...baseReport,
        ...extraReport,
        verificationException: {
          method: parsed.data.verificationMethod,
          reason: parsed.data.verificationReason,
          evidence: parsed.data.verificationEvidence,
          actorId: found.session.userId,
          at: now,
        },
      };
  if (
    !isUserConfirmed &&
    (await aiResolutionVerificationMissing(
      found.session.organizationId,
      ticketId
    ))
  ) {
    return { error: "AI-owned ticket needs a passed verification." };
  }
  const result = await updateTicket(ticketId, found.session.organizationId, {
    resolution_report: resolutionReport,
    resolution_summary: parsed.data.userExplanation,
    verification_method: parsed.data.verificationMethod,
    resolver_type: "employee",
    resolution_source: isUserConfirmed ? null : "employee",
    status: isUserConfirmed ? "Pending Verification" : "Resolved",
    verified_by_user: false,
    verification_exception: isUserConfirmed ? false : true,
    resolved_at: isUserConfirmed ? null : now,
    verification_requested_at: isUserConfirmed ? now : null,
  });
  if (result.error) return { error: "Unable to save resolution." };
  if (captureEnabled && guideWasWrong && helpedGuideSlug && guideIssue) {
    await recordGuideReportedWrongFinding({
      organizationId: found.session.organizationId,
      ticketId,
      guideSlug: helpedGuideSlug,
      guideIssue,
    });
  }
  if (!isUserConfirmed) {
    await createKnowledgeDraftForTicket(
      createAdminClient(),
      ticketId,
      found.session.organizationId
    );
  }
  await addPublicComment(ticketId, parsed.data.userExplanation);
  await writeEvent(
    found.session,
    ticketId,
    isUserConfirmed ? "verification.requested" : "verification.exception",
    isUserConfirmed ? {} : { method: parsed.data.verificationMethod }
  );
  if (found.ticket.user_id) {
    const eventType: NotificationEventType = isUserConfirmed
      ? "verification.requested"
      : "ticket.resolved";
    await notifyRequester(eventType, found.ticket, {
      publicReplyExcerpt: parsed.data.userExplanation,
    });
  }
  await recordAudit(
    found.session,
    isUserConfirmed ? "ticket.resolve" : "ticket.verification_exception",
    ticketId
  );
  revalidatePath(`/admin/tickets/${ticketId}`);
  return { success: true };
}

export async function recordAction(input: {
  ticketId: string;
  toolName: string;
  actionSummary: string;
  resultSummary: string;
  consentRequired: boolean;
  consentReceived: boolean;
  toolVersion?: string;
  reason?: string;
  parameters?: Record<string, string>;
  approvalType?: "none" | "user_consent" | "employee_approval";
  startedAt?: string;
  endedAt?: string;
  verificationResult?: "not_verified" | "passed" | "failed";
  rollbackResult?: "not_applicable" | "succeeded" | "failed";
}): Promise<Result> {
  const parsed = actionSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid action details." };
  const found = await sessionFor("action", parsed.data.ticketId);
  if (!found) return { error: "Ticket not found." };
  if (
    [
      parsed.data.toolName,
      parsed.data.actionSummary,
      parsed.data.resultSummary,
    ].some((value) => credentialPattern.test(value))
  )
    return { error: "Remove credentials from the record." };
  const parameters = scrubParameters(parsed.data.parameters);
  const admin = createAdminClient();
  const result = await admin.from("ticket_actions").insert({
    ticket_id: parsed.data.ticketId,
    organization_id: found.session.organizationId,
    agent_id: found.session.userId,
    tool_name: parsed.data.toolName,
    action_summary: parsed.data.actionSummary,
    result_summary: parsed.data.resultSummary,
    consent_required: parsed.data.consentRequired,
    consent_received: parsed.data.consentReceived,
    tool_version: parsed.data.toolVersion ?? null,
    reason: parsed.data.reason ?? null,
    parameters,
    approval_type: parsed.data.approvalType,
    started_at: parsed.data.startedAt ?? null,
    ended_at: parsed.data.endedAt ?? null,
    verification_result: parsed.data.verificationResult,
    rollback_result: parsed.data.rollbackResult,
  });
  if (result.error) return { error: "Unable to record action." };
  await writeEvent(found.session, parsed.data.ticketId, "tool.used");
  await recordAudit(found.session, "ticket.action", parsed.data.ticketId);
  revalidatePath(`/admin/tickets/${parsed.data.ticketId}`);
  return { success: true };
}

export async function updateOrganizationPolicy(
  allowVerificationException: boolean,
  slaTargets?: SlaTargets,
  timezone?: string
): Promise<Result> {
  if (!isTicketWorkflowEnabled()) return { error: "Not available." };
  const session = await getAdminSession();
  if (!session || session.role !== "org_admin")
    return { error: "Not authorized." };
  if (typeof allowVerificationException !== "boolean")
    return { error: "Invalid policy." };
  const targets =
    slaTargets ??
    (await getOrganizationPolicy(session.organizationId)).slaTargets;
  const validTargets = (["Urgent", "High", "Normal", "Low"] as const).every(
    (priority) =>
      Number.isFinite(targets.first_response[priority]) &&
      targets.first_response[priority] > 0 &&
      Number.isFinite(targets.resolution[priority]) &&
      targets.resolution[priority] > 0
  );
  if (!validTargets) return { error: "Invalid SLA targets." };
  const result = await createAdminClient()
    .from("organization_policies")
    .upsert({
      organization_id: session.organizationId,
      allow_verification_exception: allowVerificationException,
      sla_targets: targets ?? DEFAULT_SLA_TARGETS,
      timezone: timezone ?? "America/New_York",
      updated_at: new Date().toISOString(),
      updated_by: session.userId,
    });
  if (result.error) return { error: "Unable to update organization policy." };
  await recordAudit(session, "policy.update", session.organizationId);
  revalidatePath("/admin/operations");
  return { success: true };
}
