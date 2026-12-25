"use server";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAdminSession, recordAudit } from "@/lib/admin/auth";
import { isSecureAttachmentsEnabled } from "@/lib/admin/flags";
import { encryptAttachmentScanDetail } from "@/lib/security/ticket-crypto";
import { PRIVATE_BUCKET } from "@/lib/attachments/constants";
import { attachmentScanState } from "@/lib/attachments/scan-state";
import { createScanner } from "@/lib/attachments/scanner";

const policySchema = z.object({
  maxFilesPerTicket: z.number().int().min(1).max(50),
  maxFileBytes: z
    .number()
    .int()
    .positive()
    .max(100 * 1024 * 1024),
  maxTotalBytes: z
    .number()
    .int()
    .positive()
    .max(1024 * 1024 * 1024),
  retentionDays: z.number().int().min(1).max(3650),
  allowedMimeTypes: z.array(z.string()).min(1),
});

type Result = { error: string } | { success: true };

async function adminForAttachment(attachmentId: string): Promise<
  | { error: string }
  | {
      session: NonNullable<Awaited<ReturnType<typeof getAdminSession>>>;
      row: {
        id: string;
        organization_id: string | null;
        status: string;
        storage_path: string | null;
        quarantine_path: string | null;
        legal_hold: boolean;
        scan_verdict: string | null;
        sha256: string | null;
        detected_mime: string | null;
        deleted_at: string | null;
      };
    }
> {
  if (!isSecureAttachmentsEnabled()) return { error: "Not available." };
  const session = await getAdminSession();
  if (!session) return { error: "Not authorized." };
  const { data: row } = await createAdminClient()
    .from("ticket_attachments")
    .select(
      "id,organization_id,status,storage_path,quarantine_path,legal_hold,scan_verdict,sha256,detected_mime,deleted_at"
    )
    .eq("id", attachmentId)
    .eq("organization_id", session.organizationId)
    .maybeSingle();
  if (!row) return { error: "Attachment not found." };
  return { session, row };
}

const REVIEWABLE_STATES = new Set(["pending_scan", "scan_failed", "unscanned"]);

function reviewable(row: {
  status: string;
  scan_verdict: string | null;
  deleted_at: string | null;
}): boolean {
  return (
    ["ready", "scanning"].includes(row.status) &&
    REVIEWABLE_STATES.has(attachmentScanState(row))
  );
}

export async function adminRescanAttachment(
  attachmentId: string
): Promise<Result> {
  const found = await adminForAttachment(attachmentId);
  if ("error" in found) return found;
  const { row, session } = found;
  if (!reviewable(row)) {
    return { error: "Only attachments without a clean scan can be rescanned." };
  }
  if (!row.storage_path || !row.sha256 || !row.detected_mime) {
    return {
      error:
        "This file never left quarantine. Reject it and ask the requester to upload it again.",
    };
  }
  const admin = createAdminClient();
  const downloaded = await admin.storage
    .from(PRIVATE_BUCKET)
    .download(row.storage_path);
  if (downloaded.error || !downloaded.data)
    return { error: "Unable to read the stored file." };
  const bytes = new Uint8Array(await downloaded.data.arrayBuffer());
  const { data: events } = await admin
    .from("attachment_events")
    .select("detail")
    .eq("attachment_id", attachmentId)
    .eq("event_type", "scan_completed")
    .order("created_at", { ascending: true });
  const originalHashes = (events ?? [])
    .map(
      (event) =>
        (event.detail as { originalSha256?: unknown } | null)?.originalSha256
    )
    .filter((hash): hash is string => typeof hash === "string");
  const scan = await createScanner().scan(bytes, {
    sha256: row.sha256,
    mime: row.detected_mime,
    hashes: originalHashes,
  });
  await admin.from("attachment_events").insert({
    attachment_id: attachmentId,
    organization_id: row.organization_id,
    actor_id: session.userId,
    actor_type: "employee",
    event_type: "scan_completed",
    detail: { engine: scan.engine, verdict: scan.verdict, rescan: true },
  });
  await recordAudit(session, "attachment.rescan", attachmentId);
  if (scan.verdict === "infected" || scan.verdict === "suspicious") {
    await admin
      .from("ticket_attachments")
      .update({
        status: "rejected",
        rejection_reason: "Security scan failed",
        scan_engine: scan.engine,
        scan_verdict: scan.verdict,
        scanned_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", attachmentId);
    await admin.storage.from(PRIVATE_BUCKET).remove([row.storage_path]);
    return { error: "The scanner found malware. The file was removed." };
  }
  await admin
    .from("ticket_attachments")
    .update({
      status: "ready",
      scan_engine: scan.engine,
      scan_verdict: scan.verdict,
      scan_detail: await encryptAttachmentScanDetail(
        admin,
        row.organization_id ?? "",
        scan.detail ?? null
      ),
      scanned_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", attachmentId);
  if (scan.verdict === "unscanned")
    return { error: "No scanner is configured." };
  if (scan.verdict === "error")
    return { error: "The scan did not finish. Try again later." };
  return { success: true };
}

/** Audited staff override: the only way a file without a clean scan is served. */
export async function adminMarkAttachmentSafe(
  attachmentId: string,
  reason: string
): Promise<Result> {
  const found = await adminForAttachment(attachmentId);
  if ("error" in found) return found;
  if (!reviewable(found.row)) {
    return {
      error: "Only attachments without a clean scan can be marked safe.",
    };
  }
  if (reason.trim().length < 3) {
    return { error: "Give a reason for marking this file safe." };
  }
  if (!found.row.storage_path) {
    return { error: "Attachment has not reached private storage." };
  }
  const admin = createAdminClient();
  await admin
    .from("ticket_attachments")
    .update({
      status: "ready",
      scan_verdict: "clean",
      scan_engine: "admin",
      scan_detail: await encryptAttachmentScanDetail(
        createAdminClient(),
        found.row.organization_id ?? "",
        reason.trim().slice(0, 500)
      ),
      scanned_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", attachmentId);
  await admin.from("attachment_events").insert({
    attachment_id: attachmentId,
    organization_id: found.row.organization_id,
    actor_id: found.session.userId,
    actor_type: "employee",
    event_type: "ready",
    detail: {
      reason: reason.trim().slice(0, 500),
      manuallyApproved: true,
      previousVerdict: found.row.scan_verdict,
    },
  });
  await recordAudit(found.session, "attachment.mark_safe", attachmentId);
  return { success: true };
}

export async function adminRejectAttachment(
  attachmentId: string,
  reason: string
): Promise<Result> {
  const found = await adminForAttachment(attachmentId);
  if ("error" in found) return found;
  const admin = createAdminClient();
  await admin
    .from("ticket_attachments")
    .update({
      status: "rejected",
      rejection_reason: reason.trim().slice(0, 500) || "Rejected by support.",
      updated_at: new Date().toISOString(),
    })
    .eq("id", attachmentId);
  await admin.from("attachment_events").insert({
    attachment_id: attachmentId,
    organization_id: found.row.organization_id,
    actor_id: found.session.userId,
    actor_type: "employee",
    event_type: "rejected",
    detail: { reason: reason.trim().slice(0, 500) },
  });
  if (found.row.storage_path)
    await admin.storage.from(PRIVATE_BUCKET).remove([found.row.storage_path]);
  if (found.row.quarantine_path)
    await admin.storage
      .from("ticket-attachments-quarantine")
      .remove([found.row.quarantine_path]);
  await recordAudit(found.session, "attachment.reject", attachmentId);
  return { success: true };
}

export async function adminDeleteAttachment(
  attachmentId: string,
  reason: string
): Promise<Result> {
  const result = await adminRejectAttachment(attachmentId, reason);
  if ("error" in result) return result;
  const found = await adminForAttachment(attachmentId);
  if ("error" in found) return found;
  await createAdminClient()
    .from("ticket_attachments")
    .update({
      status: "deleted",
      deleted_at: new Date().toISOString(),
      deleted_by: found.session.userId,
      updated_at: new Date().toISOString(),
    })
    .eq("id", attachmentId);
  await recordAudit(found.session, "attachment.delete", attachmentId);
  return { success: true };
}

export async function adminSetLegalHold(
  attachmentId: string,
  legalHold: boolean
): Promise<Result> {
  const found = await adminForAttachment(attachmentId);
  if ("error" in found) return found;
  const admin = createAdminClient();
  await admin
    .from("ticket_attachments")
    .update({
      legal_hold: legalHold,
      status: legalHold ? "legal_hold" : "ready",
      updated_at: new Date().toISOString(),
    })
    .eq("id", attachmentId);
  await admin.from("attachment_events").insert({
    attachment_id: attachmentId,
    organization_id: found.row.organization_id,
    actor_id: found.session.userId,
    actor_type: "employee",
    event_type: legalHold ? "legal_hold_set" : "legal_hold_cleared",
  });
  await recordAudit(
    found.session,
    legalHold ? "attachment.legal_hold_set" : "attachment.legal_hold_cleared",
    attachmentId
  );
  return { success: true };
}

export async function adminUpdateAttachmentPolicy(
  organizationId: string,
  input: unknown
): Promise<Result> {
  if (!isSecureAttachmentsEnabled()) return { error: "Not available." };
  const session = await getAdminSession();
  if (
    !session ||
    session.organizationId !== organizationId ||
    session.role !== "org_admin"
  ) {
    return { error: "Not authorized." };
  }
  const parsed = policySchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid attachment policy." };
  const { error } = await createAdminClient()
    .from("attachment_policies")
    .upsert({
      organization_id: organizationId,
      max_files_per_ticket: parsed.data.maxFilesPerTicket,
      max_file_bytes: parsed.data.maxFileBytes,
      max_total_bytes: parsed.data.maxTotalBytes,
      allowed_mime_types: parsed.data.allowedMimeTypes,
      retention_days: parsed.data.retentionDays,
      updated_at: new Date().toISOString(),
    });
  if (error) return { error: "Unable to update attachment policy." };
  await recordAudit(session, "attachment.policy_update", organizationId);
  return { success: true };
}

export async function listAdminAttachments(
  ticketId: string,
  organizationId: string
) {
  const session = await getAdminSession();
  if (
    !session ||
    session.organizationId !== organizationId ||
    !isSecureAttachmentsEnabled()
  )
    return [];
  const { data } = await createAdminClient()
    .from("ticket_attachments")
    .select(
      "id,original_name,byte_size,status,detected_mime,scan_verdict,created_at,rejection_reason,width,height,page_count,storage_path,quarantine_path"
    )
    .eq("ticket_id", ticketId)
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: true });
  return data ?? [];
}
