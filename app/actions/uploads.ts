"use server";

import {
  ALLOWED_ATTACHMENT_TYPES,
  MAX_ATTACHMENT_BYTES,
  MAX_QUARANTINE_BYTES,
  QUARANTINE_BUCKET,
  TICKET_ATTACHMENTS_BUCKET,
} from "@/lib/attachments/constants";
import type { SignedUpload } from "@/lib/attachments/send-upload";
import { storage } from "@/lib/backend/storage";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCurrentUser } from "@/lib/supabase/user";

const FILE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

// These checks replace the storage policies: a signed-in user may only touch
// files directly inside the folder named after their own id.
async function ownsPath(path: unknown): Promise<string | null> {
  if (typeof path !== "string") return null;
  const user = await getCurrentUser();
  const [folder, name, ...rest] = path.split("/");
  return user &&
    folder === user.id &&
    !rest.length &&
    FILE_NAME.test(name ?? "")
    ? user.id
    : null;
}

async function signUpload(
  area: string,
  path: string,
  contentType: string,
  maxBytes: number
): Promise<SignedUpload | null> {
  if (!ALLOWED_ATTACHMENT_TYPES.includes(contentType)) return null;
  const { data } = await storage
    .from(area)
    .createUpload(path, contentType, maxBytes);
  return data;
}

export async function createTicketAttachmentUpload(
  path: string,
  contentType: string
): Promise<SignedUpload | null> {
  if (!(await ownsPath(path))) return null;
  return signUpload(
    TICKET_ATTACHMENTS_BUCKET,
    path,
    contentType,
    MAX_ATTACHMENT_BYTES
  );
}

export async function createQuarantineUpload(
  path: string,
  contentType: string
): Promise<SignedUpload | null> {
  const userId = await ownsPath(path);
  if (!userId) return null;
  const { data } = await createAdminClient()
    .from("ticket_attachments")
    .select("byte_size")
    .eq("quarantine_path", path)
    .eq("uploader_id", userId)
    .eq("status", "uploading")
    .maybeSingle();
  if (!data) return null;
  return signUpload(
    QUARANTINE_BUCKET,
    path,
    contentType,
    Math.min(Number(data.byte_size), MAX_QUARANTINE_BYTES)
  );
}

export async function signTicketAttachmentUrl(
  path: string
): Promise<string | null> {
  if (!(await ownsPath(path))) return null;
  const { data } = await storage
    .from(TICKET_ATTACHMENTS_BUCKET)
    .createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}
