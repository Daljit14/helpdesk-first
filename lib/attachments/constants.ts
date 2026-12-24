export const QUARANTINE_BUCKET = "ticket-attachments-quarantine";
export const PRIVATE_BUCKET = "ticket-attachments-private";
/** Tickets submitted without the secure attachment flow. */
export const TICKET_ATTACHMENTS_BUCKET = "ticket-attachments";
export const MAX_ATTACHMENT_BYTES = 5_000_000; // 5 MB
export const MAX_QUARANTINE_BYTES = 20 * 1024 * 1024;
export const ALLOWED_ATTACHMENT_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "application/pdf",
];
