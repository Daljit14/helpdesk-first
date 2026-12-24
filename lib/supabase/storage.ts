import {
  createTicketAttachmentUpload,
  signTicketAttachmentUrl,
} from "@/app/actions/uploads";
import {
  ALLOWED_ATTACHMENT_TYPES,
  MAX_ATTACHMENT_BYTES,
} from "@/lib/attachments/constants";
import { sendUpload } from "@/lib/attachments/send-upload";

export { ALLOWED_ATTACHMENT_TYPES, MAX_ATTACHMENT_BYTES };

const EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

export type AttachmentUploadResult =
  { ok: true; path: string } | { ok: false; error: string };

export function buildTicketAttachmentPath(
  userId: string,
  file: Pick<File, "type" | "size">
): string | null {
  if (!ALLOWED_ATTACHMENT_TYPES.includes(file.type)) return null;
  if (file.size > MAX_ATTACHMENT_BYTES) return null;
  const extension = EXTENSIONS[file.type];
  return `${userId}/${crypto.randomUUID()}.${extension}`;
}

export async function uploadTicketAttachment(
  userId: string,
  file: File
): Promise<AttachmentUploadResult> {
  if (!ALLOWED_ATTACHMENT_TYPES.includes(file.type)) {
    return {
      ok: false,
      error: "Only PNG, JPEG, WebP, or PDF files are allowed.",
    };
  }
  if (file.size > MAX_ATTACHMENT_BYTES) {
    return { ok: false, error: "File must be 5 MB or smaller." };
  }

  const path = buildTicketAttachmentPath(userId, file);
  if (!path) return { ok: false, error: "Could not prepare upload." };

  const upload = await createTicketAttachmentUpload(path, file.type);
  if (!upload || !(await sendUpload(upload, file))) {
    return { ok: false, error: "Upload failed. Try again." };
  }
  return { ok: true, path };
}

/**
 * The bucket is private, so viewing an attachment requires a short-lived
 * signed URL. The server signs only paths under the signed-in user's own
 * folder, even if a ticket somehow referenced someone else's path.
 */
export async function getTicketAttachmentUrl(
  path: string
): Promise<string | null> {
  return signTicketAttachmentUrl(path);
}
