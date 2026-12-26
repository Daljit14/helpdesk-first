import type { SupabaseClient } from "@supabase/supabase-js";
import { PRIVATE_BUCKET, QUARANTINE_BUCKET } from "@/lib/attachments/constants";

export const DELETION_GRACE_DAYS = 14;
const LEGACY_BUCKET = "ticket-attachments";
const BATCH = 20;

/** Staff accounts own organization records, so an admin has to hand them over. */
export async function isStaffAccount(admin: SupabaseClient, userId: string) {
  const results = await Promise.all([
    admin
      .from("organization_members")
      .select("user_id")
      .eq("user_id", userId)
      .neq("role", "requester")
      .limit(1),
    admin
      .from("platform_admins")
      .select("user_id")
      .eq("user_id", userId)
      .limit(1),
    admin
      .from("admin_profiles")
      .select("user_id")
      .eq("user_id", userId)
      .limit(1),
  ]);
  if (results.some(({ error }) => error)) throw new Error("staff check failed");
  return results.some(({ data }) => (data ?? []).length > 0);
}

/** The date an unfinished deletion will run, or null. */
export async function getScheduledDeletion(
  admin: SupabaseClient,
  userId: string
): Promise<string | null> {
  const { data, error } = await admin
    .from("account_deletion_requests")
    .select("delete_after")
    .eq("user_id", userId)
    .is("completed_at", null)
    .maybeSingle();
  if (error) throw new Error("deletion lookup failed");
  return (data?.delete_after as string | undefined) ?? null;
}

async function removeFiles(
  admin: SupabaseClient,
  bucket: string,
  paths: (string | null)[]
) {
  const present = paths.filter((path): path is string => Boolean(path));
  for (let i = 0; i < present.length; i += 100) {
    const { error } = await admin.storage
      .from(bucket)
      .remove(present.slice(i, i + 100));
    if (error) throw new Error(`file removal failed in ${bucket}`);
  }
}

/** Every step can run twice, so a failure part-way is retried the next day. */
async function deleteAccount(admin: SupabaseClient, userId: string) {
  if (await isStaffAccount(admin, userId))
    throw new Error("account became staff after the request");

  // Files first: their paths are gone once the rows are redacted.
  const [attachments, tickets] = await Promise.all([
    admin
      .from("ticket_attachments")
      .select("storage_path,quarantine_path")
      .eq("uploader_id", userId)
      .eq("legal_hold", false),
    admin
      .from("tickets")
      .select("attachment_path")
      .eq("user_id", userId)
      .not("attachment_path", "is", null),
  ]);
  if (attachments.error || tickets.error) throw new Error("file lookup failed");
  await removeFiles(
    admin,
    PRIVATE_BUCKET,
    attachments.data.map((row) => row.storage_path)
  );
  await removeFiles(
    admin,
    QUARANTINE_BUCKET,
    attachments.data.map((row) => row.quarantine_path)
  );
  await removeFiles(
    admin,
    LEGACY_BUCKET,
    tickets.data.map((row) => row.attachment_path)
  );

  const redacted = await admin.rpc("redact_account", { target: userId });
  if (redacted.error) throw new Error("redaction failed");

  // Soft delete: ends every session and scrambles the email, but keeps the id
  // that audit rows point at.
  const removed = await admin.auth.admin.deleteUser(userId, true);
  if (removed.error && removed.error.status !== 404)
    throw new Error("sign-in removal failed");

  const completed = await admin
    .from("account_deletion_requests")
    .update({ completed_at: new Date().toISOString() })
    .eq("user_id", userId);
  if (completed.error) throw new Error("completion record failed");
}

export async function processDueAccountDeletions(
  admin: SupabaseClient,
  now = new Date()
): Promise<{ deleted: number; failed: number }> {
  const { data, error } = await admin
    .from("account_deletion_requests")
    .select("user_id")
    .is("completed_at", null)
    .lte("delete_after", now.toISOString())
    .order("delete_after")
    .limit(BATCH);
  if (error) throw new Error("deletion queue lookup failed");
  let deleted = 0;
  for (const { user_id: userId } of data) {
    try {
      await deleteAccount(admin, userId);
      deleted++;
    } catch (cause) {
      console.error(
        "account deletion failed",
        userId,
        cause instanceof Error ? cause.message : "unknown"
      );
    }
  }
  return { deleted, failed: data.length - deleted };
}
